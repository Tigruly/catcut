//! Публикация роликов: вход в YouTube через OAuth device flow и загрузка MP4.
//!
//! Клиентские данные (client_id/client_secret) и refresh-token хранятся локально в
//! `~/Library/Application Support/app.catcut/publish.json` (на Windows — `%APPDATA%`).
//! Токены никуда не отправляются, кроме Google.
//!
//! TikTok и Instagram Reels не дают сторонним приложениям загружать видео без
//! одобрения приложения и бизнес-аккаунта, поэтому для них приложение готовит
//! пост и файл, а публикация — вручную.

use serde::{Deserialize, Serialize};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};

const DEVICE_CODE_URL: &str = "https://oauth2.googleapis.com/device/code";
const TOKEN_URL: &str = "https://oauth2.googleapis.com/token";
const UPLOAD_URL: &str = "https://www.googleapis.com/upload/youtube/v3/videos";
const SCOPE: &str = "https://www.googleapis.com/auth/youtube.upload";

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct PublishConfig {
    pub client_id: String,
    pub client_secret: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub refresh_token: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PublishStatus {
    pub configured: bool,
    pub connected: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceLogin {
    pub user_code: String,
    pub verification_url: String,
    pub expires_in: u64,
    pub interval: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LoginState {
    pub status: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UploadResult {
    pub video_id: String,
    pub url: String,
}

#[derive(Debug, Deserialize)]
struct DeviceResponse {
    device_code: String,
    user_code: String,
    verification_url: String,
    expires_in: u64,
    interval: u64,
}

#[derive(Debug, Default, Deserialize)]
struct TokenResponse {
    #[serde(default)]
    access_token: Option<String>,
    #[serde(default)]
    refresh_token: Option<String>,
    #[serde(default)]
    error: Option<String>,
    #[serde(default)]
    error_description: Option<String>,
}

struct Pending {
    device_code: String,
    expires_at: Instant,
    interval: Duration,
}

static PENDING: Mutex<Option<Pending>> = Mutex::new(None);

fn config_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let base = {
        use tauri::Manager;
        app.path()
            .app_data_dir()
            .map_err(|e| format!("не удалось получить каталог данных: {e}"))?
    };
    fs::create_dir_all(&base).map_err(|e| e.to_string())?;
    Ok(base.join("publish.json"))
}

pub fn load_config(path: &Path) -> PublishConfig {
    fs::read_to_string(path)
        .ok()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default()
}

fn save_config(path: &Path, config: &PublishConfig) -> Result<(), String> {
    let raw = serde_json::to_string_pretty(config).map_err(|e| e.to_string())?;
    let mut options = OpenOptionsExt::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        options.mode(0o600);
    }
    let mut file = options.open(path).map_err(|e| e.to_string())?;
    file.write_all(raw.as_bytes()).map_err(|e| e.to_string())?;
    Ok(())
}

/// Небольшой шим, чтобы `save_config` собирался на всех платформах.
struct OpenOptionsExt {
    inner: fs::OpenOptions,
}

impl OpenOptionsExt {
    fn new() -> Self {
        Self {
            inner: fs::OpenOptions::new(),
        }
    }
    fn write(&mut self, yes: bool) -> &mut Self {
        self.inner.write(yes);
        self
    }
    fn create(&mut self, yes: bool) -> &mut Self {
        self.inner.create(yes);
        self
    }
    fn truncate(&mut self, yes: bool) -> &mut Self {
        self.inner.truncate(yes);
        self
    }
    #[cfg(unix)]
    fn mode(&mut self, mode: u32) -> &mut Self {
        use std::os::unix::fs::OpenOptionsExt as _;
        self.inner.mode(mode);
        self
    }
    fn open(&self, path: &Path) -> std::io::Result<fs::File> {
        self.inner.open(path)
    }
}

#[tauri::command]
pub fn publish_status(app: tauri::AppHandle) -> Result<PublishStatus, String> {
    let config = load_config(&config_path(&app)?);
    Ok(PublishStatus {
        configured: !config.client_id.trim().is_empty(),
        connected: config.refresh_token.as_deref().is_some_and(|t| !t.is_empty()),
    })
}

/// Стартует device flow: возвращает код для ввода на google.com/device.
#[tauri::command]
pub fn publish_login_start(
    app: tauri::AppHandle,
    client_id: String,
    client_secret: String,
    subscriptions: Option<bool>,
) -> Result<DeviceLogin, String> {
    let client_id = client_id.trim().to_string();
    if client_id.is_empty() || !client_id.contains(".apps.googleusercontent.com") {
        return Err("нужен client_id вида «…apps.googleusercontent.com»".to_string());
    }
    let path = config_path(&app)?;
    let mut config = load_config(&path);
    config.client_id = client_id.clone();
    config.client_secret = client_secret.trim().to_string();
    save_config(&path, &config)?;

    let scope = if subscriptions.unwrap_or(false) {
        format!("{SCOPE} https://www.googleapis.com/auth/youtube.readonly")
    } else { SCOPE.to_string() };
    let body = format!("client_id={}&scope={}", urlencode(&client_id), urlencode(&scope));
    let response = ureq::post(DEVICE_CODE_URL)
        .timeout(Duration::from_secs(30))
        .set("Content-Type", "application/x-www-form-urlencoded")
        .send_string(&body)
        .map_err(|e| http_error("device/code", e))?;
    let device: DeviceResponse = response
        .into_json()
        .map_err(|e| format!("device/code: некорректный ответ: {e}"))?;

    if let Ok(mut slot) = PENDING.lock() {
        *slot = Some(Pending {
            device_code: device.device_code.clone(),
            expires_at: Instant::now() + Duration::from_secs(device.expires_in),
            interval: Duration::from_secs(device.interval.max(5)),
        });
    }
    crate::logging::log(
        "info",
        "publish",
        "device flow стартовал",
    );
    Ok(DeviceLogin {
        user_code: device.user_code,
        verification_url: device.verification_url,
        expires_in: device.expires_in,
        interval: device.interval.max(5),
    })
}

/// Опрашивает Google: пользователь уже подтвердил вход?
#[tauri::command]
pub fn publish_login_poll(app: tauri::AppHandle) -> Result<LoginState, String> {
    let (device_code, client_id, client_secret) = {
        let slot = PENDING.lock().map_err(|_| "состояние входа повреждено")?;
        let pending = slot.as_ref().ok_or("вход ещё не начат")?;
        if Instant::now() > pending.expires_at {
            return Err("код истёк — начните вход заново".to_string());
        }
        let _ = pending.interval;
        let config = load_config(&config_path(&app)?);
        (
            pending.device_code.clone(),
            config.client_id.clone(),
            config.client_secret.clone(),
        )
    };

    let form = format!(
        "client_id={}&client_secret={}&device_code={}&grant_type=urn:ietf:params:oauth:grant-type:device_code",
        urlencode(&client_id),
        urlencode(&client_secret),
        urlencode(&device_code)
    );
    let (status, body) = post_form(TOKEN_URL, &form)?;
    let token: TokenResponse = serde_json::from_str(&body).unwrap_or_default();

    if let Some(access) = token.access_token.as_deref().filter(|t| !t.is_empty()) {
        let _ = access;
        if let Some(refresh) = token.refresh_token.clone().filter(|t| !t.is_empty()) {
            let path = config_path(&app)?;
            let mut config = load_config(&path);
            config.refresh_token = Some(refresh);
            save_config(&path, &config)?;
        }
        if let Ok(mut slot) = PENDING.lock() {
            *slot = None;
        }
        crate::logging::log("info", "publish", "YouTube подключён");
        return Ok(LoginState {
            status: "connected".into(),
            message: "YouTube подключён".into(),
        });
    }

    match token.error.as_deref() {
        Some("authorization_pending") | Some("slow_down") => Ok(LoginState {
            status: "pending".into(),
            message: "Жду подтверждения в браузере…".into(),
        }),
        Some("expired_token") => Err("код истёк — начните вход заново".to_string()),
        Some("access_denied") => Err("доступ отклонён в браузере".to_string()),
        Some(other) => Err(format!(
            "{other}: {}",
            token.error_description.unwrap_or_else(|| format!("HTTP {status}"))
        )),
        None => Ok(LoginState {
            status: "pending".into(),
            message: format!("Жду подтверждения… (HTTP {status})"),
        }),
    }
}

#[tauri::command]
pub fn publish_disconnect(app: tauri::AppHandle) -> Result<(), String> {
    let path = config_path(&app)?;
    let mut config = load_config(&path);
    config.refresh_token = None;
    save_config(&path, &config)?;
    crate::logging::log("info", "publish", "YouTube отключён");
    Ok(())
}

/// Загружает готовый MP4 на YouTube и возвращает ссылку.
#[tauri::command]
pub async fn publish_upload(
    app: tauri::AppHandle,
    path: String,
    title: String,
    description: String,
    tags: Vec<String>,
    privacy: String,
) -> Result<UploadResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        upload_youtube(app, path, title, description, tags, privacy)
    }).await.map_err(|_| "Ошибка загрузки YouTube")?
}

fn upload_youtube(
    app: tauri::AppHandle,
    path: String,
    title: String,
    description: String,
    tags: Vec<String>,
    privacy: String,
) -> Result<UploadResult, String> {
    let file_path = PathBuf::from(&path);
    let meta = fs::metadata(&file_path).map_err(|e| format!("файл не найден: {e}"))?;
    if meta.len() < 1024 {
        return Err("файл пустой — экспорт не удался".to_string());
    }
    let privacy = match privacy.as_str() {
        "public" | "unlisted" | "private" => privacy,
        _ => "unlisted".to_string(),
    };
    let config = load_config(&config_path(&app)?);
    let refresh = config
        .refresh_token
        .clone()
        .filter(|t| !t.is_empty())
        .ok_or("сначала войдите в YouTube")?;

    let access = refresh_access_token(&config.client_id, &config.client_secret, &refresh)?;

    let mut clean_tags: Vec<String> = tags
        .iter()
        .map(|tag| tag.trim().trim_start_matches('#').to_string())
        .filter(|tag| !tag.is_empty() && tag.chars().count() <= 30)
        .take(20)
        .collect();
    clean_tags.dedup();

    let snippet = serde_json::json!({
        "snippet": {
            "title": truncate_chars(title.trim(), 100),
            "description": truncate_chars(description.trim(), 5000),
            "tags": clean_tags,
            "categoryId": "22"
        },
        "status": { "privacyStatus": privacy }
    });

    let init = ureq::post(&format!("{UPLOAD_URL}?uploadType=resumable&part=snippet,status"))
        .timeout(Duration::from_secs(60))
        .set("Authorization", &format!("Bearer {access}"))
        .set("Content-Type", "application/json; charset=UTF-8")
        .set("X-Upload-Content-Type", "video/mp4")
        .set("X-Upload-Content-Length", &meta.len().to_string())
        .send_json(snippet)
        .map_err(|e| http_error("YouTube init", e))?;

    let location = init
        .header("Location")
        .ok_or("YouTube не вернул адрес загрузки")?
        .to_string();

    let file = fs::File::open(&file_path).map_err(|e| e.to_string())?;
    let uploaded = ureq::put(&location)
        .timeout(Duration::from_secs(3600))
        .set("Authorization", &format!("Bearer {access}"))
        .set("Content-Type", "video/mp4")
        .set("Content-Length", &meta.len().to_string())
        .send(file)
        .map_err(|e| http_error("YouTube upload", e))?;

    #[derive(Deserialize)]
    struct VideoResponse {
        id: String,
    }
    let video: VideoResponse = uploaded
        .into_json()
        .map_err(|e| format!("YouTube upload: некорректный ответ: {e}"))?;
    crate::logging::log(
        "info",
        "publish",
        &format!("загружено на YouTube: {}", video.id),
    );
    Ok(UploadResult {
        url: format!("https://youtu.be/{}", video.id),
        video_id: video.id,
    })
}

fn refresh_access_token(client_id: &str, client_secret: &str, refresh: &str) -> Result<String, String> {
    let form = format!(
        "client_id={}&client_secret={}&refresh_token={}&grant_type=refresh_token",
        urlencode(client_id),
        urlencode(client_secret),
        urlencode(refresh)
    );
    let (status, body) = post_form(TOKEN_URL, &form)?;
    let token: TokenResponse = serde_json::from_str(&body).unwrap_or_default();
    token
        .access_token
        .filter(|t| !t.is_empty())
        .ok_or_else(|| format!("не удалось обновить токен (HTTP {status})"))
}

fn post_form(url: &str, body: &str) -> Result<(u16, String), String> {
    let result = ureq::post(url)
        .timeout(Duration::from_secs(30))
        .set("Content-Type", "application/x-www-form-urlencoded")
        .send_string(body);
    match result {
        Ok(response) => {
            let status = response.status();
            let text = response.into_string().map_err(|e| e.to_string())?;
            Ok((status, text))
        }
        Err(ureq::Error::Status(status, response)) => {
            let text = response.into_string().unwrap_or_default();
            Ok((status, text))
        }
        Err(other) => Err(format!("сеть недоступна: {other}")),
    }
}

fn http_error(stage: &str, error: ureq::Error) -> String {
    match error {
        ureq::Error::Status(status, response) => {
            let body = response.into_string().unwrap_or_default();
            let short: String = body.chars().take(300).collect();
            format!("{stage}: HTTP {status} {short}")
        }
        other => format!("{stage}: {other}"),
    }
}

fn truncate_chars(text: &str, limit: usize) -> String {
    if text.chars().count() <= limit {
        return text.to_string();
    }
    text.chars().take(limit.saturating_sub(1)).collect::<String>() + "…"
}

fn urlencode(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len() * 3);
    for byte in raw.bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(byte as char)
            }
            b' ' => out.push('+'),
            other => out.push_str(&format!("%{other:02X}")),
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn urlencode_escapes_scope_and_secret() {
        let encoded = urlencode("https://www.googleapis.com/auth/youtube.upload a/b+c");
        assert!(encoded.starts_with("https%3A%2F%2Fwww.googleapis.com%2Fauth%2Fyoutube.upload"));
        assert!(encoded.contains("a%2Fb%2Bc"));
        assert!(!encoded.contains(' '));
    }

    #[test]
    fn token_response_parses_pending_and_success() {
        let pending: TokenResponse = serde_json::from_str(
            r#"{"error":"authorization_pending","error_description":"Waiting"}"#,
        )
        .unwrap();
        assert_eq!(pending.error.as_deref(), Some("authorization_pending"));
        assert!(pending.access_token.is_none());

        let ok: TokenResponse = serde_json::from_str(
            r#"{"access_token":"ya29.x","refresh_token":"1//r","expires_in":3599}"#,
        )
        .unwrap();
        assert_eq!(ok.access_token.as_deref(), Some("ya29.x"));
        assert_eq!(ok.refresh_token.as_deref(), Some("1//r"));
    }

    #[test]
    fn config_roundtrip_keeps_client_and_token() {
        let dir = std::env::temp_dir().join(format!("catcut-pub-{}", std::process::id()));
        let _ = fs::create_dir_all(&dir);
        let path = dir.join("publish.json");
        let _ = fs::remove_file(&path);

        let empty = load_config(&path);
        assert!(!empty.configured(), "пустой конфиг не должен быть настроен");

        let mut config = PublishConfig {
            client_id: "abc.apps.googleusercontent.com".into(),
            client_secret: "secret".into(),
            refresh_token: None,
        };
        save_config(&path, &config).unwrap();
        let loaded = load_config(&path);
        assert_eq!(loaded.client_id, config.client_id);
        assert!(loaded.refresh_token.is_none());

        config.refresh_token = Some("1//refresh".into());
        save_config(&path, &config).unwrap();
        assert_eq!(
            load_config(&path).refresh_token.as_deref(),
            Some("1//refresh")
        );
        let _ = fs::remove_file(&path);
        let _ = fs::remove_dir(&dir);
    }

    #[test]
    fn truncate_respects_char_limit_for_cyrillic() {
        let long = "ё".repeat(120);
        let cut = truncate_chars(&long, 100);
        assert_eq!(cut.chars().count(), 100);
        assert!(cut.ends_with('…'));
    }
}

#[cfg(test)]
impl PublishConfig {
    fn configured(&self) -> bool {
        !self.client_id.trim().is_empty()
    }
}

pub(crate) fn read_token(app:&tauri::AppHandle)->Result<String,String>{
    let cfg=load_config(&config_path(app)?);
    let refresh=cfg.refresh_token.as_deref().ok_or("Подключите YouTube с доступом к подпискам в настройках.")?;
    refresh_access_token(&cfg.client_id,&cfg.client_secret,refresh)
}
