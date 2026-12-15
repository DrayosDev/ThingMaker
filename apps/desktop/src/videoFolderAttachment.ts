import type { AttachmentSnapshot } from "@thingmaker/contracts";
import { t } from "./i18n";
import { api } from "./ipc";
import { IS_REMOTE } from "./remote/mode";
import {
  AUDIO_RATE,
  FRAMES_PER_SHEET,
  MAX_AUDIO_SECONDS,
  buildTranscript,
  clock,
  encodeWav,
  frameTimes,
  jpeg,
  pcm16,
  seek,
  sheetLayout,
  sheetSizes,
  soundtrack,
  stamp,
  tileWidthFor,
  toBase64,
  withVideo,
  type Progress,
  type Sheet,
  type SheetNote,
  type SoundLeftOut,
} from "./videoAttach";
import { FRAME_WIDTH, everyNote, folderFrameCount, folderName, frameFileName, overviewIndices, planFolder, sampledEvery } from "./videoFolder";
import type { AttachedVideo, VideoContext } from "./videoAttachment";

type Saved = { duration: number; frames: number; sheets: Sheet[] };

/**
 * Every frame of the video, in order, handed to `save` as it is taken (so they
 * are never all in memory), and an overview of a few of them as sheets.
 */
async function grabFrames(
  buffer: ArrayBuffer,
  name: string,
  framesPerSecond: number,
  overviewSheets: number,
  save: (file: string, bytes: Uint8Array) => Promise<void>,
  progress: Progress,
): Promise<Saved> {
  return withVideo(buffer, name, async (video) => {
    const total = folderFrameCount(video.duration, framesPerSecond);
    if (total === 0) throw new Error("This video's length is unknown, so frames cannot be taken from it.");
    if (!video.videoWidth || !video.videoHeight) throw new Error("This video has no picture that could be read.");
    const width = Math.min(FRAME_WIDTH, video.videoWidth);
    const height = Math.max(1, Math.round((width * video.videoHeight) / video.videoWidth));
    const frame = document.createElement("canvas");
    frame.width = width;
    frame.height = height;
    const context = frame.getContext("2d");
    if (!context) throw new Error("Frames cannot be drawn here.");

    const times = frameTimes(video.duration, total);
    // Where each overview frame lands: which sheet, which place on it.
    const wanted = overviewIndices(total, overviewSheets * FRAMES_PER_SHEET);
    const sizes = sheetSizes(wanted.length);
    const places = new Map<number, { sheet: number; slot: number }>();
    let cursor = 0;
    sizes.forEach((size, sheet) => {
      for (let slot = 0; slot < size; slot += 1) places.set(wanted[cursor + slot] ?? -1, { sheet, slot });
      cursor += size;
    });
    const canvases = sizes.map((size) => {
      const { columns, rows } = sheetLayout(size);
      const tileWidth = Math.min(tileWidthFor(columns), width);
      const tileHeight = Math.max(1, Math.round((tileWidth * height) / width));
      const canvas = document.createElement("canvas");
      canvas.width = columns * tileWidth;
      canvas.height = rows * tileHeight;
      const sheetContext = canvas.getContext("2d");
      if (!sheetContext) throw new Error("Frames cannot be drawn here.");
      sheetContext.fillStyle = "#000000";
      sheetContext.fillRect(0, 0, canvas.width, canvas.height);
      return { canvas, context: sheetContext, columns, tileWidth, tileHeight };
    });
    const spans = sizes.map(() => ({ from: Number.NaN, to: 0 }));

    let writing: Promise<void> = Promise.resolve();
    for (const [index, time] of times.entries()) {
      await seek(video, time);
      context.drawImage(video, 0, 0, width, height);
      const place = places.get(index);
      const target = place ? canvases[place.sheet] : undefined;
      if (place && target) {
        const x = (place.slot % target.columns) * target.tileWidth;
        const y = Math.floor(place.slot / target.columns) * target.tileHeight;
        target.context.drawImage(frame, x, y, target.tileWidth, target.tileHeight);
        stamp(target.context, clock(time), x, y, target.tileHeight);
        const span = spans[place.sheet];
        if (span) {
          if (Number.isNaN(span.from)) span.from = time;
          span.to = time;
        }
      }
      // The picture of the frame carries no time of its own: the name does, and the overview stamps it.
      const bytes = await jpeg(frame);
      await writing;
      writing = save(frameFileName(index, time), bytes);
      progress((index + 1) / total);
    }
    await writing;
    const sheets: Sheet[] = [];
    for (const [index, target] of canvases.entries()) {
      sheets.push({ bytes: await jpeg(target.canvas), from: spans[index]?.from ?? 0, to: spans[index]?.to ?? 0 });
    }
    return { duration: video.duration, frames: total, sheets };
  });
}

function soundNote(left: SoundLeftOut): string {
  switch (left) {
    case "unavailable":
      return t("To get what is said as text, install the voice model in Settings.");
    case "room":
      return t("No room for one more attachment, so the sound was left out.");
    case "none":
      return t("No readable audio track.");
    case "long":
      return t("The video is too long to read its sound.");
  }
}

/**
 * A video whose frames are all saved in the project's `.thingmaker/video`
 * folder: the message carries an index (what was said, and where the frames
 * are), a couple of overview pictures, and the sound only if it cannot be
 * written out. The agent opens the frames it needs.
 */
export async function attachVideoToFolder(
  buffer: ArrayBuffer,
  name: string,
  context: VideoContext,
  options: { workspaceId: string; framesPerSecond: number },
  progress: Progress,
): Promise<AttachedVideo> {
  const transcriber = !IS_REMOTE && (await api.voiceStatus().catch(() => false));
  const plan = planFolder(context.room, { image: context.image, audio: context.audio, transcriber });
  const folder = folderName(name, new Date());
  const path = `.thingmaker/video/${folder}`;
  const stem = name.replace(/\.[^.]*$/, "") || "video";
  const reading = plan.transcript ? 0.5 : 0.9;
  progress(0);
  const taken = await grabFrames(
    buffer,
    name,
    options.framesPerSecond,
    plan.sheets,
    (file, bytes) => api.videoFramesSave(options.workspaceId, folder, file, bytes),
    (fraction) => progress(fraction * reading * 0.9),
  );
  const notes = [t("{frames} frames saved in the project folder {folder}.", { frames: taken.frames, folder: path })];
  const sparse = sampledEvery(taken.duration, taken.frames, options.framesPerSecond);
  if (sparse !== null) notes.push(t("The video is long, so one frame was taken every {seconds} s.", { seconds: Number(sparse.toFixed(1)) }));
  const uploads: Promise<AttachmentSnapshot>[] = [];
  const sheetNotes: SheetNote[] = taken.sheets.map((sheet, index) => ({ file: `${stem}-overview-${index + 1}.jpg`, from: sheet.from, to: sheet.to }));
  taken.sheets.forEach((sheet, index) => uploads.push(api.attachmentAddBytes(sheetNotes[index]?.file ?? `${stem}-overview.jpg`, toBase64(sheet.bytes))));
  if (taken.sheets.length > 0) notes.push(t("{sheets} overview pictures attached.", { sheets: taken.sheets.length }));

  let segments: { start: number; text: string }[] = [];
  const heard = plan.transcript || plan.wav ? await soundtrack(buffer, taken.duration) : null;
  progress(reading);
  if (typeof heard === "string") {
    notes.push(soundNote(heard));
  } else if (heard && plan.transcript) {
    try {
      segments = await api.mediaTranscribe(pcm16(heard), (done, total) => progress(reading + (total > 0 ? (done / total) * (0.95 - reading) : 0)));
      notes.push(segments.some((segment) => segment.text.trim()) ? t("The speech was written out as text.") : t("No speech was found."));
    } catch (error) {
      notes.push(t("The speech could not be written out: {reason}", { reason: error instanceof Error ? error.message : String(error) }));
    }
  } else if (heard && plan.wav) {
    const kept = heard.subarray(0, AUDIO_RATE * MAX_AUDIO_SECONDS);
    uploads.push(api.attachmentAddBytes(`${stem}-audio.wav`, toBase64(encodeWav(kept, AUDIO_RATE))));
    notes.push(kept.length < heard.length ? t("Only the first {minutes} minutes of the audio were attached.", { minutes: MAX_AUDIO_SECONDS / 60 }) : t("Its audio was attached too."));
  } else if (plan.soundLeftOut) {
    notes.push(soundNote(plan.soundLeftOut));
  }

  const index = buildTranscript(name, taken.duration, sheetNotes, segments, { path, frames: taken.frames, every: everyNote(taken.duration, taken.frames) });
  const bytes = new TextEncoder().encode(index);
  // The index also lives with the frames, for whoever opens the folder later.
  await api.videoFramesSave(options.workspaceId, folder, "index.txt", bytes);
  uploads.push(api.attachmentAddBytes(`${stem}-index.txt`, toBase64(bytes)));
  const files = await Promise.all(uploads);
  progress(1);
  return { files, note: `${name}: ${notes.join(" ")}` };
}
