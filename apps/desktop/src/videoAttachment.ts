import type { AttachmentSnapshot } from "@thingmaker/contracts";
import { t } from "./i18n";
import { api } from "./ipc";
import { IS_REMOTE } from "./remote/mode";
import { loadVideoSettings } from "./videoSettings";
import { canUseFolder, sampledEvery } from "./videoFolder";
import { attachVideoToFolder } from "./videoFolderAttachment";
import { MAX_AUDIO_SECONDS, buildTranscript, extractVideo, pcm16, planVideo, toBase64, type Progress, type SheetNote, type SoundLeftOut } from "./videoAttach";

/** What the composer knows when a video is dropped. */
export type VideoContext = {
  /** Attachment places left in this prompt. */
  room: number;
  /** The agent advertises picture prompts. */
  image: boolean;
  /** The agent advertises audio prompts. */
  audio: boolean;
  /** The project the conversation belongs to; frames are saved in its folder when there is one. */
  workspaceId?: string;
};

export type AttachedVideo = { files: AttachmentSnapshot[]; note: string };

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
 * A dropped video as attachments: contact sheets of its frames, and what is
 * said in it written out as a text document by the local speech model (the
 * sound itself only when it cannot be written out and the agent can hear).
 * The note says in a sentence what was taken and what was left out.
 */
export async function attachVideo(buffer: ArrayBuffer, name: string, context: VideoContext, progress: Progress = () => {}): Promise<AttachedVideo> {
  const settings = loadVideoSettings();
  if (!IS_REMOTE && context.workspaceId && canUseFolder(settings.storage, context.workspaceId, context)) {
    return attachVideoToFolder(buffer, name, context, { workspaceId: context.workspaceId, framesPerSecond: settings.framesPerSecond }, progress);
  }
  const transcriber = !IS_REMOTE && (await api.voiceStatus().catch(() => false));
  const plan = planVideo(context.room, { image: context.image, audio: context.audio, transcriber }, settings.pictures);
  // Frames and sound take the first part of the wait; writing the speech out is the long one when there is any.
  const reading = plan.transcript ? 0.4 : 0.9;
  progress(0);
  const parts = await extractVideo(buffer, name, plan, (fraction) => progress(fraction * reading), settings.framesPerSecond);
  const stem = name.replace(/\.[^.]*$/, "") || "video";
  const notes: string[] = [];
  const uploads: Promise<AttachmentSnapshot>[] = [];

  const sheetNotes: SheetNote[] = parts.sheets.map((sheet, index) => ({ file: `${stem}-frames-${index + 1}.jpg`, from: sheet.from, to: sheet.to }));
  parts.sheets.forEach((sheet, index) => uploads.push(api.attachmentAddBytes(sheetNotes[index]?.file ?? `${stem}-frames.jpg`, toBase64(sheet.bytes))));
  if (parts.sheets.length > 0) notes.push(t("{frames} frames in {sheets} pictures.", { frames: parts.frames, sheets: parts.sheets.length }));
  const sparse = sampledEvery(parts.duration, parts.frames, settings.framesPerSecond);
  if (sparse !== null) notes.push(t("The video is long, so one frame was taken every {seconds} s.", { seconds: Number(sparse.toFixed(1)) }));

  if (parts.speech) {
    try {
      const segments = await api.mediaTranscribe(pcm16(parts.speech), (done, total) => progress(reading + (total > 0 ? (done / total) * (0.95 - reading) : 0)));
      if (segments.some((segment) => segment.text.trim())) {
        const text = buildTranscript(name, parts.duration, sheetNotes, segments);
        uploads.push(api.attachmentAddBytes(`${stem}-transcript.txt`, toBase64(new TextEncoder().encode(text))));
        notes.push(t("The speech was written out as text."));
      } else {
        notes.push(t("No speech was found."));
      }
    } catch (error) {
      notes.push(t("The speech could not be written out: {reason}", { reason: error instanceof Error ? error.message : String(error) }));
    }
  } else if (parts.wav) {
    uploads.push(api.attachmentAddBytes(`${stem}-audio.wav`, toBase64(parts.wav)));
    notes.push(parts.wavTrimmed ? t("Only the first {minutes} minutes of the audio were attached.", { minutes: MAX_AUDIO_SECONDS / 60 }) : t("Its audio was attached too."));
  } else if (parts.soundLeftOut) {
    notes.push(soundNote(parts.soundLeftOut));
  }

  const files = await Promise.all(uploads);
  progress(1);
  return { files, note: `${name}: ${notes.join(" ")}` };
}
