//! Проекты CatCut: файлы в каталоге данных приложения.
//!
//! Раньше проект целиком лежал в localStorage: при каждом изменении интерфейс
//! сериализовал сотни реплик и моментов в JSON и писал в WebView-хранилище.
//! Это заметно грузило главный поток и упиралось в квоту ~5 МБ. Теперь тело
//! проекта — обычный JSON-файл, а в памяти остаётся только список для экрана
//! «Проекты».

use serde::Serialize;
use serde_json::Value;
use std::fs;
use std::path::{Path, PathBuf};
use tauri::Manager;

/// Сводка проекта для списка: без моментов и реплик, чтобы не читать всё зря.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectSummary {
    pub id: String,
    pub name: String,
    pub title: String,
    pub path: String,
    pub updated_at: u64,
    pub clips: usize,
    pub duration: f64,
}

fn projects_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let base = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("не удалось получить каталог данных: {e}"))?;
    let dir = base.join("projects");
    fs::create_dir_all(&dir).map_err(|e| format!("не удалось создать {}: {e}", dir.display()))?;
    Ok(dir)
}

/// Идентификатор попадает в имя файла: пускаем только безопасные символы.
fn safe_id(id: &str) -> Result<String, String> {
    let trimmed = id.trim();
    if trimmed.is_empty() || trimmed.len() > 128 {
        return Err("некорректный идентификатор проекта".to_string());
    }
    if !trimmed
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    {
        return Err("идентификатор проекта содержит недопустимые символы".to_string());
    }
    Ok(trimmed.to_string())
}

fn file_for(app: &tauri::AppHandle, id: &str) -> Result<PathBuf, String> {
    Ok(projects_dir(app)?.join(format!("{}.json", safe_id(id)?)))
}

fn summary_from(id: &str, value: &Value, fallback_time: u64) -> Option<ProjectSummary> {
    let source = value.get("source")?;
    let path = source.get("path")?.as_str()?.to_string();
    let title = source
        .get("title")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| {
            Path::new(&path)
                .file_name()
                .map(|name| name.to_string_lossy().to_string())
                .unwrap_or_default()
        });
    let name = value
        .get("name")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .unwrap_or(&title)
        .to_string();
    let updated_at = value
        .get("updatedAt")
        .and_then(Value::as_u64)
        .unwrap_or(fallback_time);
    let clips = value
        .get("selected")
        .and_then(Value::as_array)
        .map(|list| list.len())
        .unwrap_or(0);
    let duration = source
        .get("info")
        .and_then(|info| info.get("duration"))
        .and_then(Value::as_f64)
        .unwrap_or(0.0);
    Some(ProjectSummary {
        id: id.to_string(),
        name,
        title,
        path,
        updated_at,
        clips,
        duration,
    })
}

pub fn list(app: &tauri::AppHandle) -> Result<Vec<ProjectSummary>, String> {
    let dir = projects_dir(app)?;
    let mut out: Vec<ProjectSummary> = Vec::new();
    let entries = match fs::read_dir(&dir) {
        Ok(entries) => entries,
        Err(_) => return Ok(out),
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.extension().and_then(|ext| ext.to_str()) != Some("json") {
            continue;
        }
        let Some(id) = path.file_stem().and_then(|stem| stem.to_str()) else {
            continue;
        };
        let Ok(raw) = fs::read_to_string(&path) else {
            continue;
        };
        let Ok(value) = serde_json::from_str::<Value>(&raw) else {
            continue;
        };
        let mtime = entry
            .metadata()
            .ok()
            .and_then(|meta| meta.modified().ok())
            .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|since| since.as_millis() as u64)
            .unwrap_or(0);
        if let Some(summary) = summary_from(id, &value, mtime) {
            out.push(summary);
        }
    }
    out.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
    Ok(out)
}

pub fn save(app: &tauri::AppHandle, id: &str, json: &str) -> Result<(), String> {
    // Пишем только валидный JSON: битый файл потом не открыть.
    let value: Value = serde_json::from_str(json).map_err(|e| format!("проект повреждён: {e}"))?;
    if value.get("source").and_then(|s| s.get("path")).is_none() {
        return Err("в проекте отсутствует источник".to_string());
    }
    let path = file_for(app, id)?;
    // Уникальное имя временного файла: автосохранение может прийти повторно,
    // пока предыдущая запись ещё не завершилась.
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let tmp = path.with_extension(format!("json.{stamp}.tmp"));
    fs::write(&tmp, json).map_err(|e| format!("не удалось записать проект: {e}"))?;
    fs::rename(&tmp, &path).map_err(|e| format!("не удалось сохранить проект: {e}"))?;
    Ok(())
}

pub fn load(app: &tauri::AppHandle, id: &str) -> Result<String, String> {
    let path = file_for(app, id)?;
    fs::read_to_string(&path).map_err(|_| "проект не найден".to_string())
}

pub fn delete(app: &tauri::AppHandle, id: &str) -> Result<(), String> {
    let path = file_for(app, id)?;
    match fs::remove_file(&path) {
        Ok(()) => Ok(()),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(err) => Err(format!("не удалось удалить проект: {err}")),
    }
}
