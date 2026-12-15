/**
 * A dropped video, turned into what an agent can take in. The webview's own
 * media engine does the decoding, so no external program is needed:
 *  - frames, laid out as contact sheets (a grid of frames per picture, each
 *    stamped with its time), so a few attachments carry the whole video;
 *  - its soundtrack as 16 kHz mono sound, to be written out as text by the
 *    local speech model (or, failing that, attached as a WAV).
 * Only the second half of this file touches the DOM; the rest is plain
 * functions.
 */

export const VIDEO_EXTENSIONS = ["mp4", "m4v", "mov", "webm", "ogv"];
/** The largest video read. */
export const MAX_VIDEO_BYTES = 300 * 1024 * 1024;
/** Contact sheets per video, and frames on each: 6 pictures show up to 54 moments. */
export const MAX_SHEETS = 6;
export const FRAMES_PER_SHEET = 9;
const SHEET_COLUMNS = 3;
/** Width of one sheet; agents shrink pictures wider than about this, so tiles share it. */
const SHEET_WIDTH = 1536;
/** Frames taken per second of video unless the person chose otherwise, up to what the sheets hold. */
export const DEFAULT_FRAMES_PER_SECOND = 0.5;
const MIN_FRAMES = 4;
/** What is attached as a WAV: 5 minutes of 16 kHz mono is 9.6 MB, inside the 10 MiB per-file limit. */
export const MAX_AUDIO_SECONDS = 300;
/** Longer sound is not decoded at all: the decoded samples would take too much memory. Also the most the speech model is given. */
export const MAX_SPEECH_SECONDS = 900;
export const AUDIO_RATE = 16_000;
const STEP_TIMEOUT_MS = 20_000;

const MIME: Record<string, string> = {
  mp4: "video/mp4",
  m4v: "video/mp4",
  mov: "video/quicktime",
  webm: "video/webm",
  ogv: "video/ogg",
};

export function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot < 0 ? "" : name.slice(dot + 1).toLowerCase();
}

export function isVideoName(name: string): boolean {
  return VIDEO_EXTENSIONS.includes(extensionOf(name));
}

export function baseName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}

/** 75 -> "01:15", 3725 -> "1:02:05". */
export function clock(seconds: number): string {
  const whole = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const rest = whole % 60;
  const two = (value: number) => String(value).padStart(2, "0");
  return hours > 0 ? `${hours}:${two(minutes)}:${two(rest)}` : `${two(minutes)}:${two(rest)}`;
}

export type SoundLeftOut = "room" | "unavailable" | "none" | "long";

export type VideoMedia = {
  image: boolean;
  /** The agent advertises audio prompts. */
  audio: boolean;
  /** The local speech model is installed. */
  transcriber: boolean;
};

export type VideoPlan = {
  /** At most this many contact sheets; 0 when the agent takes no pictures. */
  sheets: number;
  /** The speech is written out as a text document, which every agent can read. */
  transcript: boolean;
  /** The sound is attached as it is: only when it cannot be written out and the agent can hear. */
  wav: boolean;
  /** Why the sound will not be used, known before reading the video. */
  soundLeftOut: Extract<SoundLeftOut, "room" | "unavailable"> | null;
};

/**
 * What to take from a video given what the agent accepts, whether the speech
 * model is installed and how many attachment places are left. A picture of
 * the video matters more than its sound, so with one place left only a sheet
 * is taken.
 */
export function planVideo(room: number, media: VideoMedia, maxSheets: number = MAX_SHEETS): VideoPlan {
  if (!media.image && !media.audio && !media.transcriber) {
    throw new Error("This agent accepts neither pictures nor audio, and the voice model is not installed, so a video cannot be attached.");
  }
  if (room < 1) throw new Error("At most eight attachments per prompt.");
  // Text works with every agent: the speech is written out whenever the model is there.
  let transcript = media.transcriber;
  let wav = !transcript && media.audio;
  if (media.image && room < 2 && (transcript || wav)) {
    transcript = false;
    wav = false;
    return { sheets: 1, transcript, wav, soundLeftOut: "room" };
  }
  const used = transcript || wav ? 1 : 0;
  return {
    sheets: media.image ? Math.min(Math.max(1, Math.min(MAX_SHEETS, maxSheets)), room - used) : 0,
    transcript,
    wav,
    soundLeftOut: transcript || wav ? null : "unavailable",
  };
}

/** How many frames to take: `framesPerSecond` of them, between a handful and what the sheets hold. */
export function frameCountFor(duration: number, sheets: number, framesPerSecond: number = DEFAULT_FRAMES_PER_SECOND): number {
  if (!Number.isFinite(duration) || duration <= 0 || sheets <= 0) return 0;
  const cap = sheets * FRAMES_PER_SHEET;
  return Math.min(cap, Math.max(Math.min(MIN_FRAMES, cap), Math.ceil(duration * (framesPerSecond > 0 ? framesPerSecond : DEFAULT_FRAMES_PER_SECOND))));
}

/** The middle of `count` equal slices of the video, so neither the first black frame nor the last one is taken. */
export function frameTimes(duration: number, count: number): number[] {
  if (!Number.isFinite(duration) || duration <= 0 || count <= 0) return [];
  return Array.from({ length: count }, (_, index) => (duration * (index + 0.5)) / count);
}

/** How many frames go on each sheet: as few sheets as hold them all, filled as evenly as possible. */
export function sheetSizes(total: number): number[] {
  if (total <= 0) return [];
  const sheets = Math.ceil(total / FRAMES_PER_SHEET);
  const base = Math.floor(total / sheets);
  const extra = total % sheets;
  return Array.from({ length: sheets }, (_, index) => base + (index < extra ? 1 : 0));
}

/** Columns and rows for `count` frames on one sheet; a sparse sheet has fewer, larger frames. */
export function sheetLayout(count: number): { columns: number; rows: number } {
  const columns = Math.max(1, Math.min(count <= 4 ? 2 : SHEET_COLUMNS, count));
  return { columns, rows: Math.max(1, Math.ceil(count / columns)) };
}

/** Width of one frame so that a sheet of `columns` stays at the sheet width. */
export function tileWidthFor(columns: number): number {
  return Math.floor(SHEET_WIDTH / Math.max(1, columns));
}

/** Reports how far along reading a video is, from 0 to 1. */
export type Progress = (fraction: number) => void;

export function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  }
  return btoa(binary);
}

/** Signed 16-bit little-endian samples, the form the speech command and WAV files take. */
export function pcm16(samples: Float32Array): Uint8Array {
  const out = new Uint8Array(samples.length * 2);
  const view = new DataView(out.buffer);
  for (let index = 0; index < samples.length; index += 1) {
    const sample = Math.max(-1, Math.min(1, samples[index] ?? 0));
    view.setInt16(index * 2, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
  }
  return out;
}

/** 16-bit PCM mono WAV, which the attachment store recognises by its RIFF/WAVE header. */
export function encodeWav(samples: Float32Array, sampleRate: number): Uint8Array {
  const data = pcm16(samples);
  const out = new Uint8Array(44 + data.length);
  const view = new DataView(out.buffer);
  const text = (at: number, value: string) => {
    for (let index = 0; index < value.length; index += 1) view.setUint8(at + index, value.charCodeAt(index));
  };
  text(0, "RIFF");
  view.setUint32(4, 36 + data.length, true);
  text(8, "WAVE");
  text(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, "data");
  view.setUint32(40, data.length, true);
  out.set(data, 44);
  return out;
}

/** Channels averaged into one and the rate brought down to `rate` by averaging neighbours; at most `seconds` of it. */
export function toMono(channels: Float32Array[], sourceRate: number, rate: number, seconds: number): { samples: Float32Array; trimmed: boolean } {
  const first = channels[0];
  if (!first || sourceRate <= 0) return { samples: new Float32Array(0), trimmed: false };
  const step = Math.max(1, sourceRate / rate);
  const available = Math.min(first.length, Math.floor(sourceRate * seconds));
  const samples = new Float32Array(Math.floor(available / step));
  for (let out = 0; out < samples.length; out += 1) {
    const from = Math.floor(out * step);
    const to = Math.max(from + 1, Math.floor((out + 1) * step));
    let sum = 0;
    for (const channel of channels) for (let at = from; at < to; at += 1) sum += channel[at] ?? 0;
    samples[out] = sum / ((to - from) * channels.length);
  }
  return { samples, trimmed: first.length > available };
}

/** A length that is not known counts as too long: decoding is only safe once it is known to be short. */
export function soundDecodable(duration: number): boolean {
  return duration <= MAX_SPEECH_SECONDS;
}

export type SheetNote = { file: string; from: number; to: number };

/** The text document that goes with a video: what the sheets are, then what was said and when. */
export function buildTranscript(
  name: string,
  duration: number,
  sheets: SheetNote[],
  segments: { start: number; text: string }[],
  folder?: { path: string; frames: number; every: number },
): string {
  const lines = [`Video: ${name}${Number.isFinite(duration) && duration > 0 ? ` (length ${clock(duration)})` : ""}`];
  if (folder) {
    lines.push(
      `Frames: ${folder.frames} pictures saved in the project folder ${folder.path}, one about every ${Number(folder.every.toFixed(2))} s. ` +
        "Each file name carries its number and its time (frame-0001-00m00.5s.jpg is the first frame, at 0.5 s). Open the ones around a moment of interest to see it in detail.",
    );
  }
  if (sheets.length > 0) {
    lines.push(
      `Frame sheets: ${sheets.map((sheet) => `${sheet.file} (${clock(sheet.from)}-${clock(sheet.to)})`).join(", ")}. ` +
        "Each sheet is a grid of frames in reading order, left to right and top to bottom, and every frame shows its time in a corner.",
    );
  }
  lines.push("Transcript of the speech, written out on this computer by speech recognition; it may contain mistakes and the times are approximate:");
  const spoken = segments.filter((segment) => segment.text.trim());
  if (spoken.length === 0) lines.push("No speech was found.");
  else for (const segment of spoken) lines.push(`[${clock(segment.start)}] ${segment.text.trim()}`);
  return lines.join("\n");
}

export type Sheet = { bytes: Uint8Array; from: number; to: number };

export type VideoParts = {
  duration: number;
  sheets: Sheet[];
  frames: number;
  /** 16 kHz mono sound for the speech model. */
  speech: Float32Array | null;
  wav: Uint8Array | null;
  wavTrimmed: boolean;
  soundLeftOut: SoundLeftOut | null;
};

export function waitFor(target: EventTarget, event: string, what: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const finish = (error?: Error) => {
      clearTimeout(timer);
      target.removeEventListener(event, onDone);
      target.removeEventListener("error", onError);
      if (error) reject(error);
      else resolve();
    };
    const onDone = () => finish();
    const onError = () => finish(new Error("This video could not be read: its format or codec is not supported here."));
    const timer = setTimeout(() => finish(new Error(`Timed out ${what}.`)), STEP_TIMEOUT_MS);
    target.addEventListener(event, onDone);
    target.addEventListener("error", onError);
  });
}

export async function seek(video: HTMLVideoElement, time: number): Promise<void> {
  const arrived = waitFor(video, "seeked", "moving through the video");
  video.currentTime = time;
  await arrived;
}

export function jpeg(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) reject(new Error("A picture of the video could not be encoded."));
      else void blob.arrayBuffer().then((buffer) => resolve(new Uint8Array(buffer)), reject);
    }, "image/jpeg", 0.82);
  });
}

/** The time in the corner of a frame, on a dark strip so it reads on any picture. */
export function stamp(context: CanvasRenderingContext2D, text: string, x: number, y: number, tileHeight: number): void {
  const size = Math.max(11, Math.round(tileHeight * 0.075));
  const pad = Math.round(size * 0.35);
  context.font = `600 ${size}px system-ui, sans-serif`;
  context.textBaseline = "top";
  const width = Math.ceil(context.measureText(text).width) + pad * 2;
  context.fillStyle = "rgba(0, 0, 0, 0.65)";
  context.fillRect(x, y + tileHeight - size - pad * 2, width, size + pad * 2);
  context.fillStyle = "#ffffff";
  context.fillText(text, x + pad, y + tileHeight - size - pad);
}

async function grabSheets(buffer: ArrayBuffer, name: string, maxSheets: number, framesPerSecond: number, progress: Progress): Promise<{ sheets: Sheet[]; frames: number; duration: number }> {
  const url = URL.createObjectURL(new Blob([buffer], { type: MIME[extensionOf(name)] ?? "video/mp4" }));
  const video = document.createElement("video");
  try {
    video.muted = true;
    video.preload = "auto";
    video.src = url;
    await waitFor(video, "loadedmetadata", "reading the video");
    // Only the length is wanted when the agent takes no pictures.
    if (maxSheets === 0) return { sheets: [], frames: 0, duration: video.duration };
    const total = frameCountFor(video.duration, maxSheets, framesPerSecond);
    if (total === 0) throw new Error("This video's length is unknown, so frames cannot be taken from it.");
    if (!video.videoWidth || !video.videoHeight) throw new Error("This video has no picture that could be read.");
    const times = frameTimes(video.duration, total);
    const sheets: Sheet[] = [];
    let next = 0;
    for (const size of sheetSizes(total)) {
      const { columns, rows } = sheetLayout(size);
      const tileWidth = Math.min(tileWidthFor(columns), video.videoWidth);
      const tileHeight = Math.max(1, Math.round((tileWidth * video.videoHeight) / video.videoWidth));
      const canvas = document.createElement("canvas");
      canvas.width = columns * tileWidth;
      canvas.height = rows * tileHeight;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("Frames cannot be drawn here.");
      context.fillStyle = "#000000";
      context.fillRect(0, 0, canvas.width, canvas.height);
      const group = times.slice(next, next + size);
      for (const [index, time] of group.entries()) {
        await seek(video, time);
        const x = (index % columns) * tileWidth;
        const y = Math.floor(index / columns) * tileHeight;
        context.drawImage(video, x, y, tileWidth, tileHeight);
        stamp(context, clock(time), x, y, tileHeight);
        progress((next + index + 1) / total);
      }
      next += size;
      sheets.push({ bytes: await jpeg(canvas), from: group[0] ?? 0, to: group[group.length - 1] ?? 0 });
    }
    return { sheets, frames: total, duration: video.duration };
  } finally {
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
  }
}

type OfflineContext = { decodeAudioData(data: ArrayBuffer): Promise<AudioBuffer> };

export async function soundtrack(buffer: ArrayBuffer, duration: number): Promise<Float32Array | "none" | "long"> {
  if (!soundDecodable(duration)) return "long";
  const Offline = window.OfflineAudioContext ?? (window as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext }).webkitOfflineAudioContext;
  if (!Offline) return "none";
  try {
    // Decoding detaches the buffer it is given, and the caller still needs it.
    const decoded = await (new Offline(1, 1, AUDIO_RATE) as unknown as OfflineContext).decodeAudioData(buffer.slice(0));
    const channels = Array.from({ length: decoded.numberOfChannels }, (_, index) => decoded.getChannelData(index));
    const { samples } = toMono(channels, decoded.sampleRate, AUDIO_RATE, MAX_SPEECH_SECONDS);
    return samples.length === 0 ? "none" : samples;
  } catch {
    // No audio track, or one this engine cannot decode: the pictures still go.
    return "none";
  }
}

/** Reads the video once for its sheets and its sound, as `plan` asked. */
export async function extractVideo(buffer: ArrayBuffer, name: string, plan: VideoPlan, progress: Progress = () => {}, framesPerSecond: number = DEFAULT_FRAMES_PER_SECOND): Promise<VideoParts> {
  // The length is measured even when no picture is wanted; a video the engine cannot open has an unknown length.
  const taken = await grabSheets(buffer, name, plan.sheets, framesPerSecond, progress).catch((error: unknown) => {
    if (plan.sheets > 0) throw error;
    return { sheets: [] as Sheet[], frames: 0, duration: Number.NaN };
  });
  let speech: Float32Array | null = null;
  let wav: Uint8Array | null = null;
  let wavTrimmed = false;
  let soundLeftOut: SoundLeftOut | null = plan.soundLeftOut;
  if (plan.transcript || plan.wav) {
    const heard = await soundtrack(buffer, taken.duration);
    if (typeof heard === "string") soundLeftOut = heard;
    else if (plan.transcript) speech = heard;
    else {
      const kept = heard.subarray(0, AUDIO_RATE * MAX_AUDIO_SECONDS);
      wav = encodeWav(kept, AUDIO_RATE);
      wavTrimmed = kept.length < heard.length;
    }
  }
  progress(1);
  if (taken.sheets.length === 0 && !speech && !wav) throw new Error("Nothing could be read from this video: it has no readable picture or sound.");
  return { duration: taken.duration, sheets: taken.sheets, frames: taken.frames, speech, wav, wavTrimmed, soundLeftOut };
}

/** Loads a video the engine can play, runs `use` on it, and lets go of it. */
export async function withVideo<T>(buffer: ArrayBuffer, name: string, use: (video: HTMLVideoElement) => Promise<T>): Promise<T> {
  const url = URL.createObjectURL(new Blob([buffer], { type: MIME[extensionOf(name)] ?? "video/mp4" }));
  const video = document.createElement("video");
  try {
    video.muted = true;
    video.preload = "auto";
    video.src = url;
    await waitFor(video, "loadedmetadata", "reading the video");
    return await use(video);
  } finally {
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
  }
}
