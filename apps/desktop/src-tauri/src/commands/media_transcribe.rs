//! Local file transcription; raw PCM never enters provider or supervisor dispatch.
use super::CommandResult;
use serde::Serialize;
use std::sync::Arc;
use tauri::{
    AppHandle, Emitter, State,
    ipc::{InvokeBody, Request},
};
use thingmaker_supervisor::DesktopError;
use thingmaker_voice::{MAX_FILE_SECONDS, Segment, Service};

/// Chunks of speech written out so far, for the loading indicator.
const PROGRESS_EVENT: &str = "media-transcribe-progress";

#[derive(Clone, Serialize)]
struct Progress {
    done: usize,
    total: usize,
}

#[tauri::command]
pub async fn media_transcribe(
    app: AppHandle,
    request: Request<'_>,
    service: State<'_, Arc<Service>>,
) -> CommandResult<Vec<Segment>> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err(DesktopError::io("expected raw audio bytes"));
    };
    let samples = decode_pcm(bytes)?;
    let service = service.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        service.transcribe_audio_with(16_000, &samples, |done, total| {
            let _ = app.emit(PROGRESS_EVENT, Progress { done, total });
        })
    })
    .await
    .map_err(|e| DesktopError::io(e.to_string()))?
    .map_err(|message| {
        if message == "Install the voice model first." {
            DesktopError::unsupported(message)
        } else {
            DesktopError::io(message)
        }
    })
}

fn decode_pcm(bytes: &[u8]) -> CommandResult<Vec<f32>> {
    if !bytes.len().is_multiple_of(2) || bytes.len() > MAX_FILE_SECONDS as usize * 16_000 * 2 {
        return Err(DesktopError::limit_exceeded("audio exceeds 15 minutes"));
    }
    Ok(bytes
        .as_chunks::<2>()
        .0
        .iter()
        .map(|&pair| f32::from(i16::from_le_bytes(pair)) / 32768.0)
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn signed_little_endian_pcm_is_normalized() {
        assert_eq!(
            decode_pcm(&[0, 128, 0, 0, 255, 127]).unwrap(),
            vec![-1.0, 0.0, 32767.0 / 32768.0]
        );
        assert!(decode_pcm(&[]).unwrap().is_empty());
    }

    #[test]
    fn malformed_or_oversized_pcm_is_rejected() {
        assert!(decode_pcm(&[0]).is_err());
        assert!(decode_pcm(&vec![0; MAX_FILE_SECONDS as usize * 16_000 * 2 + 2]).is_err());
    }
}
