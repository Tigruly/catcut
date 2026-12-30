#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

//! CatCut — файл или ссылка → моменты → вертикальные клипы
//! с субтитрами, всё локально.

mod ai;
mod analyze;
mod bench;
mod commands;
mod diagnostics;
mod discovery;
mod duration;
mod export;
mod camera;
mod facecrop;
mod ffmpeg;
mod logging;
mod media;
mod media_server;
mod platform;
mod projects;
mod publish;
mod resources;
mod selftest;
mod social;
mod speech;
mod subs;
mod ytdlp;

use std::fs;
use std::time::{Duration, SystemTime};

use tauri::{Emitter, LogicalSize, Manager};

/// Чистит наши временные файлы: брошенные папки анализа лица и старые
/// превью-прокси, которые копятся после падений и долгих сессий.
fn cleanup_temp() {
    const MAX_AGE: Duration = Duration::from_secs(3 * 24 * 60 * 60);
    let base = std::env::temp_dir();
    let Ok(entries) = fs::read_dir(&base) else {
        return;
    };
    let now = SystemTime::now();
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        let path = entry.path();
        if name.starts_with("catcut-face-") {
            let _ = fs::remove_dir_all(&path);
            continue;
        }
        if name != "catcut-proxy" && name != "catcut-wave" {
            continue;
        }
        let Ok(files) = fs::read_dir(&path) else {
            continue;
        };
        for file in files.flatten() {
            let stale = file
                .metadata()
                .ok()
                .and_then(|meta| meta.modified().ok())
                .and_then(|modified| now.duration_since(modified).ok())
                .map(|age| age > MAX_AGE)
                .unwrap_or(false);
            if stale {
                let _ = fs::remove_file(file.path());
            }
        }
    }
}

fn main() {
    cleanup_temp();
    let args: Vec<String> = std::env::args().skip(1).collect();
    let cli = args.iter().any(|arg| {
        arg == "--selftest"
            || arg == "--url"
            || arg == "--help"
            || arg == "-h"
            || arg == "--diagnostics"
    });

    if cli {
        /* Только для CLI: GUI-режим не должен цепляться к консоли запуска. */
        platform::init_console();
        std::process::exit(run_cli(&args));
    }

    if let Err(err) = run_app() {
        eprintln!("CatCut не запустился: {err}");
        std::process::exit(1);
    }
}

/// Запускает CLI-режим и гасит панику «failed printing to stdout», когда
/// вывод закрыли раньше времени (`catcut --selftest | head` в PowerShell).
/// На Windows Rust паникует на закрытом пайпе, в отличие от Unix.
fn run_cli(args: &[String]) -> i32 {
    let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| selftest::run(args)));
    match result {
        Ok(code) => code,
        Err(payload) => {
            let message = payload
                .downcast_ref::<String>()
                .cloned()
                .or_else(|| payload.downcast_ref::<&str>().map(|text| (*text).to_string()))
                .unwrap_or_default();
            if is_broken_pipe(&message) {
                0
            } else {
                std::panic::resume_unwind(payload)
            }
        }
    }
}

fn is_broken_pipe(message: &str) -> bool {
    message.contains("failed printing to stdout") || message.contains("pipe is being closed")
}

#[cfg(test)]
mod cli_tests {
    use super::is_broken_pipe;

    #[test]
    fn broken_pipe_is_not_a_crash() {
        assert!(is_broken_pipe(
            "failed printing to stdout: The pipe is being closed. (os error 232)"
        ));
        assert!(!is_broken_pipe("attempt to subtract with overflow"));
    }
}

/// Окно должно влезать в экран: на Windows-ноутбуках с масштабом 125–150 %
/// или на 1366×768 окно 1380×800 уезжало за край, и низ интерфейса обрезался.
/// `CATCUT_WINDOW=1280x720` принудительно задаёт размер (QA и скриншоты).
fn fit_window_to_screen(window: &tauri::WebviewWindow) {
    let explicit = std::env::var("CATCUT_WINDOW").ok().and_then(|raw| {
        let (width, height) = raw.trim().split_once('x')?;
        Some((
            width.trim().parse::<f64>().ok()?,
            height.trim().parse::<f64>().ok()?,
        ))
    });
    let (target_w, target_h) = match explicit {
        Some(size) if size.0 >= 900.0 && size.1 >= 600.0 => size,
        _ => match window.current_monitor() {
            Ok(Some(monitor)) => {
                let scale = monitor.scale_factor().max(0.5);
                let logical_w = monitor.size().width as f64 / scale;
                let logical_h = monitor.size().height as f64 / scale;
                (
                    1380.0_f64.min(logical_w - 40.0).max(1080.0),
                    800.0_f64.min(logical_h - 80.0).max(680.0),
                )
            }
            _ => (1380.0, 800.0),
        },
    };
    let _ = window.set_size(LogicalSize::new(target_w, target_h));
}

fn run_app() -> Result<(), String> {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        // Диагностический вход: CATCUT_START="demo=1&view=editor" открывает
        // нужный экран — так снимаются скриншоты шести шагов без кликов.
        .setup(|app| {
            let _ = logging::init(&app.handle().clone());
            /* Раньше отчёты уходили через встроенного бота, и токен лежал в
               notify.json. Бота больше нет — удаляем старый файл с секретом. */
            if let Ok(base) = app.path().app_data_dir() {
                speech::init(&base);
                let _ = std::fs::remove_file(base.join("notify.json"));
            }
            let log_handle = app.handle().clone();
            std::thread::spawn(move || loop {
                std::thread::sleep(std::time::Duration::from_secs(300));
                logging::tick();
                let _ = &log_handle;
            });
            if let Ok(route) = std::env::var("CATCUT_START") {
                let route = route.trim().trim_start_matches('?').to_string();
                if !route.is_empty() {
                    if let Some(window) = app.get_webview_window("main") {
                        let _ = window.eval(&format!(
                            "window.location.replace('/?{}')",
                            route.replace('\'', "")
                        ));
                    }
                }
            }
            /* Живой прогресс: ядро само пушит события, фронт не опрашивает job_status. */
            let job_handle = app.handle().clone();
            std::thread::spawn(move || {
                let mut last: Option<String> = None;
                let mut last_aux: Option<String> = None;
                loop {
                    let snap = commands::job_snapshot();
                    let aux = commands::aux_status();
                    /* В простое не будим поток 8 раз в секунду: замеры и скрытые
                       экраны не должны жечь батарею. */
                    let idle = snap.is_none() && aux.is_none();
                    let encoded = snap.as_ref().and_then(|s| serde_json::to_string(s).ok());
                    if encoded != last {
                        if let Some(job) = snap {
                            let _ = job_handle.emit("job:update", job);
                        }
                        last = encoded;
                    }
                    let aux_encoded = serde_json::to_string(&aux).ok();
                    if aux_encoded != last_aux {
                        let _ = job_handle.emit("aux:update", aux);
                        last_aux = aux_encoded;
                    }
                    std::thread::sleep(std::time::Duration::from_millis(if idle { 450 } else { 120 }));
                }
            });
            let stats_handle = app.handle().clone();
            std::thread::spawn(move || loop {
                let _ = stats_handle.emit("stats:update", crate::resources::stats());
                std::thread::sleep(std::time::Duration::from_secs(3));
            });
            /* Окно могли свернуть/закрыть в прошлой сессии: показываем и
               возвращаем нормальный размер, иначе macOS восстановит пустую полосу. */
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
            /* macOS восстанавливает старый кадр окна уже после setup:
               через полсекунды возвращаем нормальный размер принудительно. */
            let handle = app.handle().clone();
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_millis(600));
                if let Some(window) = handle.get_webview_window("main") {
                    fit_window_to_screen(&window);
                    let _ = window.center();
                    let _ = window.unminimize();
                    let _ = window.show();
                    let _ = window.set_focus();
                }
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            discovery::discover_videos,
            discovery::library_videos,
            social::social_upload,
            ai::ai_models,
            ai::ai_running_model,
            ai::ai_complete,
            commands::pick_source,
            commands::pick_second,
            commands::pick_seconds,
            commands::pick_banner,
            bench::bench_encoders,
            commands::available_encoders,
            commands::start_analysis,
            commands::start_export,
            commands::cancel_job,
            commands::boot_info,
            commands::media_url,
            commands::subtitle_cues,
            commands::save_srt,
            commands::cached_transcript,
            commands::pick_srt,
            commands::job_status,
            commands::open_folder,
            commands::open_url,
            commands::pick_cookies,
            commands::pick_output_dir,
            commands::audio_waveform,
            commands::start_download,
            commands::start_transcribe,
            commands::system_stats,
            commands::set_resource_limit,
            commands::length_presets,
            commands::preview_frame,
            commands::probe_media,
            commands::path_exists,
            commands::builtin_library,
            commands::builtin_music,
            commands::pick_music,
            commands::cache_info,
            commands::clear_cache,
            speech::speech_engine,
            commands::whisper_available,
            commands::preview_proxy,
            commands::prepare_preview,
            commands::aux_status,
            commands::analyze_face_crop,
            commands::face_tracking_available,
            commands::qa_dump,
            commands::report_issue,
            commands::logs_text,
            commands::compose_posts,
            publish::publish_disconnect,
            publish::publish_upload,
            publish::publish_login_poll,
            publish::publish_login_start,
            publish::publish_status,
            commands::open_logs,
            commands::projects_list,
            commands::project_save,
            commands::project_load,
            commands::project_delete,
        ])
        .build(tauri::generate_context!())
        .map_err(|err| format!("ошибка запуска окна: {err}"))?
        .run(|app_handle, event| {
            /* Клик по иконке в Dock после закрытия окна — снова показываем его.
               Событие Reopen есть только в macOS-сборке Tauri. */
            #[cfg(target_os = "macos")]
            {
                if let tauri::RunEvent::Reopen { .. } = event {
                    if let Some(window) = app_handle.get_webview_window("main") {
                        let _ = window.show();
                        let _ = window.unminimize();
                        let _ = window.set_focus();
                    }
                }
            }
            #[cfg(not(target_os = "macos"))]
            {
                let _ = (app_handle, event);
            }
        });
    Ok(())
}
