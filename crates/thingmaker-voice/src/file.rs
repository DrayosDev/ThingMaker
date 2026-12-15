//! Bounded file inference, independent of microphone capture and its control state.
use super::{Service, recognizer, transcribe};
use serde::Serialize;

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Segment {
    pub start: f32,
    pub text: String,
}

pub const MAX_FILE_SECONDS: u32 = 900;
const WINDOW_SECONDS: u32 = 30;
const SEARCH_SECONDS: f32 = 3.0;

/// End indices partition the audio without dropping or duplicating samples.
pub(crate) fn split_points(samples: &[f32], rate: u32) -> Vec<usize> {
    // Keep progress well-defined even for an invalid zero rate; inference rejects it.
    let rate = rate.max(1) as usize;
    let window = rate.saturating_mul(WINDOW_SECONDS as usize);
    let search = (rate as f32 * SEARCH_SECONDS) as usize;
    let rms_window = (rate / 20).max(1);
    let mut ends = Vec::new();
    let mut start = 0;
    while start < samples.len() {
        let end = start.saturating_add(window).min(samples.len());
        let mut cut = end;
        if end < samples.len() {
            let search_start = end.saturating_sub(search).max(start + 1);
            let mut quietest = f64::INFINITY;
            // Equal-energy windows prefer the latest cut. Mean square has the
            // same ordering as RMS, without needing a square root per candidate.
            for block_end in (search_start + rms_window..=end).rev().step_by(rms_window) {
                let block_start = block_end - rms_window;
                let energy = samples[block_start..block_end]
                    .iter()
                    .map(|&x| f64::from(x).powi(2))
                    .sum::<f64>()
                    / rms_window as f64;
                if energy < quietest {
                    quietest = energy;
                    cut = block_end;
                }
            }
        }
        ends.push(cut);
        start = cut;
    }
    ends
}

impl Service {
    pub fn transcribe_audio(&self, rate: u32, samples: &[f32]) -> Result<Vec<Segment>, String> {
        self.transcribe_audio_with(rate, samples, |_, _| {})
    }

    /// Like `transcribe_audio`, reporting `(chunks done, chunks in all)` first
    /// with zero done and then after every chunk.
    pub fn transcribe_audio_with(
        &self,
        rate: u32,
        samples: &[f32],
        progress: impl Fn(usize, usize),
    ) -> Result<Vec<Segment>, String> {
        if !self.ready() {
            return Err("Install the voice model first.".into());
        }
        if rate == 0 || rate > i32::MAX as u32 {
            return Err("Invalid audio sample rate.".into());
        }
        if samples.len() as u64 > u64::from(MAX_FILE_SECONDS) * u64::from(rate) {
            return Err("audio exceeds 15 minutes".into());
        }
        let ends = split_points(samples, rate);
        let total = ends.len();
        progress(0, total);
        let rec = recognizer(&self.folder)?;
        let mut segments = Vec::new();
        let mut start = 0;
        for (done, end) in ends.into_iter().enumerate() {
            let text = transcribe(&rec, rate, &samples[start..end])?;
            let text = text.trim();
            if !text.is_empty() {
                segments.push(Segment {
                    start: start as f32 / rate as f32,
                    text: text.to_owned(),
                });
            }
            start = end;
            progress(done + 1, total);
        }
        Ok(segments)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn short_audio_is_one_chunk() {
        assert_eq!(split_points(&vec![0.5; 16_000], 16_000), vec![16_000]);
    }

    #[test]
    fn long_audio_is_fully_partitioned_into_bounded_chunks() {
        let rate = 16_000;
        let samples = vec![0.5; 95 * rate as usize];
        let ends = split_points(&samples, rate);
        assert_eq!(ends.len(), 4);
        let mut previous = 0;
        for &end in &ends {
            assert!(end > previous);
            assert!(end - previous <= 30 * rate as usize);
            previous = end;
        }
        assert_eq!(previous, samples.len());
    }

    #[test]
    fn quiet_gap_wins_over_loud_window_end() {
        let rate = 16_000;
        let mut samples = vec![0.8; 35 * rate];
        samples[28 * rate..29 * rate].fill(0.0);
        let ends = split_points(&samples, rate as u32);
        assert!((28 * rate..=29 * rate).contains(&ends[0]));
        assert_eq!(ends.last(), Some(&samples.len()));
    }

    #[test]
    fn empty_audio_has_no_chunks() {
        assert!(split_points(&[], 16_000).is_empty());
    }

    #[test]
    fn other_sample_rates_respect_their_window() {
        for rate in [1, 8_000, 44_100, 48_000] {
            let samples = vec![0.5; 31 * rate];
            assert_eq!(
                split_points(&samples, rate as u32),
                vec![30 * rate, 31 * rate]
            );
        }
    }

    #[test]
    fn missing_model_has_actionable_error_without_capture_lock() {
        let dir = tempfile::tempdir().unwrap();
        let service = Service::new(dir.path());
        let _capture = service.active.lock().unwrap();
        assert_eq!(
            service.transcribe_audio(16_000, &[]),
            Err("Install the voice model first.".into())
        );
    }
}
