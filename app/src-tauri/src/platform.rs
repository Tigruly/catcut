//! Платформенные мелочи: открыть папку в Finder/Explorer.

use std::path::Path;
use std::process::Command;

/// Windows-консоль: release-сборка — GUI-приложение (`windows_subsystem`),
/// поэтому при запуске из cmd/PowerShell у процесса нет stdout: `println!`
/// падал с «The pipe is being closed». Присоединяемся к консоли родителя и
/// открываем CONOUT$, если стандартные хэндлы невалидны. Плюс UTF-8, иначе
/// русский текст `--diagnostics` превращается в кракозябры.
pub fn init_console() {
    #[cfg(target_os = "windows")]
    {
        use std::ffi::c_void;

        #[link(name = "kernel32")]
        extern "system" {
            fn AttachConsole(process_id: u32) -> i32;
            fn SetConsoleOutputCP(code_page: u32) -> i32;
            fn SetConsoleCP(code_page: u32) -> i32;
            fn GetStdHandle(kind: u32) -> *mut c_void;
            fn SetStdHandle(kind: u32, handle: *mut c_void) -> i32;
            fn CreateFileW(
                name: *const u16,
                access: u32,
                share: u32,
                security: *mut c_void,
                disposition: u32,
                flags: u32,
                template: *mut c_void,
            ) -> *mut c_void;
        }

        const ATTACH_PARENT_PROCESS: u32 = 0xFFFF_FFFF;
        const STD_OUTPUT_HANDLE: u32 = 0xFFFF_FFF5; // -11
        const STD_ERROR_HANDLE: u32 = 0xFFFF_FFF4; // -12
        const GENERIC_READ: u32 = 0x8000_0000;
        const GENERIC_WRITE: u32 = 0x4000_0000;
        const FILE_SHARE_READ_WRITE: u32 = 0x0000_0003;
        const OPEN_EXISTING: u32 = 3;
        const INVALID_HANDLE: isize = -1;

        unsafe {
            let _ = AttachConsole(ATTACH_PARENT_PROCESS);
            let _ = SetConsoleOutputCP(65001);
            let _ = SetConsoleCP(65001);
            let stdout = GetStdHandle(STD_OUTPUT_HANDLE);
            let stderr = GetStdHandle(STD_ERROR_HANDLE);
            let out_bad = stdout.is_null() || stdout as isize == INVALID_HANDLE;
            let err_bad = stderr.is_null() || stderr as isize == INVALID_HANDLE;
            if out_bad || err_bad {
                let name: Vec<u16> = "CONOUT$\0".encode_utf16().collect();
                let handle = CreateFileW(
                    name.as_ptr(),
                    GENERIC_READ | GENERIC_WRITE,
                    FILE_SHARE_READ_WRITE,
                    std::ptr::null_mut(),
                    OPEN_EXISTING,
                    0,
                    std::ptr::null_mut(),
                );
                let ok = !handle.is_null() && handle as isize != INVALID_HANDLE;
                if ok {
                    if out_bad {
                        let _ = SetStdHandle(STD_OUTPUT_HANDLE, handle);
                    }
                    if err_bad {
                        let _ = SetStdHandle(STD_ERROR_HANDLE, handle);
                    }
                }
            }
        }
    }
}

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
