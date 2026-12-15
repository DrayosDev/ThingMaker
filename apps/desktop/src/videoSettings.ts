/**
 * How much of a dropped video is taken, kept on this computer (not in the
 * shared settings) so the video module stays self-contained.
 */
import { MAX_SHEETS } from "./videoAttach";

export type VideoSettings = {
  /** Frames taken for every second of video. */
  framesPerSecond: number;
  /** Contact sheets (pictures) per video. */
  pictures: number;
  /** Where the frames go: all of them in the project folder, or a few pictures inside the message. */
  storage: "project" | "message";
};

export const FRAMES_PER_SECOND_CHOICES = [0.1, 0.25, 0.5, 1, 2, 4];
export const PICTURES_CHOICES = [2, 4, MAX_SHEETS];
const KEY = "thingmaker.video.settings";

export const DEFAULT_VIDEO_SETTINGS: VideoSettings = { framesPerSecond: 2, pictures: MAX_SHEETS, storage: "project" };

/** Whatever was stored, brought back to values the module can use. */
export function normalizeVideoSettings(value: unknown): VideoSettings {
  const raw = (typeof value === "object" && value !== null ? value : {}) as Record<string, unknown>;
  const fps = Number(raw.framesPerSecond);
  const pictures = Math.round(Number(raw.pictures));
  return {
    framesPerSecond: Number.isFinite(fps) && fps > 0 ? Math.min(4, Math.max(0.05, fps)) : DEFAULT_VIDEO_SETTINGS.framesPerSecond,
    pictures: Number.isFinite(pictures) && pictures >= 1 ? Math.min(MAX_SHEETS, pictures) : DEFAULT_VIDEO_SETTINGS.pictures,
    storage: raw.storage === "message" ? "message" : "project",
  };
}

export function loadVideoSettings(): VideoSettings {
  try {
    return normalizeVideoSettings(JSON.parse(localStorage.getItem(KEY) ?? "null"));
  } catch {
    return DEFAULT_VIDEO_SETTINGS;
  }
}

export function saveVideoSettings(settings: VideoSettings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(normalizeVideoSettings(settings)));
  } catch {
    // Storage unavailable: the defaults apply.
  }
}
