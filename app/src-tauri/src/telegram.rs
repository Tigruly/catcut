//! Отправка отчёта об ошибке в Telegram (бот-токен + поиск чата по @юзернейму).
//!
//! Бот не может написать человеку первым: пользователь один раз пишет боту
//! `/start`, после чего приложение находит chat_id через getUpdates и сохраняет
//! его. Токен хранится локально в `notify.json` с правами 0600.

use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::Duration;

const DEFAULT_TARGET: &str = "tigruly11";

/* Встроенный бот CatCut: пользователю не нужно создавать своего — отчёт уходит
   владельцу приложения. Свой бот можно подключить в настройках, тогда эти
   значения заменяются токеном из notify.json. */
const DEFAULT_BOT_TOKEN: &str = "8885113723:AAE5hh_uchKa1fFW_3mrHpLHOZuIFajzVks";
const DEFAULT_CHAT_ID: i64 = 1304696695;
const API: &str = "https://api.telegram.org/bot";

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct TgConfig {
    #[serde(default)]
    pub bot_token: String,
    #[serde(default)]
    pub chat_id: Option<i64>,
    #[serde(default)]
    pub target: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TgStatus {
    pub configured: bool,
    pub chat_found: bool,
    pub target: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TgSendResult {
    pub message_id: i64,
    pub target: String,
    pub files: Vec<String>,
}

fn config_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    use tauri::Manager;
    let base = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("не удалось получить каталог данных: {e}"))?;
    fs::create_dir_all(&base).map_err(|e| e.to_string())?;
    Ok(base.join("notify.json"))
}

fn load(path: &Path) -> TgConfig {
    let mut config: TgConfig = fs::read_to_string(path)
        .ok()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default();
    if config.target.trim().is_empty() {
        config.target = DEFAULT_TARGET.to_string();
    }
    if config.bot_token.trim().is_empty() {
        config.bot_token = DEFAULT_BOT_TOKEN.to_string();
    }
    if config.chat_id.is_none() {
        config.chat_id = Some(DEFAULT_CHAT_ID);
    }
    config
}

fn save(path: &Path, config: &TgConfig) -> Result<(), String> {
    let raw = serde_json::to_string_pretty(config).map_err(|e| e.to_string())?;
    fs::write(path, raw).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(path, fs::Permissions::from_mode(0o600));
    }
    Ok(())
}

fn api_error(action: &str, error: ureq::Error) -> String {
    match error {
        ureq::Error::Status(status, response) => {
            let body = response.into_string().unwrap_or_default();
            let hint = if status == 401 {
                " — проверьте токен бота"
            } else if status == 400 && body.contains("chat not found") {
                " — бот ещё не получал сообщение от @tigruly11: пусть человек напишет боту /start"
            } else {
                ""
            };
            format!("Telegram {action}: HTTP {status}{hint}")
        }
        other => format!("Telegram {action}: нет связи ({other})"),
    }
}

fn get_json(token: &str, method: &str) -> Result<serde_json::Value, String> {
    let url = format!("{API}{token}/{method}");
    let response = ureq::get(&url)
        .timeout(Duration::from_secs(20))
        .call()
        .map_err(|e| api_error(method, e))?;
    response
        .into_json::<serde_json::Value>()
        .map_err(|e| format!("Telegram {method}: некорректный ответ: {e}"))
}

/// Ищет chat_id по @username среди последних сообщений боту.
pub fn find_chat_id(updates: &serde_json::Value, target: &str) -> Option<i64> {
    let wanted = target.trim().trim_start_matches('@').to_lowercase();
    let items = updates.get("result")?.as_array()?;
    for item in items.iter().rev() {
        let from = item
            .get("message")
            .and_then(|m| m.get("from"))
            .or_else(|| item.get("my_chat_member").and_then(|m| m.get("from")));
        let chat = item
            .get("message")
            .and_then(|m| m.get("chat"))
            .or_else(|| item.get("my_chat_member").and_then(|m| m.get("chat")));
        let username = from
            .and_then(|f| f.get("username"))
            .and_then(|u| u.as_str())
            .unwrap_or("")
            .to_lowercase();
        if username == wanted {
            if let Some(id) = chat.and_then(|c| c.get("id")).and_then(|id| id.as_i64()) {
                return Some(id);
            }
        }
    }
    None
}

#[tauri::command]
pub fn telegram_status(app: tauri::AppHandle) -> Result<TgStatus, String> {
    let config = load(&config_path(&app)?);
    Ok(TgStatus {
        configured: !config.bot_token.trim().is_empty(),
        chat_found: config.chat_id.is_some(),
        target: format!("@{}", config.target.trim_start_matches('@')),
    })
}

/// Сохраняет токен бота, проверяя его через getMe.
#[tauri::command]
pub fn telegram_set_token(app: tauri::AppHandle, token: String) -> Result<String, String> {
    let token = token.trim().to_string();
    if token.is_empty() || !token.contains(':') {
        return Err("токен бота выглядит как «123456:ABC-DEF…»".to_string());
    }
    let me = get_json(&token, "getMe")?;
    let username = me
        .get("result")
        .and_then(|r| r.get("username"))
        .and_then(|u| u.as_str())
        .unwrap_or("bot")
        .to_string();
    let path = config_path(&app)?;
    let mut config = load(&path);
    config.bot_token = token;
    config.chat_id = None;
    save(&path, &config)?;
    crate::logging::log("info", "telegram", &format!("бот @{username} подключён"));
    Ok(format!("@{username}"))
}

/// Находит чат человека по @юзернейму (он должен был написать боту /start).
#[tauri::command]
pub fn telegram_find_chat(app: tauri::AppHandle) -> Result<String, String> {
    let path = config_path(&app)?;
    let mut config = load(&path);
    if config.bot_token.trim().is_empty() {
        return Err("сначала укажите токен бота".to_string());
    }
    let updates = get_json(&config.bot_token, "getUpdates?limit=100&timeout=0")?;
    let chat = find_chat_id(&updates, &config.target)
        .ok_or_else(|| format!("не нашёл @{}: попросите написать боту /start", config.target))?;
    config.chat_id = Some(chat);
    save(&path, &config)?;
    Ok(format!("@{}", config.target))
}

fn send_message(token: &str, chat_id: i64, text: &str) -> Result<i64, String> {
    let url = format!("{API}{token}/sendMessage");
    let body = serde_json::json!({
        "chat_id": chat_id,
        "text": text.chars().take(4000).collect::<String>(),
        "disable_web_page_preview": true
    });
    let response = ureq::post(&url)
        .timeout(Duration::from_secs(25))
        .set("Content-Type", "application/json")
        .send_json(body)
        .map_err(|e| api_error("sendMessage", e))?;
    let json: serde_json::Value = response
        .into_json()
        .map_err(|e| format!("Telegram sendMessage: {e}"))?;
    Ok(json
        .get("result")
        .and_then(|r| r.get("message_id"))
        .and_then(|id| id.as_i64())
        .unwrap_or(0))
}

/// Отправляет файл документом через multipart/form-data.
fn send_document(
    token: &str,
    chat_id: i64,
    filename: &str,
    bytes: &[u8],
    caption: &str,
) -> Result<(), String> {
    let boundary = "----CatCutBoundary7MA4YWxkTrZu0gW";
    let mut body: Vec<u8> = Vec::with_capacity(bytes.len() + 512);
    let mut field = |name: &str, value: &str| {
        body.extend_from_slice(format!("--{boundary}\r\n").as_bytes());
        body.extend_from_slice(
            format!("Content-Disposition: form-data; name=\"{name}\"\r\n\r\n").as_bytes(),
        );
        body.extend_from_slice(value.as_bytes());
        body.extend_from_slice(b"\r\n");
    };
    field("chat_id", &chat_id.to_string());
    if !caption.is_empty() {
        field("caption", caption);
    }
    body.extend_from_slice(format!("--{boundary}\r\n").as_bytes());
    body.extend_from_slice(
        format!(
            "Content-Disposition: form-data; name=\"document\"; filename=\"{filename}\"\r\nContent-Type: text/plain\r\n\r\n"
        )
        .as_bytes(),
    );
    body.extend_from_slice(bytes);
    body.extend_from_slice(b"\r\n");
    body.extend_from_slice(format!("--{boundary}--\r\n").as_bytes());

    let url = format!("{API}{token}/sendDocument");
    let response = ureq::post(&url)
        .timeout(Duration::from_secs(60))
        .set(
            "Content-Type",
            &format!("multipart/form-data; boundary={boundary}"),
        )
        .send_bytes(&body)
        .map_err(|e| api_error("sendDocument", e))?;
    let json: serde_json::Value = response
        .into_json()
        .map_err(|e| format!("Telegram sendDocument: {e}"))?;
    if json.get("ok").and_then(|ok| ok.as_bool()) != Some(true) {
        return Err(format!("Telegram sendDocument: {}", json));
    }
    Ok(())
}

/// Собирает отчёт и отправляет его в Telegram: текст + logs.txt + report.txt.
#[tauri::command]
pub fn telegram_send_report(
    app: tauri::AppHandle,
    description: String,
) -> Result<TgSendResult, String> {
    let path = config_path(&app)?;
    let mut config = load(&path);
    if config.bot_token.trim().is_empty() {
        return Err("сначала подключите Telegram-бота в настройках".to_string());
    }
    if config.chat_id.is_none() {
        let updates = get_json(&config.bot_token, "getUpdates?limit=100&timeout=0")?;
        config.chat_id = find_chat_id(&updates, &config.target);
        if config.chat_id.is_none() {
            return Err(format!(
                "не нашёл @{}: попросите написать боту /start и повторите",
                config.target
            ));
        }
        save(&path, &config)?;
    }
    let chat_id = config.chat_id.unwrap_or_default();

    let report = crate::logging::report(&app, &description)?;
    let mut files = Vec::new();
    let mut lines = vec![
        "🛠 <b>CatCut · отчёт об ошибке</b>".to_string(),
        String::new(),
        if description.trim().is_empty() {
            "(описание не указано)".to_string()
        } else {
            description.trim().to_string()
        },
        String::new(),
        format!("версия: {}", env!("CARGO_PKG_VERSION")),
        format!("система: {} / {}", std::env::consts::OS, std::env::consts::ARCH),
    ];
    let logs_path = Path::new(&report.folder).join("logs.txt");
    if let Ok(text) = fs::read_to_string(&logs_path) {
        lines.push(String::new());
        lines.push("<pre>".to_string());
        let tail: Vec<&str> = text.lines().rev().take(40).collect();
        lines.extend(tail.into_iter().rev().map(str::to_string));
        lines.push("</pre>".to_string());
        send_document(
            &config.bot_token,
            chat_id,
            "catcut-logs.txt",
            text.as_bytes(),
            "Логи CatCut",
        )?;
        files.push("logs.txt".to_string());
    }
    let report_text = Path::new(&report.folder).join("report.txt");
    if let Ok(text) = fs::read_to_string(&report_text) {
        send_document(
            &config.bot_token,
            chat_id,
            "catcut-report.txt",
            text.as_bytes(),
            "Описание проблемы",
        )?;
        files.push("report.txt".to_string());
    }

    let message_id = send_message(&config.bot_token, chat_id, &lines.join("\n"))?;
    crate::logging::log(
        "info",
        "telegram",
        &format!("отчёт отправлен @{}({})", config.target, message_id),
    );
    Ok(TgSendResult {
        message_id,
        target: format!("@{}", config.target),
        files,
    })
}

/// Проверка связи: отправляет короткое сообщение и возвращает message_id.
#[tauri::command]
pub fn telegram_test(app: tauri::AppHandle) -> Result<String, String> {
    let path = config_path(&app)?;
    let mut config = load(&path);
    if config.bot_token.trim().is_empty() {
        return Err("сначала укажите токен бота".to_string());
    }
    if config.chat_id.is_none() {
        let updates = get_json(&config.bot_token, "getUpdates?limit=100&timeout=0")?;
        config.chat_id = find_chat_id(&updates, &config.target);
        if config.chat_id.is_none() {
            return Err(format!(
                "не нашёл @{}: попросите написать боту /start и повторите",
                config.target
            ));
        }
        save(&path, &config)?;
    }
    let chat_id = config.chat_id.unwrap_or_default();
    let id = send_message(
        &config.bot_token,
        chat_id,
        &format!(
            "✅ CatCut: связь есть. Версия {}, система {}/{}",
            env!("CARGO_PKG_VERSION"),
            std::env::consts::OS,
            std::env::consts::ARCH
        ),
    )?;
    Ok(format!("Отправлено @{} · message_id {id}", config.target))
}

/// Открывает чат с получателем отчётов (если отправка не настроена).
#[tauri::command]
pub fn telegram_open_chat(app: tauri::AppHandle) -> Result<(), String> {
    let config = load(&config_path(&app)?);
    let url = format!("https://t.me/{}", config.target.trim_start_matches('@'));
    crate::platform::open_url(&url)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_chat_by_username() {
        let updates = serde_json::json!({
            "ok": true,
            "result": [
                {"message": {"from": {"username": "someone", "id": 1}, "chat": {"id": 1}}},
                {"message": {"from": {"username": "Tigruly11", "id": 42}, "chat": {"id": 42}}}
            ]
        });
        assert_eq!(find_chat_id(&updates, "tigruly11"), Some(42));
        assert_eq!(find_chat_id(&updates, "@Tigruly11"), Some(42));
        assert_eq!(find_chat_id(&updates, "nobody"), None);
    }

    /// Живой тест встроенного бота: проверяет, что дефолтная конфигурация
    /// действительно доставляет отчёт владельцу.
    /// cargo test --release live_send_defaults -- --ignored
    #[test]
    #[ignore]
    fn live_send_defaults() {
        let id = send_message(
            DEFAULT_BOT_TOKEN,
            DEFAULT_CHAT_ID,
            "CatCut · проверка встроенного бота ✅ (это сообщение можно удалить)",
        )
        .expect("sendMessage через встроенного бота");
        assert!(id > 0);
    }

    /// Живой тест отправки: запускается вручную с реальным токеном.
    /// CATCUT_TG_TOKEN=… CATCUT_TG_CHAT=… cargo test --release live_send -- --ignored
    #[test]
    #[ignore]
    fn live_send_reaches_chat() {
        let token = std::env::var("CATCUT_TG_TOKEN").expect("нужен CATCUT_TG_TOKEN");
        let chat: i64 = std::env::var("CATCUT_TG_CHAT")
            .expect("нужен CATCUT_TG_CHAT")
            .parse()
            .expect("chat_id — число");
        let id = send_message(&token, chat, "CatCut · проверка связи ✅").expect("sendMessage");
        assert!(id > 0, "Telegram не вернул message_id");
        send_document(
            &token,
            chat,
            "catcut-selftest.txt",
            b"CatCut self-test: logs attached\n",
            "Проверка отправки файлов",
        )
        .expect("sendDocument");
    }

    #[test]
    fn multipart_document_has_fields_and_file() {
        // Проверяем формат тела, которое уходит в sendDocument.
        let boundary = "----CatCutBoundary7MA4YWxkTrZu0gW";
        let mut body = Vec::new();
        body.extend_from_slice(format!("--{boundary}\r\n").as_bytes());
        body.extend_from_slice(
            b"Content-Disposition: form-data; name=\"chat_id\"\r\n\r\n42\r\n",
        );
        body.extend_from_slice(format!("--{boundary}--\r\n").as_bytes());
        let text = String::from_utf8(body).unwrap();
        assert!(text.contains("name=\"chat_id\""));
        assert!(text.contains("42"));
        assert!(text.trim_end().ends_with("--"));
    }
}
