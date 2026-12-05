//! Сведения о железе для отчёта об ошибке: ОС, CPU, RAM, GPU, диск, загрузка.
//!
//! Модель GPU на macOS берём из `system_profiler`, на Windows — из
//! `Win32_VideoController`; результат кэшируется, потому что команда небыстрая,
//! а отчёт может собираться несколько раз за сеанс.

use std::sync::OnceLock;

/// Модели видеокарт: на ноутбуках их бывает две — встроенная и дискретная.
static GPU_NAMES: OnceLock<Vec<String>> = OnceLock::new();

fn gpu_names() -> &'static [String] {
    GPU_NAMES.get_or_init(detect_gpus)
}

#[cfg(target_os = "macos")]
fn detect_gpus() -> Vec<String> {
    let output = std::process::Command::new("/usr/sbin/system_profiler")
        .args(["SPDisplaysDataType"])
        .output();
    match output {
        Ok(out) if out.status.success() => {
            parse_system_profiler(&String::from_utf8_lossy(&out.stdout))
        }
        _ => Vec::new(),
    }
}

#[cfg(target_os = "windows")]
fn detect_gpus() -> Vec<String> {
    let script = "Get-CimInstance Win32_VideoController | ForEach-Object { \
        $mb = if ($_.AdapterRAM) { [math]::Round($_.AdapterRAM / 1MB) } else { 0 }; \
        \"$($_.Name)|$mb|$($_.DriverVersion)\" }";
    let mut cmd = std::process::Command::new("powershell");
    cmd.args(["-NoProfile", "-NonInteractive", "-Command", script]);
    crate::resources::hide_console(&mut cmd);
    match cmd.output() {
        Ok(out) if out.status.success() => {
            parse_windows_gpus(&String::from_utf8_lossy(&out.stdout))
        }
        _ => Vec::new(),
    }
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
fn detect_gpus() -> Vec<String> {
    Vec::new()
}

/// Блок видеокарты в выводе `system_profiler SPDisplaysDataType`.
#[derive(Default)]
struct MacGpu {
    name: String,
    vram: String,
    metal: String,
}

/// Достаёт название чипа, объём памяти и версию Metal из текста system_profiler.
fn parse_system_profiler(raw: &str) -> Vec<String> {
    let mut gpus: Vec<MacGpu> = Vec::new();
    for line in raw.lines() {
        let line = line.trim();
        let (key, value) = match line.split_once(':') {
            Some((key, value)) => (key.trim(), value.trim()),
            None => continue,
        };
        match key {
            "Chipset Model" => gpus.push(MacGpu {
                name: if value.is_empty() { "GPU".into() } else { value.into() },
                ..Default::default()
            }),
            "VRAM (Total)" | "VRAM (Dynamic, Max)" => {
                if let Some(gpu) = gpus.last_mut() {
                    gpu.vram = value.to_string();
                }
            }
            "Metal Support" => {
                if let Some(gpu) = gpus.last_mut() {
                    gpu.metal = value.to_string();
                }
            }
            _ => {}
        }
    }
    gpus.into_iter()
        .map(|gpu| {
            let mut text = gpu.name;
            if !gpu.vram.is_empty() {
                text.push_str(&format!(" · VRAM {}", gpu.vram));
            }
            if !gpu.metal.is_empty() {
                text.push_str(&format!(" · {}", gpu.metal));
            }
            text
        })
        .collect()
}

/// Строки вида `Название|2048|31.0.15.3623` → читаемый текст.
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
fn parse_windows_gpus(raw: &str) -> Vec<String> {
    raw.lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .map(|line| {
            let mut parts = line.split('|');
            let name = parts.next().unwrap_or("GPU").trim();
            let mb = parts.next().unwrap_or("0").trim();
            let driver = parts.next().unwrap_or("").trim();
            let mut text = if name.is_empty() { "GPU".to_string() } else { name.to_string() };
            if let Ok(mb) = mb.parse::<u64>() {
                if mb > 0 {
                    text.push_str(&format!(" · {} ГБ", format_gb(mb as f64 / 1024.0)));
                }
            }
            if !driver.is_empty() {
                text.push_str(&format!(" · драйвер {driver}"));
            }
            text
        })
        .collect()
}

fn format_gb(value: f64) -> String {
    let rounded = (value * 10.0).round() / 10.0;
    if (rounded - rounded.round()).abs() < 1e-9 {
        format!("{}", rounded.round() as i64)
    } else {
        format!("{rounded:.1}").replace('.', ",")
    }
}

fn gpu_line_with(load: Option<f64>) -> String {
    let names = gpu_names();
    let load = load
        .map(|pct| format!(" · загрузка {}%", pct.round() as i64))
        .unwrap_or_default();
    if names.is_empty() {
        format!("GPU: н/д{load}")
    } else {
        format!("GPU: {}{load}", names.join("; "))
    }
}

/// Полный блок «Система» для `system.txt` и копируемого отчёта.
pub fn summary() -> String {
    let gpu_load = crate::resources::stats().gpu_percent;
    let mut sys = sysinfo::System::new_all();
    /* Загрузку CPU считаем сами: в CLI-режиме фоновый сэмплер ещё не успел
       сделать первый замер, и в отчёте были бы нули. */
    std::thread::sleep(sysinfo::MINIMUM_CPU_UPDATE_INTERVAL);
    sys.refresh_cpu_usage();
    sys.refresh_memory();

    let cpu_brand = sys
        .cpus()
        .first()
        .map(|cpu| cpu.brand().trim().to_string())
        .filter(|brand| !brand.is_empty())
        .unwrap_or_else(|| "н/д".to_string());
    let physical = sys.physical_core_count().unwrap_or(0);
    let logical = sys.cpus().len().max(1);
    let total_mb = sys.total_memory() / (1024 * 1024);
    let used_mb = sys.used_memory() / (1024 * 1024);
    let ram_pct = if total_mb > 0 {
        used_mb as f64 / total_mb as f64 * 100.0
    } else {
        0.0
    };

    let os = sysinfo::System::long_os_version()
        .or_else(sysinfo::System::name)
        .unwrap_or_else(|| std::env::consts::OS.to_string());
    let kernel = sysinfo::System::kernel_version().unwrap_or_else(|| "н/д".to_string());
    let host = sysinfo::System::host_name().unwrap_or_else(|| "н/д".to_string());

    let (disk_free_gb, disk_total_gb) = system_disk();
    let gpu = match gpu_load {
        Some(pct) => gpu_line_with(Some(pct)),
        None => gpu_line_with(None),
    };

    let lines = [
        format!("приложение: CatCut {} (app.catcut)", env!("CARGO_PKG_VERSION")),
        format!("ОС: {os} · ядро {kernel}"),
        format!("архитектура: {} · хост: {host}", std::env::consts::ARCH),
        format!(
            "CPU: {cpu_brand} · {} физ. / {logical} лог. ядер · загрузка {}%",
            if physical > 0 { physical.to_string() } else { "н/д".into() },
            sys.global_cpu_usage().round() as i64
        ),
        format!(
            "RAM: {} / {} ГБ ({}%)",
            format_gb(used_mb as f64 / 1024.0),
            format_gb(total_mb as f64 / 1024.0),
            ram_pct.round() as i64
        ),
        gpu,
        format!(
            "диск: {} ГБ свободно из {} ГБ",
            format_gb(disk_free_gb),
            format_gb(disk_total_gb)
        ),
        format!(
            "потоков в работе: {} · лимит ресурсов: {}%",
            std::thread::available_parallelism().map(|n| n.get()).unwrap_or(1),
            crate::resources::active_limit().percent()
        ),
    ];
    lines.join("\n")
}

/// Свободное и общее место системного диска (без обращения к сэмплеру).
fn system_disk() -> (f64, f64) {
    let disks = sysinfo::Disks::new_with_refreshed_list();
    let wanted = if cfg!(windows) { "C:\\" } else { "/" };
    let disk = disks
        .iter()
        .find(|disk| disk.mount_point().to_string_lossy() == wanted)
        .or_else(|| disks.iter().next());
    match disk {
        Some(disk) => {
            let total = disk.total_space() as f64 / 1_073_741_824.0;
            let free = disk.available_space() as f64 / 1_073_741_824.0;
            (free, total)
        }
        None => (0.0, 0.0),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_mac_gpu_block() {
        let raw = "      Chipset Model: Apple M2\n\
                   Total Number of Cores: 8\n\
                   Metal Support: Metal 3\n\
             \n\
                   Displays:\n\
                   Resolution: 2560 x 1440\n";
        let gpus = parse_system_profiler(raw);
        assert_eq!(gpus.len(), 1);
        assert!(gpus[0].contains("Apple M2"));
        assert!(gpus[0].contains("Metal 3"));
    }

    #[test]
    fn parses_two_mac_gpus_without_mixing_fields() {
        let raw = "Chipset Model: Apple M2\nVRAM (Dynamic, Max): 12 GB\nMetal Support: Metal 3\n\
                   Chipset Model: AMD Radeon Pro 5500M\nVRAM (Total): 4 GB\nMetal Support: Metal 2\n";
        let gpus = parse_system_profiler(raw);
        assert_eq!(gpus.len(), 2);
        assert!(gpus[0].contains("Apple M2"));
        assert!(!gpus[0].contains("AMD"));
        assert!(gpus[1].contains("Radeon"));
        assert!(gpus[1].contains("4 GB"));
    }

    #[test]
    fn parses_windows_gpu_lines() {
        let gpus = parse_windows_gpus(
            "NVIDIA GeForce RTX 3060|6144|31.0.15.3623\r\nIntel UHD|128|\r\n",
        );
        assert_eq!(gpus.len(), 2);
        assert!(gpus[0].contains("RTX 3060"));
        assert!(gpus[0].contains("6 ГБ"));
        assert!(gpus[1].contains("Intel UHD"));
        assert!(!gpus[1].contains("драйвер"));
    }

    #[test]
    fn summary_has_cpu_gpu_ram_and_disk() {
        let text = summary();
        for marker in ["CPU:", "GPU:", "RAM:", "диск:", "приложение: CatCut"] {
            assert!(text.contains(marker), "в отчёте нет {marker}:\n{text}");
        }
        assert!(!text.contains("н/д\n"), "пустые поля не нужны:\n{text}");
    }

    #[test]
    fn formats_ram_like_a_human() {
        assert_eq!(format_gb(16.0), "16");
        assert_eq!(format_gb(15.75), "15,8");
    }
}
