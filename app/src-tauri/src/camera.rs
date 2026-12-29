//! Map the output clock back to the source before applying clip-specific pan keys.
use crate::facecrop::CropPoint;

fn from_output(segments: &[(f64, f64)], speed: f64) -> String {
    let mut time = format!("t*{speed:.5}");
    if segments.len() > 1 {
        let mut elapsed = 0.0;
        time.push_str(&format!("+{:.5}", segments[0].0));
        for pair in segments.windows(2) {
            elapsed += pair[0].1 - pair[0].0;
            let gap = pair[1].0 - pair[0].1;
            time.push_str(&format!("+gte(t,{:.5})*{gap:.5}", elapsed / speed));
        }
    }
    time
}

// A balanced tree keeps the FFmpeg expression parser stack small even for 64 keys.
fn curve(keys: &[CropPoint]) -> String {
    if keys.len() == 1 {
        return format!("{:.6}", keys[0].x_percent / 100.0);
    }
    if keys.len() == 2 {
        let a = &keys[0];
        let b = &keys[1];
        return format!(
            "{:.6}+({:.6})*clip((ld(0)-{:.6})/{:.6},0,1)",
            a.x_percent / 100.0,
            (b.x_percent - a.x_percent) / 100.0,
            a.t,
            b.t - a.t
        );
    }
    let i = keys.len() / 2;
    format!(
        "if(lt(ld(0),{:.6}),{},{})",
        keys[i].t,
        curve(&keys[..=i]),
        curve(&keys[i..])
    )
}

pub fn expression(
    auto: Option<String>,
    keys: &[CropPoint],
    width: u32,
    duration: f64,
    segments: &[(f64, f64)],
    speed: f64,
) -> Result<Option<String>, String> {
    if keys.is_empty() && auto.is_none() {
        return Ok(None);
    }
    if keys.len() > 64
        || keys.iter().any(|k| {
            !(0.0..=duration + 0.001).contains(&k.t) || !(0.0..=100.0).contains(&k.x_percent)
        })
        || keys.windows(2).any(|p| p[1].t - p[0].t < 0.001)
    {
        return Err("Проверьте время и положение точек камеры".into());
    }
    // ffmpeg_crop_x_expr only uses the variable t and the functions if, lt.
    let tracked = auto.map(|s| s.replace("(t,", "(ld(0),").replace("(t-", "(ld(0)-"));
    let value = if keys.is_empty() {
        tracked.unwrap()
    } else {
        let manual = format!("(iw-{width})*({})", curve(keys));
        if let Some(base) = tracked {
            let start = keys[0].t;
            let end = keys[keys.len() - 1].t;
            format!("st(1,clip(1-max({start:.6}-ld(0),ld(0)-{end:.6})/0.6,0,1));({manual})*ld(1)+({base})*(1-ld(1))")
        } else {
            manual
        }
    };
    Ok(Some(format!(
        "st(0,{});{value}",
        from_output(segments, speed)
    )))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn pan_with_speed_and_silence() {
        let keys = [
            CropPoint {
                t: 1.,
                x_percent: 0.,
                detected: false,
            },
            CropPoint {
                t: 3.,
                x_percent: 100.,
                detected: false,
            },
        ];
        let expr = expression(None, &keys, 100, 5., &[(0., 2.), (3., 5.)], 2.)
            .unwrap()
            .unwrap();
        assert!(expr.contains("gte(t,1.00000)*1.00000"));
        assert!(expression(None, &keys, 100, 1., &[], 1.).is_err());
    }
    #[test]
    fn ffmpeg_applies_manual_key_and_returns_to_auto() {
        let tool = std::path::Path::new(if cfg!(windows) {
            "resources/ffmpeg.exe"
        } else {
            "resources/ffmpeg"
        });
        if !tool.exists() {
            return;
        }
        let key = CropPoint {
            t: 1.,
            x_percent: 100.,
            detected: false,
        };
        let expr = expression(Some("(iw-8)*0".into()), &[key], 8, 3., &[], 1.)
            .unwrap()
            .unwrap();
        let out = std::process::Command::new(tool)
            .args([
                "-loglevel",
                "error",
                "-f",
                "lavfi",
                "-i",
                "color=black:s=16x8:r=1:d=3,drawbox=x=8:y=0:w=8:h=8:color=white:t=fill",
                "-vf",
                &format!("crop=8:8:'{expr}':0"),
                "-pix_fmt",
                "gray",
                "-f",
                "rawvideo",
                "pipe:1",
            ])
            .output()
            .unwrap();
        assert!(
            out.status.success(),
            "{}",
            String::from_utf8_lossy(&out.stderr)
        );
        assert!(out.stdout[0] < 10 && out.stdout[64] > 240 && out.stdout[128] < 10);
    }
}
