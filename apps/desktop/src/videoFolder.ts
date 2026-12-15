/**
 * Saving every frame of a video in its project's folder, so the number of
 * frames is not limited by what fits in one message. Plain functions only;
 * the part that touches the DOM is in videoFolderAttachment.ts.
 */
import { FRAMES_PER_SHEET, clock, type VideoMedia } from "./videoAttach";

/** The most frames saved for one video, whatever the rate. */
export const MAX_FOLDER_FRAMES = 1200;
export const MIN_FOLDER_FRAMES = 4;
/** Widest frame saved; wider videos are scaled down to it. */
export const FRAME_WIDTH = 1280;
/** Overview pictures attached to the message, so the agent sees the whole video without opening files. */
export const OVERVIEW_SHEETS = 2;

export function folderFrameCount(duration: number, framesPerSecond: number): number {
  if (!Number.isFinite(duration) || duration <= 0 || !(framesPerSecond > 0)) return 0;
  return Math.min(MAX_FOLDER_FRAMES, Math.max(MIN_FOLDER_FRAMES, Math.ceil(duration * framesPerSecond)));
}

/** frame-0001-00m00.5s.jpg: the number keeps names unique and sorted, the time says where it is. */
export function frameFileName(index: number, time: number): string {
  const minutes = Math.floor(time / 60);
  const seconds = time - minutes * 60;
  return `frame-${String(index + 1).padStart(4, "0")}-${String(minutes).padStart(2, "0")}m${seconds.toFixed(1).padStart(4, "0")}s.jpg`;
}

/** A folder name that is safe on every system and in a header: ASCII only, with the moment of the drop so videos never collide. */
export function folderName(name: string, now: Date): string {
  const stem = name.replace(/\.[^.]*$/, "");
  const slug = stem.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "video";
  const pad = (value: number) => String(value).padStart(2, "0");
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  return `${slug}-${stamp}`;
}

/** Which of `count` frames go on the overview: `wanted` of them, evenly spread. */
export function overviewIndices(count: number, wanted: number): number[] {
  const n = Math.max(0, Math.min(count, wanted));
  return Array.from({ length: n }, (_, k) => Math.min(count - 1, Math.floor(((k + 0.5) * count) / n)));
}

export type FolderPlan = {
  /** Overview pictures attached. */
  sheets: number;
  transcript: boolean;
  wav: boolean;
  soundLeftOut: "room" | "unavailable" | null;
};

/**
 * What goes in the message when the frames are saved in the project: the index
 * document always, plus a couple of overview pictures and, when nothing can
 * write the speech out, the sound itself for an agent that can hear.
 */
export function planFolder(room: number, media: VideoMedia): FolderPlan {
  if (room < 1) throw new Error("At most eight attachments per prompt.");
  const transcript = media.transcriber;
  let wav = !transcript && media.audio;
  let soundLeftOut: FolderPlan["soundLeftOut"] = transcript || wav ? null : "unavailable";
  if (wav && room < 2) {
    wav = false;
    soundLeftOut = "room";
  }
  const sheets = media.image ? Math.max(0, Math.min(OVERVIEW_SHEETS, room - 1 - (wav ? 1 : 0))) : 0;
  return { sheets, transcript, wav, soundLeftOut };
}

/** Whether the frames can be kept in the project at all. */
export function canUseFolder(storage: "project" | "message", workspaceId: string | undefined, media: Pick<VideoMedia, "image">): boolean {
  return storage === "project" && Boolean(workspaceId) && media.image;
}

/** The most frames one video yields: all of them in the folder, or what the pictures of a message hold. */
export function maxFrames(storage: "project" | "message", pictures: number): number {
  return storage === "project" ? MAX_FOLDER_FRAMES : pictures * FRAMES_PER_SHEET;
}

/** Seconds of video that fit at `framesPerSecond` before it has to be sampled more sparsely. */
export function coveredSeconds(storage: "project" | "message", pictures: number, framesPerSecond: number): number {
  return framesPerSecond > 0 ? maxFrames(storage, pictures) / framesPerSecond : 0;
}

/** Set when a video was too long for the rate asked for: the seconds between the frames actually taken. */
export function sampledEvery(duration: number, frames: number, framesPerSecond: number): number | null {
  if (!(framesPerSecond > 0) || frames <= 0 || !Number.isFinite(duration)) return null;
  const wanted = Math.ceil(duration * framesPerSecond);
  return frames < wanted ? duration / frames : null;
}

export function everyNote(duration: number, frames: number): number {
  return frames > 0 ? duration / frames : 0;
}

export { clock };
