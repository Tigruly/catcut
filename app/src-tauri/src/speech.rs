use crate::subs::{self, Cue, CueWord, WhisperTools};
use std::{
    fs,
    io::{Read, Seek, SeekFrom},
    path::{Path, PathBuf},
    sync::atomic::{AtomicBool, Ordering},
};
use tinyasr::{Models, Transcription};

static WHISPER: AtomicBool = AtomicBool::new(false);
pub fn init(base: &Path) {
    WHISPER.store(
        fs::read_to_string(base.join("speech-engine"))
            .as_deref()
            .ok()
            == Some("whisper"),
        Ordering::Relaxed,
    );
}
fn dir() -> Option<PathBuf> {
    subs::candidates("models", "resources/models", &mut vec![])
        .into_iter()
        .find(|p| {
            ["en-ru-uk.tzf", "silero_vad.onnx", "tinylid.bin"]
                .iter()
                .all(|n| p.join(n).is_file())
        })
}
pub fn tiny() -> bool {
    !WHISPER.load(Ordering::Relaxed) && dir().is_some()
}
#[tauri::command]
pub fn speech_engine(
    app: tauri::AppHandle,
    choice: Option<String>,
) -> Result<serde_json::Value, String> {
    use tauri::Manager;
    let available = dir().is_some();
    let whisper = WhisperTools::discover().is_ok();
    if let Some(name) = choice {
        if !matches!(name.as_str(), "tinyasr" | "whisper")
            || !(if name == "tinyasr" {
                available
            } else {
                whisper
            })
        {
            return Err("Модель недоступна".into());
        }
        let base = app.path().app_data_dir().map_err(|e| e.to_string())?;
        fs::create_dir_all(&base)
            .and_then(|_| fs::write(base.join("speech-engine"), &name))
            .map_err(|e| e.to_string())?;
        WHISPER.store(name == "whisper", Ordering::Relaxed);
    }
    Ok(
        serde_json::json!({"tinyasr":available,"whisper":whisper,"selected":if tiny(){"tinyasr"}else{"whisper"}}),
    )
}

pub struct Tiny {
    models: Models,
    lid: Option<tinyasr::lid::Model>,
}
impl Tiny {
    pub fn load(auto: bool) -> Result<Self, String> {
        let p = dir().ok_or("Нет моделей TinyASR")?;
        let mut models = Models::load_file(p.join("en-ru-uk.tzf"), p.join("silero_vad.onnx"))?;
        let threads = crate::resources::active_limit().threads().min(8);
        models.set_threads(threads);
        let lid = if auto {
            let mut l = tinyasr::lid::Model::from_file(p.join("tinylid.bin"))?;
            l.set_threads(threads);
            l.set_vad(&fs::read(p.join("silero_vad.onnx")).map_err(|e| e.to_string())?)?;
            Some(l)
        } else {
            None
        };
        Ok(Self { models, lid })
    }
    pub fn run(
        &self,
        path: &Path,
        lang: &str,
        srt: &Path,
        progress: &mut dyn FnMut(f64),
    ) -> Result<Vec<Cue>, String> {
        let mut f = fs::File::open(path).map_err(|e| e.to_string())?;
        let bytes = wav_data(&mut f).map_err(|e| format!("TinyASR: {e}"))?;
        let mut pcm = vec![0u8; 32000 * 30];
        let mut read = 0;
        let mut decoder = None;
        let mut cues = vec![];
        while read < bytes {
            if crate::ffmpeg::cancel_requested() {
                return Err("Распознавание отменено".into());
            }
            let n = (bytes - read).min(pcm.len());
            f.read_exact(&mut pcm[..n]).map_err(|e| e.to_string())?;
            let samples: Vec<_> = pcm[..n]
                .chunks_exact(2)
                .map(|p| i16::from_le_bytes([p[0], p[1]]) as f32 / 32768.)
                .collect();
            read += n;
            if decoder.is_none() {
                let language = match &self.lid {
                    Some(lid) => match lid.detect(&samples, &["ru", "en", "uk"]) {
                        Some((code, _)) => code,
                        None if read < bytes => continue,
                        None => "ru".into(),
                    },
                    None => lang.to_string(),
                };
                decoder = Some((
                    Transcription::new(&self.models, &language, tinyasr::DEFAULT_BEAM)?,
                    (read - n) as f64 / 32000. - 0.4,
                ));
                decoder.as_mut().unwrap().0.push(&[0.0; 6400]);
                pcm.resize(32000 * 3, 0);
            }
            let (d, offset) = decoder.as_mut().unwrap();
            d.push(&samples);
            if read == bytes {
                d.finish();
            }
            for words in d.by_ref() {
                if crate::ffmpeg::cancel_requested() {
                    return Err("Распознавание отменено".into());
                }
                add_words(&mut cues, words, *offset);
            }
            progress(100. * read as f64 / bytes as f64);
        }
        if !cues.is_empty() {
            fs::write(
                srt.with_extension("words.json"),
                serde_json::to_vec(&cues).map_err(|e| e.to_string())?,
            )
            .map_err(|e| e.to_string())?;
            fs::write(srt, subs::format_srt(&cues)).map_err(|e| e.to_string())?;
        }
        Ok(cues)
    }
}

// Input is always FFmpeg's mono 16 kHz PCM16. Skip metadata and padding.
fn wav_data(f: &mut fs::File) -> std::io::Result<usize> {
    f.seek(SeekFrom::Start(12))?;
    loop {
        let mut h = [0; 8];
        f.read_exact(&mut h)?;
        let size = u32::from_le_bytes(h[4..].try_into().unwrap()) as usize;
        if &h[..4] == b"data" {
            return Ok(size);
        }
        f.seek(SeekFrom::Current((size + size % 2) as i64))?;
    }
}
fn add_words(out: &mut Vec<Cue>, words: Vec<tinyasr::Word>, offset: f64) {
    let mut line: Option<Cue> = None;
    for w in words {
        let text = w.text.trim();
        if text.is_empty() {
            continue;
        }
        let start = (offset + w.start as f64).max(0.);
        let end = (offset + w.end as f64).max(start + 0.01);
        if line.as_ref().is_some_and(|c| {
            c.words.len() >= 7
                || start - c.end > 0.55
                || end - c.start > 3.8
                || c.text.chars().count() + text.chars().count() > 48
        }) {
            out.push(line.take().unwrap());
        }
        let c = line.get_or_insert_with(|| Cue {
            start,
            end,
            text: String::new(),
            words: vec![],
        });
        if !c.text.is_empty() && !w.join {
            c.text.push(' ')
        }
        c.text.push_str(text);
        c.end = end;
        c.words.push(CueWord {
            start,
            end,
            word: text.into(),
        });
        if text.ends_with(['.', '!', '?']) {
            out.push(line.take().unwrap())
        }
    }
    if let Some(c) = line {
        out.push(c)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn russian_and_auto() {
        let Ok(path) = std::env::var("CATCUT_SAMPLE_WAV") else {
            return;
        };
        for lang in ["ru", "auto"] {
            let srt =
                std::env::temp_dir().join(format!("catcut-tiny-{}-{lang}.srt", std::process::id()));
            let cues = Tiny::load(lang == "auto")
                .unwrap()
                .run(Path::new(&path), lang, &srt, &mut |_| {})
                .unwrap();
            println!(
                "{lang} {:?}",
                cues.iter().map(|c| &c.text).collect::<Vec<_>>()
            );
            assert!(cues.len() >= 2);
            assert!(subs::load_cues_from_path(&srt)
                .unwrap()
                .iter()
                .all(|c| !c.words.is_empty() && c.end > c.start));
            let _ = fs::remove_file(srt.with_extension("words.json"));
            let _ = fs::remove_file(srt);
        }
    }
    #[test]
    fn splits_pauses_and_keeps_source_times() {
        let mut out = vec![];
        let words = [0., 2.]
            .into_iter()
            .map(|start| tinyasr::Word {
                text: "да".into(),
                start,
                end: start + 0.3,
                join: false,
            })
            .collect();
        add_words(&mut out, words, 10.);
        assert_eq!(out.len(), 2);
        assert_eq!(out[1].words[0].start, 12.);
    }
}
