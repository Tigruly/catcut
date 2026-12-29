use serde_json::{json, Value};
use std::path::Path;
use std::time::Duration;
struct Youtube(String);
impl Youtube {
    fn get(&self, route: &str, args: &[(&str, &str)]) -> Result<Value, String> {
        let mut req = ureq::get(&format!("https://www.googleapis.com/youtube/v3/{route}"))
            .timeout(Duration::from_secs(30))
            .set("Authorization", &format!("Bearer {}", self.0));
        for (k, v) in args {
            req = req.query(k, v)
        }
        req.call().map_err(|e|match e{
            ureq::Error::Status(403,_)=>"Проверьте квоту YouTube и доступ к подпискам. При необходимости переподключите аккаунт с разрешением на чтение.".to_string(),
            ureq::Error::Status(code,_)=>format!("YouTube HTTP {code}"),
            _=>"Нет связи с YouTube".to_string()
        })?.into_json().map_err(|_|"Не удалось прочитать ответ YouTube".into())
    }
    fn latest(&self) -> Result<Vec<Value>, String> {
        let mut channels = vec![];
        let mut page = String::new();
        for _ in 0..2 {
            let mut args = vec![
                ("part", "snippet"),
                ("mine", "true"),
                ("maxResults", "50"),
                ("order", "relevance"),
            ];
            if !page.is_empty() {
                args.push(("pageToken", &page))
            }
            let data = self.get("subscriptions", &args)?;
            channels.extend(items(&data).iter().filter_map(|s| {
                s["snippet"]["resourceId"]["channelId"]
                    .as_str()
                    .map(str::to_owned)
            }));
            if let Some(t) = data["nextPageToken"].as_str() {
                page = t.into()
            } else {
                break;
            }
        }
        let mut videos = vec![];
        for group in channels.chunks(50) {
            let playlists = self.get(
                "channels",
                &[
                    ("part", "contentDetails"),
                    ("id", &group.join(",")),
                    ("maxResults", "50"),
                ],
            )?;
            let mut ids = vec![];
            for channel in items(&playlists) {
                let Some(id) = channel["contentDetails"]["relatedPlaylists"]["uploads"].as_str()
                else {
                    continue;
                };
                let data = match self.get(
                    "playlistItems",
                    &[
                        ("part", "contentDetails"),
                        ("playlistId", id),
                        ("maxResults", "1"),
                    ],
                ) {
                    Ok(v) => v,
                    Err(e) if e == "YouTube HTTP 404" => continue,
                    Err(e) => return Err(e),
                };
                if let Some(vid) = data["items"][0]["contentDetails"]["videoId"].as_str() {
                    ids.push(vid.to_owned())
                }
            }
            if !ids.is_empty() {
                let v = self.get(
                    "videos",
                    &[
                        ("part", "snippet,contentDetails"),
                        ("maxResults", "50"),
                        ("id", &ids.join(",")),
                    ],
                )?;
                videos.extend(items(&v).iter().filter_map(summarize));
            }
        }
        Ok(videos)
    }
}
fn items(v: &Value) -> &[Value] {
    v["items"].as_array().map(Vec::as_slice).unwrap_or_default()
}
fn summarize(v: &Value) -> Option<Value> {
    let s = &v["snippet"];
    if s["liveBroadcastContent"] != "none" {
        return None;
    }
    let id = v["id"].as_str()?;
    if id.len() != 11
        || !id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
    {
        return None;
    }
    Some(
        json!({"id":id,"channel":s["channelTitle"],"title":s["title"],"date":s["publishedAt"],
        "duration":v["contentDetails"]["duration"],"description":s["description"].as_str().unwrap_or("").chars().take(500).collect::<String>()}),
    )
}

#[tauri::command]
pub async fn discover_videos(
    app: tauri::AppHandle,
    region: String,
    subscriptions: bool,
    page: Option<String>,
) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        if region.len() != 2 || !region.chars().all(|c| c.is_ascii_uppercase()) {
            return Err("Укажите код региона из двух букв".into());
        }
        let api = Youtube(crate::publish::read_token(&app)?);
        if subscriptions {
            return Ok(json!({"videos":api.latest()?}));
        }
        let mut args = vec![
            ("part", "snippet,contentDetails"),
            ("chart", "mostPopular"),
            ("regionCode", region.as_str()),
            ("maxResults", "50"),
        ];
        if let Some(t) = page.as_deref() {
            args.push(("pageToken", t))
        }
        let data = api.get("videos", &args)?;
        let videos: Vec<_> = items(&data).iter().filter_map(summarize).collect();
        Ok(json!({"videos":videos,"next":data["nextPageToken"]}))
    })
    .await
    .map_err(|_| "Ошибка поиска на YouTube")?
}

#[tauri::command]
pub fn library_videos(folder: String) -> Result<Vec<String>, String> {
    let mut list = vec![];
    for file in std::fs::read_dir(Path::new(&folder))
        .map_err(|e| e.to_string())?
        .flatten()
    {
        if !file.file_type().is_ok_and(|t| t.is_file()) {
            continue;
        }
        let path = file.path();
        if path
            .extension()
            .and_then(|e| e.to_str())
            .is_some_and(|ext| {
                matches!(
                    ext.to_ascii_lowercase().as_str(),
                    "mp4" | "mkv" | "mov" | "webm" | "m4v"
                )
            })
        {
            list.push(path.to_string_lossy().into_owned());
        }
    }
    list.sort();
    Ok(list)
}

#[test]
fn rejects_live_and_invalid_video_ids() {
    let mut v = json!({"id":"abcdefghijk","snippet":{"liveBroadcastContent":"live"}});
    assert!(summarize(&v).is_none());
    v["snippet"]["liveBroadcastContent"] = json!("none");
    assert_eq!(summarize(&v).unwrap()["id"], "abcdefghijk");
    v["id"] = json!("bad");
    assert!(summarize(&v).is_none());
}
