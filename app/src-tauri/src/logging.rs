//! Логи приложения и отчёт об ошибке.
//!
//! Пишем в `~/Library/Application Support/app.catcut/logs/catcut.log` (на Windows —
//! `%APPDATA%\app.catcut\logs`). Раз в 5 минут приложение проверяет возраст и размер
//! логов: файл больше 2 МБ уходит в ротацию (`catcut.1.log`), а логи старше трёх
//! суток удаляются. Последние 500 строк держим в памяти, чтобы отчёт собирался
//! мгновенно, даже если диск занят.

use serde::Serialize;
use std::collections::VecDeque;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::Manager;

const MAX_BYTES: u64 = 2 * 1024 * 1024;
const KEEP_DAYS: u64 = 3;
const RING: usize = 500;

static LOG_PATH: OnceLock<PathBuf> = OnceLock::new();
static RING_LINES: OnceLock<Mutex<VecDeque<String>>> = OnceLock::new();

fn ring() -> &'static Mutex<VecDeque<String>> {
    RING_LINES.get_or_init(|| Mutex::new(VecDeque::with_capacity(RING)))
}

fn logs_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let base = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("не удалось получить каталог данных: {e}"))?;
    let dir = base.join("logs");
    fs::create_dir_all(&dir).map_err(|e| format!("не удалось создать {}: {e}", dir.display()))?;
    Ok(dir)
}

fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn stamp() -> String {
    let secs = now_secs();
    // Простая метка UTC без внешних зависимостей: YYYY-MM-DDTHH:MM:SSZ.
    let days = secs / 86_400;
    let rem = secs % 86_400;
    let (y, m, d) = civil_from_days(days as i64);
    format!(
        "{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}Z",
        rem / 3600,
        (rem % 3600) / 60,
        rem % 60
    )
}

/// Дни от 1970-01-01 → календарная дата (алгоритм Хиннанта).
fn civil_from_days(days: i64) -> (i64, u32, u32) {
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    (if m <= 2 { y + 1 } else { y }, m, d)
}

pub fn init(app: &tauri::AppHandle) -> Result<(), String> {
    let dir = logs_dir(app)?;
    let path = dir.join("catcut.log");
    let _ = LOG_PATH.set(path);
    prune(&dir);
    log("info", "app", &format!("старт CatCut {}", env!("CARGO_PKG_VERSION")));
    Ok(())
}

fn prune(dir: &Path) {
    let now = SystemTime::now();
    if let Ok(entries) = fs::read_dir(dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            let stale = entry
                .metadata()
                .ok()
                .and_then(|meta| meta.modified().ok())
                .and_then(|modified| now.duration_since(modified).ok())
                .map(|age| age.as_secs() > KEEP_DAYS * 86_400)
                .unwrap_or(false);
            if stale {
                let _ = fs::remove_file(path);
            }
        }
    }
}

fn rotate_if_needed(path: &Path) {
    let too_big = fs::metadata(path)
        .map(|meta| meta.len() > MAX_BYTES)
        .unwrap_or(false);
    if !too_big {
        return;
    }
    if let Some(parent) = path.parent() {
        let _ = fs::remove_file(parent.join("catcut.1.log"));
        let _ = fs::rename(path, parent.join("catcut.1.log"));
    }
}

/// Записывает строку в лог и в кольцевой буфер последних строк.
pub fn log(level: &str, module: &str, message: &str) {
    let line = format!("{} [{level}] [{module}] {message}", stamp());
    if let Ok(mut buffer) = ring().lock() {
        if buffer.len() >= RING {
            buffer.pop_front();
        }
        buffer.push_back(line.clone());
    }
    let Some(path) = LOG_PATH.get() else {
        return;
    };
    rotate_if_needed(path);
    if let Ok(mut file) = OpenOptions::new().create(true).append(true).open(path) {
        let _ = writeln!(file, "{line}");
    }
}

/// Проверка размера и устаревших файлов: вызывается раз в 5 минут фоном.
pub fn tick() {
    let Some(path) = LOG_PATH.get() else {
        return;
    };
    if let Some(parent) = path.parent() {
        prune(parent);
    }
    rotate_if_needed(path);
}

/// Последние строки для отчёта (что не успело попасть на диск — тоже).
pub fn snapshot() -> Vec<String> {
    ring()
        .lock()
        .ok()
        .map(|buffer| buffer.iter().cloned().collect())
        .unwrap_or_default()
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportResult {
    pub folder: String,
    pub files: Vec<String>,
    pub logLines: usize,
}

/// Собирает папку с отчётом: текст пользователя, лог и информация о системе.
pub fn report(app: &tauri::AppHandle, description: &str) -> Result<ReportResult, String> {
    let base = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("не удалось получить каталог данных: {e}"))?;
    let report_id = now_secs();
    let dir = base.join("reports").join(format!("report-{report_id}"));
    fs::create_dir_all(&dir).map_err(|e| format!("не удалось создать отчёт: {e}"))?;

    let text = if description.trim().is_empty() {
        "(описание не указано)"
    } else {
        description.trim()
    };
    fs::write(
        dir.join("report.txt"),
        format!(
            "CatCut {} · report {}\n\n{}\n",
            env!("CARGO_PKG_VERSION"),
            stamp(),
            text
        ),
    )
    .map_err(|e| e.to_string())?;

    let lines = snapshot();
    fs::write(dir.join("logs.txt"), lines.join("\n") + "\n").map_err(|e| e.to_string())?;

    let system = format!(
        "version: {}\nappIdentifier: app.catcut\nos: {}\narch: {}\nthreads: {}\n",
        env!("CARGO_PKG_VERSION"),
        std::env::consts::OS,
        std::env::consts::ARCH,
        std::thread::available_parallelism().map(|n| n.get()).unwrap_or(0)
    );
    fs::write(dir.join("system.txt"), system).map_err(|e| e.to_string())?;

    log("warn", "report", &format!("собран отчёт {}", dir.display()));
    Ok(ReportResult {
        folder: dir.to_string_lossy().into_owned(),
        files: vec!["report.txt".into(), "logs.txt".into(), "system.txt".into()],
        logLines: lines.len(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn civil_dates_are_correct() {
        assert_eq!(civil_from_days(0), (1970, 1, 1));
        assert_eq!(civil_from_days(19_723), (2024, 1, 1));
        assert_eq!(civil_from_days(20_000), (2024, 10, 4));
    }
}
