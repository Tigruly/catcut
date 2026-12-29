//! User-initiated uploads from an exported MP4. Do not log access tokens or signed URLs.
use serde_json::{json, Value};
use std::fs::File;
use std::io::Read;
use std::time::Duration;

fn agent() -> ureq::Agent {
    ureq::AgentBuilder::new()
        .redirects(0)
        .timeout_connect(Duration::from_secs(12))
        .timeout(Duration::from_secs(900))
        .build()
}
fn error(e: ureq::Error) -> String {
    match e {
        ureq::Error::Status(401 | 403, _) => {
            "Нет доступа. Проверьте токен и разрешения приложения.".into()
        }
        ureq::Error::Status(429, _) => "Достигнут лимит публикаций площадки.".into(),
        ureq::Error::Status(code, _) => {
            format!("Ошибка загрузки HTTP {code}. Проверьте аккаунт и формат файла.")
        }
        _ => "Нет ответа от площадки. Перед повтором проверьте публикации.".into(),
    }
}
fn json_body(r: Result<ureq::Response, ureq::Error>) -> Result<Value, String> {
    r.map_err(error)?
        .into_json()
        .map_err(|_| "Площадка вернула непонятный ответ".into())
}

fn chunks(size: u64) -> (u64, u64) {
    let chunk = size.min(10 * 1024 * 1024);
    (chunk, size / chunk)
}
fn inbox(agent: &ureq::Agent, mut file: File, size: u64, token: &str) -> Result<String, String> {
    let (chunk, count) = chunks(size);
    let response=json_body(agent.post("https://open.tiktokapis.com/v2/post/publish/inbox/video/init/")
      .set("Authorization",&format!("Bearer {token}")).send_json(json!({
        "source_info":{"source":"FILE_UPLOAD","video_size":size,"chunk_size":chunk,"total_chunk_count":count}
      })))?;
    if response["error"]["code"] != "ok" {
        return Err("TikTok отклонил запрос. Проверьте video.upload и лимит черновиков.".into());
    }
    let url = response["data"]["upload_url"]
        .as_str()
        .filter(|v| v.starts_with("https://"))
        .ok_or("Нет адреса отправки TikTok")?;
    for i in 0..count {
        let start = chunk * i;
        let end = if i + 1 == count { size } else { start + chunk };
        let r = agent
            .put(url)
            .set("Content-Type", "video/mp4")
            .set("Content-Length", &(end - start).to_string())
            .set(
                "Content-Range",
                &format!("bytes {start}-{}/{size}", end - 1),
            )
            .send(file.by_ref().take(end - start))
            .map_err(error)?;
        if r.status() != if end == size { 201 } else { 206 } {
            return Err("TikTok не подтвердил загрузку".into());
        }
    }
    Ok("Отправлено в TikTok. Завершите публикацию во входящих.".into())
}

fn reel(
    agent: &ureq::Agent,
    file: File,
    size: u64,
    token: &str,
    account: &str,
    caption: &str,
) -> Result<String, String> {
    if account.is_empty()
        || !account.bytes().all(|c| c.is_ascii_digit())
        || caption.chars().count() > 2200
    {
        return Err("Проверьте числовой Instagram ID и ограничение в 2200 символов".into());
    }
    let base = "https://graph.facebook.com/v25.0";
    let auth = format!("Bearer {token}");
    let container = json_body(
        agent
            .post(&format!("{base}/{account}/media"))
            .set("Authorization", &auth)
            .send_form(&[
                ("media_type", "REELS"),
                ("upload_type", "resumable"),
                ("caption", caption),
            ]),
    )?;
    let id = container["id"].as_str().ok_or("Нет контейнера Instagram")?;
    let uri = container["uri"]
        .as_str()
        .filter(|s| s.starts_with("https://rupload.facebook.com/ig-api-upload/"))
        .ok_or("Нет адреса загрузки Meta")?;
    let upload = json_body(
        agent
            .post(uri)
            .set("Authorization", &format!("OAuth {token}"))
            .set("offset", "0")
            .set("file_size", &size.to_string())
            .set("Content-Length", &size.to_string())
            .set("Content-Type", "application/octet-stream")
            .send(file),
    )?;
    if upload["success"] != true {
        return Err("Meta не подтвердила приём видео".into());
    }
    for _ in 0..60 {
        std::thread::sleep(Duration::from_secs(5));
        let status = json_body(
            agent
                .get(&format!("{base}/{id}"))
                .set("Authorization", &auth)
                .query("fields", "status_code")
                .call(),
        )?;
        match status["status_code"].as_str() {
            Some("FINISHED") => {
                let media = json_body(
                    agent
                        .post(&format!("{base}/{account}/media_publish"))
                        .set("Authorization", &auth)
                        .send_form(&[("creation_id", id)]),
                )?;
                let media_id = media["id"]
                    .as_str()
                    .ok_or("Проверьте статус публикации в Instagram")?;
                return Ok(format!("Reels · {media_id}"));
            }
            Some("ERROR" | "EXPIRED") => return Err("Meta отклонила обработку Reels".into()),
            _ => {}
        }
    }
    Err("Instagram ещё обрабатывает файл. Публикация не выполнена.".into())
}

#[tauri::command]
pub async fn social_upload(
    platform: String,
    path: String,
    token: String,
    account: String,
    caption: String,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let token = token.trim();
        if token.is_empty() || token.chars().any(|c| c.is_control()) {
            return Err("Введите токен площадки".into());
        }
        if !path.to_lowercase().ends_with(".mp4") {
            return Err("Нужен экспортированный MP4".into());
        }
        let file = File::open(path).map_err(|_| "Файл не найден")?;
        let size = file.metadata().map_err(|_| "Нет размера файла")?.len();
        if size < 1024 {
            return Err("Пустой файл".into());
        }
        match platform.as_str() {
            "tiktok" => inbox(&agent(), file, size, token),
            "reels" => reel(&agent(), file, size, token, account.trim(), &caption),
            _ => Err("Неизвестная площадка".into()),
        }
    })
    .await
    .map_err(|_| "Ошибка загрузки")?
}
#[test]
fn tiktok_final_chunk_absorbs_remainder() {
    let mb = 1024 * 1024;
    assert_eq!(chunks(4 * mb), (4 * mb, 1));
    assert_eq!(chunks(26 * mb), (10 * mb, 2));
    assert_eq!(chunks(30 * mb), (10 * mb, 3));
}
