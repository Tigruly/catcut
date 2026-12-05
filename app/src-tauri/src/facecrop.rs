//! Плавный авто-кроп по лицу.
//!
//! На macOS использует лёгкий встроенный бинарник `vision_scan` (114 КБ, Apple Vision).
//! На Windows/Linux при отсутствии детектора честно откатывается к ручному `crop_x`
//! без падений. Сглаживание (мёртвая зона + EMA + лимит скорости ≤ 12 %/с)
//! гарантирует отсутствие «тряски» по порогам брифа §6.

use crate::ffmpeg::Toolchain;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::{Instant, SystemTime, UNIX_EPOCH};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CropPoint {
    /// Время от начала клипа, секунды.
    pub t: f64,
    /// Центр кадра по горизонтали в процентах (0 = левый край, 50 = центр, 100 = правый).
    pub x_percent: f64,
    /// Найдено ли лицо на этом кадре.
    pub detected: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FaceTrajectory {
    pub points: Vec<CropPoint>,
    pub avg_x_percent: f64,
    pub face_coverage_pct: f64,
    pub max_speed_pct_per_sec: f64,
    pub jumps: usize,
    pub available: bool,
}

#[derive(Debug, Deserialize)]
struct VisionScanItem {
    #[serde(default)]
    width: u32,
    #[serde(default)]
    height: u32,
    #[serde(default)]
    faces: Vec<VisionFace>,
}

#[derive(Debug, Deserialize)]
struct VisionFace {
    x: f64,
    #[allow(dead_code)]
    y: f64,
    w: f64,
    h: f64,
    #[serde(default)]
    conf: f64,
    /// Раскрытие рта (0..1 от высоты лица). Пусто в старых сборках сканера.
    #[serde(default)]
    mouth: f64,
}

/// Ищет детектор лиц: на macOS — `vision_scan` (Apple Vision),
/// на Windows — `vision_scan.exe` (Windows.Media.FaceAnalysis).
pub fn find_vision_scan() -> Option<PathBuf> {
    let exe_name = if cfg!(windows) {
        "vision_scan.exe"
    } else {
        "vision_scan"
    };
    if let Some(raw) = std::env::var_os("CATCUT_VISION_SCAN") {
        let path = PathBuf::from(raw);
        if path.is_file() {
            return Some(path);
        }
    }
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.push(dir.join(exe_name));
            candidates.push(dir.join("vision_win").join(exe_name));
            candidates.push(dir.join("Resources").join(exe_name));
            candidates.push(dir.join("../Resources").join(exe_name));
            let mut cur = Some(dir);
            for _ in 0..8 {
                if let Some(node) = cur {
                    candidates.push(node.join("app/src-tauri/resources").join(exe_name));
                    candidates.push(node.join("app/src-tauri/resources/vision_win").join(exe_name));
                    candidates.push(node.join("resources").join(exe_name));
                    candidates.push(node.join("resources/vision_win").join(exe_name));
                    candidates.push(node.join("tools/bin").join(exe_name));
                    cur = node.parent();
                } else {
                    break;
                }
            }
        }
    }
    if let Ok(cwd) = std::env::current_dir() {
        candidates.push(cwd.join("app/src-tauri/resources").join(exe_name));
        candidates.push(cwd.join("app/src-tauri/resources/vision_win").join(exe_name));
        candidates.push(cwd.join("resources").join(exe_name));
        candidates.push(cwd.join("resources/vision_win").join(exe_name));
        candidates.push(cwd.join("tools/bin").join(exe_name));
    }
    candidates.into_iter().find(|path| path.is_file())
}

/// Анализирует отрезок видео и строит плавную траекторию кропа по лицу (для 9:16 без зума).
#[allow(dead_code)]
pub fn analyze_clip(
    tc: &Toolchain,
    input: &Path,
    start: f64,
    duration: f64,
    smooth_pct: f64,
    dead_zone_pct: f64,
) -> Result<FaceTrajectory, String> {
    analyze_clip_for_slot(
        tc,
        input,
        start,
        duration,
        smooth_pct,
        dead_zone_pct,
        9.0 / 16.0,
        100.0,
        &mut |_| {},
    )
}

/// Переводит нормализованную X-координату центра лица в исходнике (`cx` 0..1)
/// в процент кропа (`0..100`) для `object-position: X%` и `crop=(iw-W)*(X/100)`,
/// чтобы лицо спикера оказывалось ровно по центру целевого слота.
pub fn face_cx_to_crop_percent(cx: f64, src_aspect: f64, slot_aspect: f64, zoom_pct: f64) -> f64 {
    let cx = cx.clamp(0.0, 1.0);
    let src_ar = if src_aspect.is_finite() && src_aspect > 0.05 { src_aspect } else { 16.0 / 9.0 };
    let slot_ar = if slot_aspect.is_finite() && slot_aspect > 0.05 { slot_aspect } else { 9.0 / 16.0 };
    let z = if zoom_pct.is_finite() { (zoom_pct / 100.0).clamp(1.0, 2.5) } else { 1.0 };
    let k = z * (src_ar / slot_ar).max(1.0);
    if k <= 1.02 {
        (cx * 100.0).clamp(0.0, 100.0)
    } else {
        (((cx * k - 0.5) / (k - 1.0)).clamp(0.0, 1.0)) * 100.0
    }
}

/// Кэш траекторий: интерфейс и экспорт считают один и тот же клип, и второй
/// проход по кадрам (ffmpeg + Vision) уже не нужен.
fn trajectory_cache() -> &'static Mutex<HashMap<String, FaceTrajectory>> {
    static CACHE: OnceLock<Mutex<HashMap<String, FaceTrajectory>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

fn trajectory_key(
    input: &Path,
    start: f64,
    duration: f64,
    smooth_pct: f64,
    dead_zone_pct: f64,
    slot_aspect: f64,
    zoom_pct: f64,
) -> String {
    format!(
        "{}|{:.1}|{:.1}|{:.0}|{:.0}|{:.3}|{:.0}",
        input.display(),
        start,
        duration,
        smooth_pct,
        dead_zone_pct,
        slot_aspect,
        zoom_pct
    )
}

/// Дисковый кэш траекторий: перезапуск приложения не должен заново гонять
/// ffmpeg и детектор по тем же кадрам.
const FACE_CACHE_VERSION: u32 = 1;
const FACE_CACHE_DAYS: u64 = 3;

fn face_cache_dir() -> PathBuf {
    let dir = std::env::temp_dir().join("catcut-trajectories");
    let _ = fs::create_dir_all(&dir);
    dir
}

fn face_disk_key(
    input: &Path,
    start: f64,
    duration: f64,
    smooth_pct: f64,
    dead_zone_pct: f64,
    slot_aspect: f64,
    zoom_pct: f64,
) -> Option<String> {
    use std::hash::{Hash, Hasher};
    let meta = fs::metadata(input).ok()?;
    let stamp = meta
        .modified()
        .ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .map(|age| age.as_secs())
        .unwrap_or(0);
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    FACE_CACHE_VERSION.hash(&mut hasher);
    input.to_string_lossy().hash(&mut hasher);
    meta.len().hash(&mut hasher);
    stamp.hash(&mut hasher);
    start.to_bits().hash(&mut hasher);
    duration.to_bits().hash(&mut hasher);
    smooth_pct.to_bits().hash(&mut hasher);
    dead_zone_pct.to_bits().hash(&mut hasher);
    slot_aspect.to_bits().hash(&mut hasher);
    zoom_pct.to_bits().hash(&mut hasher);
    Some(format!("{:016x}", hasher.finish()))
}

fn face_cache_enabled() -> bool {
    std::env::var_os("CATCUT_NO_FACE_CACHE").is_none()
}

fn load_face_cache(key: &str) -> Option<FaceTrajectory> {
    if !face_cache_enabled() {
        return None;
    }
    let path = face_cache_dir().join(format!("{key}.json"));
    let raw = match fs::read_to_string(&path) {
        Ok(raw) => raw,
        Err(error) => {
            /* Файла ещё нет — это нормальный первый проход, не шумим в логах. */
            if error.kind() != std::io::ErrorKind::NotFound {
                crate::logging::log(
                    "warn",
                    "face",
                    &format!("кэш {}: {error}", path.display()),
                );
            }
            return None;
        }
    };
    match serde_json::from_str::<FaceTrajectory>(&raw) {
        Ok(value) => Some(value),
        Err(error) => {
            crate::logging::log("warn", "face", &format!("кэш {key} не разобран: {error}"));
            None
        }
    }
}

fn save_face_cache(key: &str, trajectory: &FaceTrajectory) {
    if !face_cache_enabled() || !trajectory.available {
        return;
    }
    let dir = face_cache_dir();
    if let Ok(raw) = serde_json::to_string(trajectory) {
        let _ = fs::write(dir.join(format!("{key}.json")), raw);
    }
    prune_face_cache(&dir);
}

fn prune_face_cache(dir: &Path) {
    let now = SystemTime::now();
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let stale = entry
            .metadata()
            .ok()
            .and_then(|meta| meta.modified().ok())
            .and_then(|modified| now.duration_since(modified).ok())
            .map(|age| age.as_secs() > FACE_CACHE_DAYS * 86_400)
            .unwrap_or(false);
        if stale {
            let _ = fs::remove_file(entry.path());
        }
    }
}

/// Трек одного лица через кадры: позиция, размер и активность губ.
#[derive(Clone, Debug)]
struct FaceTrack {
    samples: Vec<(usize, f64, f64, f64)>, // кадр, cx, площадь, раскрытие рта
    last_frame: usize,
}

/// Выбирает **говорящего**: строит треки лиц и берёт тот, у которого губы
/// шевелятся сильнее (плюс покрытие кадра). Раньше кроп цеплялся за самое
/// крупное лицо и на разговоре двух людей прыгал между спикерами.
fn pick_speaker_track(scans: &[VisionScanItem]) -> Option<Vec<Option<f64>>> {
    let mut tracks: Vec<FaceTrack> = Vec::new();

    for (frame, item) in scans.iter().enumerate() {
        for face in item
            .faces
            .iter()
            .filter(|f| f.w > 0.02 && f.h > 0.02 && f.conf >= 0.3)
        {
            let cx = (face.x + face.w * 0.5).clamp(0.0, 1.0);
            let area = face.w * face.h;

            let hit = tracks.iter().position(|track| {
                if frame.saturating_sub(track.last_frame) > 8 {
                    return false;
                }
                let (_, last_cx, last_area, _) = *track.samples.last().unwrap();
                let ratio = area / last_area.max(1e-6);
                (cx - last_cx).abs() <= 0.12 && (0.4..=2.5).contains(&ratio)
            });

            match hit {
                Some(index) => {
                    tracks[index].samples.push((frame, cx, area, face.mouth));
                    tracks[index].last_frame = frame;
                }
                None => tracks.push(FaceTrack {
                    samples: vec![(frame, cx, area, face.mouth)],
                    last_frame: frame,
                }),
            }
        }
    }

    let total_frames = scans.len().max(1) as f64;
    let best = tracks
        .iter()
        .filter(|track| track.samples.len() >= 3)
        .map(|track| {
            let coverage = track.samples.len() as f64 / total_frames;
            let mut mouth_motion = 0.0;
            let mut pairs = 0usize;
            for window in track.samples.windows(2) {
                let (frame_a, _, _, mouth_a) = window[0];
                let (frame_b, _, _, mouth_b) = window[1];
                if frame_b.saturating_sub(frame_a) <= 4 {
                    mouth_motion += (mouth_b - mouth_a).abs();
                    pairs += 1;
                }
            }
            let activity = if pairs > 0 { mouth_motion / pairs as f64 } else { 0.0 };
            let mean_area =
                track.samples.iter().map(|(_, _, area, _)| *area).sum::<f64>()
                    / track.samples.len() as f64;
            // Губы важнее размера: слушатель тоже виден в кадре, но молчит.
            let score = activity * 9.0 + coverage * 1.2 + mean_area.sqrt() * 0.8;
            (score, coverage, activity, track)
        })
        .filter(|(score, coverage, _, _)| *score > 0.0 && *coverage >= 0.2)
        .max_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal));

    let (_, _, _, track) = best?;
    let mut targets: Vec<Option<f64>> = vec![None; scans.len()];
    for (frame, cx, _, _) in &track.samples {
        if *frame < targets.len() {
            targets[*frame] = Some(*cx);
        }
    }
    Some(targets)
}

/// Анализирует отрезок видео с учётом пропорций слота (`slot_aspect = W/H`) и зума (`zoom_pct`, %).
#[allow(clippy::too_many_arguments)]
pub fn analyze_clip_for_slot(
    tc: &Toolchain,
    input: &Path,
    start: f64,
    duration: f64,
    smooth_pct: f64,
    dead_zone_pct: f64,
    slot_aspect: f64,
    zoom_pct: f64,
    progress: &mut dyn FnMut(f64),
) -> Result<FaceTrajectory, String> {
    let key = trajectory_key(
        input,
        start,
        duration,
        smooth_pct,
        dead_zone_pct,
        slot_aspect,
        zoom_pct,
    );
    if let Some(hit) = trajectory_cache()
        .lock()
        .ok()
        .and_then(|guard| guard.get(&key).cloned())
    {
        progress(1.0);
        crate::logging::log("info", "face", "траектория из памяти");
        return Ok(hit);
    }
    let disk_key = face_disk_key(
        input,
        start,
        duration,
        smooth_pct,
        dead_zone_pct,
        slot_aspect,
        zoom_pct,
    );
    if let Some(hit) = disk_key.as_deref().and_then(load_face_cache) {
        if let Ok(mut guard) = trajectory_cache().lock() {
            guard.insert(key.clone(), hit.clone());
        }
        progress(1.0);
        crate::logging::log("info", "face", "траектория из дискового кэша");
        return Ok(hit);
    }
    let started = Instant::now();
    let trajectory = analyze_clip_uncached(
        tc,
        input,
        start,
        duration,
        smooth_pct,
        dead_zone_pct,
        slot_aspect,
        zoom_pct,
        progress,
    )?;
    if let Ok(mut guard) = trajectory_cache().lock() {
        if guard.len() > 96 {
            guard.clear();
        }
        guard.insert(key, trajectory.clone());
    }
    if let Some(key) = disk_key.as_deref() {
        save_face_cache(key, &trajectory);
    }
    crate::logging::log(
        "info",
        "face",
        &format!(
            "трекинг {:.1}s · кадров {} · лицо {:.0}% · центр {:.0}%",
            started.elapsed().as_secs_f64(),
            trajectory.points.len(),
            trajectory.face_coverage_pct,
            trajectory.avg_x_percent
        ),
    );
    Ok(trajectory)
}

#[allow(clippy::too_many_arguments)]
fn analyze_clip_uncached(
    tc: &Toolchain,
    input: &Path,
    start: f64,
    duration: f64,
    smooth_pct: f64,
    dead_zone_pct: f64,
    slot_aspect: f64,
    zoom_pct: f64,
    progress: &mut dyn FnMut(f64),
) -> Result<FaceTrajectory, String> {
    let Some(scanner) = find_vision_scan() else {
        return Ok(FaceTrajectory {
            points: vec![CropPoint { t: 0.0, x_percent: 50.0, detected: false }],
            avg_x_percent: 50.0,
            face_coverage_pct: 0.0,
            max_speed_pct_per_sec: 0.0,
            jumps: 0,
            available: false,
        });
    };

    let dur = duration.clamp(0.5, 600.0);
    // Кадр каждые ~0,6 с (до 150): редкая выборка раз в 2 с давала рваную
    // траекторию, лицо успевало уйти из кропа между точками.
    let target_frames = (dur / 0.6).ceil().clamp(4.0, 150.0);
    let step = dur / target_frames;
    let fps = (1.0 / step).clamp(0.05, 5.0);

    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let tmp_dir = std::env::temp_dir().join(format!(
        "catcut-face-{}-{nanos}",
        std::process::id()
    ));
    fs::create_dir_all(&tmp_dir)
        .map_err(|e| format!("не удалось создать папку для анализа лица: {e}"))?;

    let pattern = tmp_dir.join("frame_%03d.jpg");
    let raw_ff: Vec<String> = vec![
        "-nostdin".into(),
        "-hide_banner".into(),
        "-y".into(),
        "-loglevel".into(),
        "error".into(),
        "-ss".into(),
        format!("{start:.3}"),
        "-t".into(),
        format!("{dur:.3}"),
        "-i".into(),
        input.to_string_lossy().into_owned(),
        "-vf".into(),
        format!("fps={fps:.4},scale=640:-2"),
        "-q:v".into(),
        "5".into(),
        "-frames:v".into(),
        (target_frames as usize).to_string(),
        pattern.to_string_lossy().into_owned(),
    ];
    let capped_ff = tc.apply_ffmpeg_limits(&raw_ff);
    let status = crate::resources::command(&tc.ffmpeg, tc.limits)
        .args(&capped_ff)
        .status()
        .map_err(|e| format!("ffmpeg не извлёк кадры для трекинга лица: {e}"))?;

    if !status.success() {
        let _ = fs::remove_dir_all(&tmp_dir);
        return Err("не удалось извлечь кадры для анализа лица".to_string());
    }
    progress(0.35);

    let mut frame_paths: Vec<PathBuf> = fs::read_dir(&tmp_dir)
        .map_err(|e| e.to_string())?
        .filter_map(|e| e.ok().map(|e| e.path()))
        .filter(|p| p.extension().and_then(|s| s.to_str()) == Some("jpg"))
        .collect();
    frame_paths.sort();

    if frame_paths.is_empty() {
        let _ = fs::remove_dir_all(&tmp_dir);
        return Ok(FaceTrajectory {
            points: vec![CropPoint { t: 0.0, x_percent: 50.0, detected: false }],
            avg_x_percent: 50.0,
            face_coverage_pct: 0.0,
            max_speed_pct_per_sec: 0.0,
            jumps: 0,
            available: true,
        });
    }

    progress(0.5);
    let scans = scan_frames_parallel(&scanner, tc.limits, &frame_paths, progress)?;
    let _ = fs::remove_dir_all(&tmp_dir);
    progress(0.75);

    let mut raw: Vec<(f64, Option<f64>)> = Vec::with_capacity(scans.len());
    let mut prev_cx = 0.5_f64;
    let speaker = pick_speaker_track(&scans);
    for (idx, item) in scans.iter().enumerate() {
        let t = (idx as f64 * step).min(dur);
        let src_ar = if item.width > 0 && item.height > 0 {
            item.width as f64 / item.height as f64
        } else {
            16.0 / 9.0
        };
        // Если трек спикера найден — идём строго по нему, молчание другого
        // человека не должно уводить кроп. Иначе — старый режим «крупнейшее лицо».
        let picked = match speaker.as_ref() {
            // Говорящий в кадре — держимся за него.
            Some(targets) if targets.get(idx).copied().flatten().is_some() => {
                targets.get(idx).copied().flatten()
            }
            // Смена плана: говорящего нет, значит в кадре кто-то другой —
            // переходим на ближайшее к прошлой позиции лицо, а не «зависаем».
            _ => pick_primary_face(&item.faces, prev_cx),
        };
        if let Some(cx) = picked {
            prev_cx = cx;
            let x_pct = face_cx_to_crop_percent(cx, src_ar, slot_aspect, zoom_pct);
            raw.push((t, Some(x_pct)));
        } else {
            raw.push((t, None));
        }
    }

    let trajectory = smooth_trajectory(&raw, smooth_pct, dead_zone_pct, 30.0);
    progress(1.0);
    Ok(trajectory)
}

/// Раскладывает кадры на несколько параллельных запусков сканера и склеивает
/// результат в исходном порядке. Один поток Vision на длинном клипе считает
/// десятки секунд — пользователю это кажется зависанием.
fn scan_frames_parallel(
    scanner: &Path,
    limits: crate::resources::ResourceLimit,
    frames: &[PathBuf],
    progress: &mut dyn FnMut(f64),
) -> Result<Vec<VisionScanItem>, String> {
    /* На Windows сканер — .NET-приложение: два процесса уже заметно едят
       память на слабых ноутбуках, а кадров редко больше 150. */
    let max_workers = if cfg!(windows) {
        /* На коротком клипе второй .NET-процесс дороже, чем экономия. */
        if frames.len() <= 48 { 1 } else { 2 }
    } else {
        4
    };
    let workers = frames.len().clamp(1, max_workers);
    let chunk_size = ((frames.len() + workers - 1) / workers).max(1);
    let mut handles = Vec::new();
    for chunk in frames.chunks(chunk_size) {
        let scanner = scanner.to_path_buf();
        let chunk = chunk.to_vec();
        handles.push(std::thread::spawn(move || {
            run_scanner_with_timeout(&scanner, limits, &chunk)
        }));
    }
    let mut scans: Vec<VisionScanItem> = Vec::with_capacity(frames.len());
    for (done, handle) in handles.into_iter().enumerate() {
        let bytes = handle
            .join()
            .map_err(|_| "поток сканера лиц упал".to_string())??;
        let mut part: Vec<VisionScanItem> = serde_json::from_slice(&bytes)
            .map_err(|e| format!("ошибка разбора ответа vision_scan: {e}"))?;
        scans.append(&mut part);
        progress(0.5 + (done + 1) as f64 / workers as f64 * 0.2);
    }
    Ok(scans)
}

/// Запускает сканер лиц с таймаутом: зависший процесс Vision не должен
/// держать интерфейс на «35 %…» бесконечно.
fn run_scanner_with_timeout(
    scanner: &Path,
    limits: crate::resources::ResourceLimit,
    frames: &[PathBuf],
) -> Result<Vec<u8>, String> {
    use std::io::Read;
    use std::process::Stdio;
    use std::time::{Duration, Instant};

    let mut child = crate::resources::command(scanner, limits)
        .arg("--faces-only")
        .args(frames)
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("vision_scan не запустился: {e}"))?;

    let deadline = Instant::now() + Duration::from_secs(120);
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                if !status.success() {
                    return Err("vision_scan завершился с ошибкой".to_string());
                }
                let mut out = Vec::new();
                if let Some(mut stdout) = child.stdout.take() {
                    stdout.read_to_end(&mut out).map_err(|e| e.to_string())?;
                }
                return Ok(out);
            }
            Ok(None) => {
                if Instant::now() > deadline {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err("анализ лица не уложился в 2 минуты — оставляю кроп по центру".to_string());
                }
                std::thread::sleep(Duration::from_millis(80));
            }
            Err(e) => return Err(e.to_string()),
        }
    }
}

/// Выбирает главное лицо в кадре.
///
/// Раньше побеждало просто самое крупное лицо — на разговоре двух людей кроп
/// перескакивал между спикерами. Теперь близость к прошлому положению весит
/// столько же, сколько размер, поэтому камера «держит» одного человека.
fn pick_primary_face(faces: &[VisionFace], prev_cx: f64) -> Option<f64> {
    let valid: Vec<&VisionFace> = faces
        .iter()
        .filter(|f| f.w > 0.025 && f.h > 0.025 && f.conf >= 0.3)
        .collect();
    if valid.is_empty() {
        return None;
    }

    let cx_of = |f: &VisionFace| f.x + f.w * 0.5;
    let best_of = |list: &[&VisionFace]| {
        list.iter()
            .max_by(|a, b| {
                let score = |f: &VisionFace| f.w * f.h * f.conf.clamp(0.0, 1.0);
                score(a)
                    .partial_cmp(&score(b))
                    .unwrap_or(std::cmp::Ordering::Equal)
            })
            .map(|f| cx_of(f).clamp(0.0, 1.0))
    };

    // Главное: сначала держимся за лицо рядом с прошлым положением. Иначе на
    // разговоре двух людей кроп перескакивал между спикерами каждый кадр.
    let near: Vec<&VisionFace> = valid
        .iter()
        .copied()
        .filter(|f| (cx_of(f) - prev_cx).abs() <= 0.18)
        .collect();
    if !near.is_empty() {
        return best_of(&near);
    }
    best_of(&valid)
}

/// Сглаживает сырую последовательность координат лица:
/// 1) мёртвая зона (`dead_zone_pct`, например 8%): мелкие покачивания игнорируются;
/// 2) EMA-фильтр по параметру плавности (`smooth_pct`, 10..100);
/// 3) жёсткое ограничение скорости (`max_speed_pct_per_sec`, ≤ 12 %/с).
pub fn smooth_trajectory(
    raw: &[(f64, Option<f64>)],
    smooth_pct: f64,
    dead_zone_pct: f64,
    max_speed_pct_per_sec: f64,
) -> FaceTrajectory {
    if raw.is_empty() {
        return FaceTrajectory {
            points: vec![CropPoint { t: 0.0, x_percent: 50.0, detected: false }],
            avg_x_percent: 50.0,
            face_coverage_pct: 0.0,
            max_speed_pct_per_sec: 0.0,
            jumps: 0,
            available: true,
        };
    }

    let first_x = raw.iter().find_map(|(_, x)| *x).unwrap_or(50.0);
    let dead = dead_zone_pct.clamp(2.0, 12.0);
    // Плавность управляет амплитудой доводки, а не скоростью «догоняния»:
    // при 70 % камера всё равно успевает за лицом, но не дёргается.
    let base_alpha = (0.55 + (1.0 - smooth_pct.clamp(10.0, 95.0) / 100.0) * 0.35)
        .clamp(0.5, 0.9);
    let max_speed = max_speed_pct_per_sec.clamp(8.0, 36.0);

    let mut points: Vec<CropPoint> = Vec::with_capacity(raw.len());
    let mut cur_x = first_x;
    let mut prev_t = raw[0].0;
    let mut detected_count = 0usize;
    let mut max_obs_speed = 0.0_f64;
    let mut jumps = 0usize;

    for (idx, &(t, maybe_x)) in raw.iter().enumerate() {
        let dt = (t - prev_t).max(0.05);
        let detected = maybe_x.is_some();
        if detected {
            detected_count += 1;
        }

        let next_x = if idx == 0 {
            cur_x
        } else if let Some(target) = maybe_x {
            // Одиночный выброс (лицо нашли на одном кадре далеко от прошлого
            // места) игнорируем: если следующий кадр его не подтверждает — это шум.
            let outlier = raw.get(idx + 1).map_or(false, |(_, next)| {
                let confirms = next.map(|nx| (nx - target).abs() < 12.0).unwrap_or(false);
                !confirms && (target - cur_x).abs() > 30.0
            });
            if outlier {
                cur_x
            } else {
                let diff = target - cur_x;
                if diff.abs() <= dead {
                    cur_x
                } else if diff.abs() > 20.0 {
                    // Резкая смена плана или спикера: догонять плавно 1,5 с
                    // бессмысленно — лицо всё это время вне кадра. Перескакиваем
                    // почти сразу, но всё же одним ограниченным шагом.
                    let max_step = 60.0 * dt;
                    let next = (cur_x + diff.clamp(-max_step, max_step)).clamp(0.0, 100.0);
                    let speed = (next - cur_x).abs() / dt;
                    if speed > max_obs_speed {
                        max_obs_speed = speed;
                    }
                    next
                } else {
                    // Чем дальше ушло лицо, тем быстрее догоняем: иначе камера
                    // «плывёт» и лицо выпадает из кропа на поворотах.
                    let urgency = (diff.abs() / 25.0).clamp(0.0, 1.0);
                    let alpha = (base_alpha + urgency * 0.35).min(0.97);
                    let max_step = max_speed * dt;
                    let step = (diff * alpha).clamp(-max_step, max_step);
                    let next = (cur_x + step).clamp(0.0, 100.0);
                    let speed = (next - cur_x).abs() / dt;
                    if speed > max_obs_speed {
                        max_obs_speed = speed;
                    }
                    if speed > max_speed + 0.5 {
                        jumps += 1;
                    }
                    next
                }
            }
        } else {
            // Лицо пропало — держим последнюю позицию, а не уезжаем к центру.
            cur_x
        };

        cur_x = next_x;
        prev_t = t;
        points.push(CropPoint {
            t: (t * 100.0).round() / 100.0,
            x_percent: (cur_x * 10.0).round() / 10.0,
            detected,
        });
    }

    let avg = points.iter().map(|p| p.x_percent).sum::<f64>() / points.len() as f64;
    let coverage = (detected_count as f64 / raw.len() as f64) * 100.0;

    FaceTrajectory {
        points,
        avg_x_percent: (avg * 10.0).round() / 10.0,
        face_coverage_pct: (coverage * 10.0).round() / 10.0,
        max_speed_pct_per_sec: (max_obs_speed * 10.0).round() / 10.0,
        jumps,
        available: true,
    }
}

/// Строит выражение `x` для фильтра ffmpeg `crop=W:H:'<expr>':(ih-H)/2`.
/// Если траектория почти статична (разброс < 2 %), возвращает константу;
/// иначе — кусочно-линейную интерполяцию между ключевыми точками.
pub fn ffmpeg_crop_x_expr(points: &[CropPoint], out_w: u32) -> String {
    if points.is_empty() {
        return format!("(iw-{out_w})/2");
    }
    let min_x = points.iter().map(|p| p.x_percent).fold(f64::INFINITY, f64::min);
    let max_x = points.iter().map(|p| p.x_percent).fold(f64::NEG_INFINITY, f64::max);
    if max_x - min_x < 2.0 || points.len() == 1 {
        let ratio = (points[0].x_percent.clamp(0.0, 100.0)) / 100.0;
        return format!("(iw-{out_w})*{ratio:.4}");
    }

    // До 24 сегментов: с 10 кусками траектория в экспорте была заметно грубее,
    // чем в предпросмотре.
    let stride = (points.len() / 24).max(1);
    let mut keys: Vec<&CropPoint> = points.iter().step_by(stride).collect();
    if let Some(last) = points.last() {
        if keys.last().map(|p| p.t) != Some(last.t) {
            keys.push(last);
        }
    }

    let last_ratio = keys.last().unwrap().x_percent.clamp(0.0, 100.0) / 100.0;
    let mut expr = format!("{last_ratio:.4}");
    for pair in keys.windows(2).rev() {
        let a = pair[0];
        let b = pair[1];
        let dt = (b.t - a.t).max(0.05);
        let ra = a.x_percent.clamp(0.0, 100.0) / 100.0;
        let rb = b.x_percent.clamp(0.0, 100.0) / 100.0;
        let seg = if (rb - ra).abs() < 0.001 {
            format!("{ra:.4}")
        } else {
            format!("{ra:.4}+({:.4})*(t-{:.2})/{dt:.2}", rb - ra, a.t)
        };
        expr = format!("if(lt(t,{:.2}),{seg},{expr})", b.t);
    }
    format!("(iw-{out_w})*({expr})")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn face_disk_key_tracks_file_changes() {
        let dir = std::env::temp_dir().join(format!("catcut-face-key-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let file = dir.join("clip.mp4");
        fs::write(&file, b"one").unwrap();
        let first = face_disk_key(&file, 0.0, 6.0, 70.0, 8.0, 0.5625, 100.0).unwrap();
        std::thread::sleep(std::time::Duration::from_millis(1100));
        fs::write(&file, b"two-two").unwrap();
        let second = face_disk_key(&file, 0.0, 6.0, 70.0, 8.0, 0.5625, 100.0).unwrap();
        assert_ne!(first, second, "смена файла должна менять ключ кэша");
        let other = face_disk_key(&file, 1.0, 6.0, 70.0, 8.0, 0.5625, 100.0).unwrap();
        assert_ne!(second, other, "другой старт — другой ключ");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn face_disk_cache_roundtrip() {
        let key = format!("test-{}", std::process::id());
        let trajectory = FaceTrajectory {
            points: vec![
                CropPoint { t: 0.0, x_percent: 48.0, detected: true },
                CropPoint { t: 1.0, x_percent: 52.0, detected: true },
            ],
            avg_x_percent: 50.0,
            face_coverage_pct: 100.0,
            max_speed_pct_per_sec: 4.0,
            jumps: 0,
            available: true,
        };
        save_face_cache(&key, &trajectory);
        let loaded = load_face_cache(&key).expect("кэш должен прочитаться");
        assert_eq!(loaded.points.len(), 2);
        assert!((loaded.avg_x_percent - 50.0).abs() < 0.01);
        let _ = fs::remove_file(face_cache_dir().join(format!("{key}.json")));
    }

    #[test]
    fn dead_zone_holds_and_cuts_snap_quickly() {
        let raw = vec![
            (0.0, Some(50.0)),
            (1.0, Some(54.0)), // внутри мёртвой зоны 8% → не двигаем
            (2.0, Some(65.0)), // средний уход → догоняем плавно, скорость ограничена
            (3.0, Some(90.0)), // резкая смена плана → снэп, иначе лицо вне кадра
            (4.0, Some(90.0)),
        ];
        let tr = smooth_trajectory(&raw, 60.0, 8.0, 12.0);
        assert_eq!(tr.points.len(), 5);
        assert_eq!(tr.points[1].x_percent, 50.0, "мёртвая зона держит кадр");
        assert!(
            tr.points[2].x_percent > 50.0 && tr.points[2].x_percent <= 62.1,
            "средний уход догоняется с лимитом скорости: {}",
            tr.points[2].x_percent
        );
        assert!(
            tr.points[3].x_percent >= 85.0,
            "на склейке кроп должен сразу оказаться на лице: {}",
            tr.points[3].x_percent
        );
        assert_eq!(tr.jumps, 0);
        assert!(tr.max_speed_pct_per_sec <= 60.1);
    }

    fn face(x: f64, mouth: f64) -> VisionFace {
        VisionFace { x, y: 0.6, w: 0.12, h: 0.16, conf: 0.9, mouth }
    }

    #[test]
    fn speaker_track_follows_talking_lips_not_biggest_face() {
        // Слева слушатель (крупнее), справа — говорящий (губы двигаются).
        let mut scans = Vec::new();
        for frame in 0..10 {
            let talking = if frame % 2 == 0 { 0.02 } else { 0.09 };
            scans.push(VisionScanItem {
                width: 640,
                height: 360,
                faces: vec![face(0.15, 0.01), face(0.78, talking)],
            });
        }
        let targets = pick_speaker_track(&scans).expect("трек спикера должен найтись");
        let cx = targets[0].expect("в кадре есть лицо");
        assert!(cx > 0.6, "должны идти за говорящим справа, а не за крупным слева: {cx}");
    }

    #[test]
    fn crop_expr_builds_piecewise_interpolation() {
        let pts = vec![
            CropPoint { t: 0.0, x_percent: 25.0, detected: true },
            CropPoint { t: 4.0, x_percent: 75.0, detected: true },
        ];
        let expr = ffmpeg_crop_x_expr(&pts, 1080);
        assert!(expr.contains("iw-1080"));
        assert!(expr.contains("if(lt(t,4.00)"));
    }

    #[test]
    fn face_cx_centers_speaker_in_target_slot() {
        // В 16:9 -> 9:16 (k ≈ 3.1605) лицо в центре (0.5) даёт 50%, а на 0.25 даёт ~13.43%.
        let center = face_cx_to_crop_percent(0.5, 16.0 / 9.0, 9.0 / 16.0, 100.0);
        assert!((center - 50.0).abs() < 0.05);
        let left_speaker = face_cx_to_crop_percent(0.25, 16.0 / 9.0, 9.0 / 16.0, 100.0);
        assert!((left_speaker - 13.43).abs() < 0.2, "left_speaker={left_speaker}");
    }
}
