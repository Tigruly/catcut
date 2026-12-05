//! Платформенные мелочи: открыть папку в Finder/Explorer.

/// Windows-консоль по умолчанию живёт в OEM-кодировке: русский текст
/// `--diagnostics` и `--selftest` превращался в «кракозябры». Переключаем
/// консоль на UTF-8 до первого вывода.
pub fn init_console() {
    #[cfg(target_os = "windows")]
    {
        extern "system" {
            fn SetConsoleOutputCP(code_page: u32) -> i32;
            fn SetConsoleCP(code_page: u32) -> i32;
        }
        const CP_UTF8: u32 = 65001;
        unsafe {
            SetConsoleOutputCP(CP_UTF8);
            SetConsoleCP(CP_UTF8);
        }
    }
}

use std::path::Path;
use std::process::Command;

pub fn open_path(path: &Path) -> Result<(), String> {
    if !path.exists() {
        return Err(format!("папка не найдена: {}", path.display()));
    }
    let mut command = opener();
    command.arg(path);
    let status = command
        .status()
        .map_err(|e| format!("не удалось открыть папку {}: {e}", path.display()))?;
    if status.success() {
        Ok(())
    } else {
        Err(format!("система не открыла папку {}", path.display()))
    }
}

pub fn open_url(url: &str) -> Result<(), String> {
    let trimmed = url.trim();
    if !(trimmed.starts_with("https://") || trimmed.starts_with("http://")) {
        return Err("разрешены только http/https ссылки".to_string());
    }
    #[cfg(target_os = "windows")]
    let status = {
        let mut cmd = Command::new("cmd");
        crate::resources::hide_console(&mut cmd);
        cmd.args(["/C", "start", "", trimmed])
            .status()
            .map_err(|e| format!("не удалось открыть ссылку {trimmed}: {e}"))?
    };

    #[cfg(not(target_os = "windows"))]
    let status = {
        let mut command = opener();
        command.arg(trimmed);
        command
            .status()
            .map_err(|e| format!("не удалось открыть ссылку {trimmed}: {e}"))?
    };

    if status.success() {
        Ok(())
    } else {
        Err(format!("система не открыла ссылку {trimmed}"))
    }
}

#[cfg(target_os = "macos")]
fn opener() -> Command {
    Command::new("open")
}

#[cfg(target_os = "windows")]
fn opener() -> Command {
    Command::new("explorer")
}

#[cfg(all(unix, not(target_os = "macos")))]
fn opener() -> Command {
    Command::new("xdg-open")
}
