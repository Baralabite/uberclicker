use super::{Feed, Point, Shape, Style};
use grafton_ndi::{FrameRate, Ndi, PixelFormat, Sender, SenderOptions, VideoFrame};
use serde::Deserialize;
use std::{
    io::Write,
    process::{Command, Stdio},
    sync::Arc,
};

const WIDTH: usize = 1920;
const HEIGHT: usize = 1080;
const BLUE: [u8; 4] = [255, 0, 0, 255];

// Straight-alpha BGRA for NDI. DeckLink carries a single blue-keyed fill.
fn render(pixels: &mut [u8], style: Style, point: Option<Point>, key: bool) {
    let background = if key {
        BLUE
    } else if point.is_some() && style.shape == Shape::Spotlight {
        [0, 0, 0, (u16::from(style.dim) * 255 / 100) as u8]
    } else {
        [0; 4]
    };
    if background == [0; 4] {
        pixels.fill(0);
    } else {
        for pixel in pixels.chunks_exact_mut(4) {
            pixel.copy_from_slice(&background);
        }
    }
    let Some(point) = point else { return };
    let [r, g, b] = style.rgb;
    let cx = (point.x * WIDTH as f64) as i32;
    let cy = (point.y * HEIGHT as f64) as i32;
    let radius = (style.radius * HEIGHT as f64 / 100.) as f32;
    let edge = (radius * 1.3).ceil() as i32 + 4;
    let stroke = (radius * 0.12).clamp(3., 9.);
    for y in (cy - edge).max(0)..(cy + edge).min(HEIGHT as i32) {
        for x in (cx - edge).max(0)..(cx + edge).min(WIDTH as i32) {
            let distance = (((x - cx).pow(2) + (y - cy).pow(2)) as f32).sqrt();
            let border = match style.shape {
                Shape::Spotlight => {
                    let alpha = ((distance / radius - 1.) / 0.25).clamp(0., 1.);
                    pixels[(y as usize * WIDTH + x as usize) * 4 + 3] =
                        (alpha * background[3] as f32) as u8;
                    continue;
                }
                Shape::Dot => distance - radius,
                Shape::Ring => (distance - radius).abs() - stroke / 2.,
            };
            let colour = if border <= 0. {
                [b, g, r, 255]
            } else if border <= 1.5 {
                [255; 4]
            } else if border <= 3. {
                [0, 0, 0, 255]
            } else {
                continue;
            };
            let offset = (y as usize * WIDTH + x as usize) * 4;
            pixels[offset..offset + 4].copy_from_slice(&colour);
        }
    }
}

fn frame(rate: FrameRate) -> Result<VideoFrame, String> {
    VideoFrame::builder()
        .resolution(WIDTH as u32, HEIGHT as u32)
        .pixel_format(PixelFormat::Bgra)
        .frame_rate(rate)
        .build()
        .map_err(|e| e.to_string())
}

pub(super) fn ndi(feed: Arc<Feed>, style: Style) -> Result<(), String> {
    let runtime = Ndi::new();
    #[cfg(target_os = "macos")]
    let runtime = runtime.or_else(|_| {
        Ndi::with_options(
            &grafton_ndi::RuntimeOptions::new().library_path("/usr/local/lib/libndi.dylib"),
        )
    });
    let ndi = runtime
        .map_err(|_| "NDI unavailable. Install the NDI 6 runtime and restart Clikka Desktop.")?;
    let sender = Sender::new(
        &ndi,
        &SenderOptions::new("Clikka Pointer").clock_video(true),
    )
    .map_err(|e| format!("Could not start NDI: {e}"))?;
    let mut frame = frame(FrameRate::new(30, 1).unwrap())?;
    std::thread::spawn(move || {
        let mut previous = None;
        while feed.running() {
            let point = feed.point();
            if previous != Some(point) {
                render(frame.data_mut(), style, point, false);
                previous = Some(point);
            }
            if let Err(e) = sender.send_video(&frame) {
                feed.errors
                    .lock()
                    .unwrap()
                    .push(format!("NDI stopped: {e}"));
                break;
            }
        }
        frame.data_mut().fill(0);
        let _ = sender.send_video(&frame);
    });
    Ok(())
}

#[derive(Deserialize)]
pub(super) struct DeckLink {
    name: String,
    rate: String,
}

fn ffmpeg() -> Result<Command, String> {
    let path = std::env::var_os("PATH").unwrap_or_default();
    let mut dirs: Vec<_> = std::env::split_paths(&path)
        .filter(|dir| dir.is_absolute())
        .collect();
    #[cfg(target_os = "macos")]
    dirs.extend(["/opt/homebrew/bin".into(), "/usr/local/bin".into()]);
    let name = if cfg!(windows) {
        "ffmpeg.exe"
    } else {
        "ffmpeg"
    };
    let program = dirs
        .iter()
        .map(|dir| dir.join(name))
        .find(|path| path.is_file())
        .ok_or("Install FFmpeg with DeckLink output support and restart Clikka Desktop.")?;
    Ok(Command::new(program))
}

#[tauri::command]
pub async fn pointer_decklinks() -> Result<Vec<String>, String> {
    let output = ffmpeg()?
        .args(["-hide_banner", "-sinks", "decklink"])
        .output()
        .map_err(|_| "Install FFmpeg with DeckLink output support and restart Clikka Desktop.")?;
    parse_cards(&String::from_utf8_lossy(&output.stdout))
}

fn parse_cards(text: &str) -> Result<Vec<String>, String> {
    if !text.contains("sinks for decklink") {
        return Err(
            "This FFmpeg build has no DeckLink output. Use a build with DeckLink enabled.".into(),
        );
    }
    let cards: Vec<_> = text
        .lines()
        .filter_map(|line| {
            let (name, _) = line.trim_start_matches([' ', '*']).split_once(" [")?;
            (!name.is_empty() && !name.starts_with('-')).then(|| name.to_string())
        })
        .collect();
    if cards.is_empty() {
        return Err("No DeckLink outputs found. Check the card and Desktop Video drivers.".into());
    }
    Ok(cards)
}

pub(super) fn decklink(feed: Arc<Feed>, style: Style, card: DeckLink) -> Result<(), String> {
    if style.shape == Shape::Spotlight {
        return Err("DeckLink blue key supports dot and ring only.".into());
    }
    if !matches!(
        card.rate.as_str(),
        "25" | "30000/1001" | "30" | "50" | "60000/1001" | "60"
    ) || card.name.is_empty()
        || card.name.starts_with('-')
        || card.name.len() > 256
    {
        return Err("Invalid DeckLink output.".into());
    }
    let mut child = ffmpeg()?
        .args([
            "-hide_banner",
            "-loglevel",
            "error",
            "-f",
            "rawvideo",
            "-pix_fmt",
            "bgra",
            "-video_size",
            "1920x1080",
            "-framerate",
            &card.rate,
            "-i",
            "pipe:0",
            "-an",
            "-pix_fmt",
            "uyvy422",
            "-f",
            "decklink",
            "-preroll",
            "0.1",
            &card.name,
        ])
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .spawn()
        .map_err(|e| format!("Could not start DeckLink output: {e}"))?;
    std::thread::spawn(move || {
        let mut input = child.stdin.take().unwrap();
        let mut pixels = vec![0; WIDTH * HEIGHT * 4];
        let mut previous = None;
        while feed.running() {
            let point = feed.point();
            if previous != Some(point) {
                render(&mut pixels, style, point, true);
                previous = Some(point);
            }
            if input.write_all(&pixels).is_err() {
                feed.errors.lock().unwrap().push(
                    "DeckLink stopped. Check the card, 1080p frame rate and FFmpeg support.".into(),
                );
                break;
            }
        }
        render(&mut pixels, style, None, true);
        let _ = input.write_all(&pixels);
        drop(input);
        let _ = child.wait();
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn decklink_enumeration_distinguishes_missing_build_and_hardware() {
        let header = "Auto-detected sinks for decklink:\n";
        assert!(parse_cards("").unwrap_err().contains("FFmpeg"));
        assert!(parse_cards(header).unwrap_err().contains("drivers"));
        assert_eq!(
            parse_cards(&format!(
                "{header} * DeckLink Duo (1) [DeckLink Duo (1)] (video)\n"
            ))
            .unwrap(),
            ["DeckLink Duo (1)"]
        );
    }

    #[test]
    #[ignore = "needs an installed NDI runtime"]
    fn ndi_alpha_loopback() {
        use grafton_ndi::{Receiver, ReceiverOptions};
        use std::time::Duration;
        let ndi = Ndi::new().unwrap();
        let sender = Sender::new(
            &ndi,
            &SenderOptions::new("Clikka loopback").groups(["ClikkaTest"]),
        )
        .unwrap();
        let receiver =
            Receiver::new(&ndi, &ReceiverOptions::new(sender.source().unwrap())).unwrap();
        let mut frame = frame(FrameRate::new(30, 1).unwrap()).unwrap();
        let style = Style {
            shape: Shape::Spotlight,
            rgb: [0; 3],
            radius: 15.,
            dim: 80,
        };
        render(
            frame.data_mut(),
            style,
            Some(Point { x: 0.5, y: 0.5 }),
            false,
        );
        let thread = std::thread::spawn(move || {
            for _ in 0..60 {
                sender.send_video(&frame).unwrap();
            }
        });
        let received = receiver
            .capture_video_ref(Duration::from_secs(4))
            .unwrap()
            .expect("loopback frame");
        let plane = received.plane(0).unwrap();
        assert!(plane.row(HEIGHT / 2).unwrap()[WIDTH / 2 * 4 + 3] < 5);
        assert!((200..=208).contains(&plane.row(0).unwrap()[3]));
        thread.join().unwrap();
    }

    #[test]
    fn fill_and_alpha_follow_shape_and_release() {
        let mut pixels = vec![0; WIDTH * HEIGHT * 4];
        let mut style = Style {
            shape: Shape::Dot,
            rgb: [255, 0, 0],
            radius: 10.,
            dim: 80,
        };
        let point = Some(Point { x: 0.5, y: 0.5 });
        let center = (HEIGHT / 2 * WIDTH + WIDTH / 2) * 4;
        render(&mut pixels, style, point, false);
        assert_eq!(pixels[center..center + 4], [0, 0, 255, 255]);
        style.shape = Shape::Ring;
        render(&mut pixels, style, point, false);
        assert_eq!(pixels[center + 3], 0);
        assert_eq!(pixels[center + 108 * 4 + 3], 255);
        render(&mut pixels, style, None, true);
        assert_eq!(pixels[center..center + 4], BLUE);
        style.shape = Shape::Spotlight;
        render(&mut pixels, style, point, false);
        assert_eq!(pixels[center + 3], 0);
        assert_eq!(pixels[3], 204);
        render(&mut pixels, style, None, false);
        assert!(pixels.iter().all(|&p| p == 0));
    }
}
