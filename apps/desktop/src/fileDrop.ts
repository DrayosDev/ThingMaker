import { useEffect, useRef, useState, type ClipboardEvent, type DragEvent } from "react";
import type { AttachmentSnapshot } from "@thingmaker/contracts";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { api } from "./ipc";
import { IS_REMOTE } from "./remote/mode";
import { useStore } from "./store";
import { MAX_VIDEO_BYTES, baseName, isVideoName } from "./videoAttach";
import { attachVideo as attachVideoFile } from "./videoAttachment";

/** What the agent takes in and how many attachment places are left, for turning a dropped video into frames and sound. */
export type DropMedia = { image: boolean; audio: boolean; room: number; workspaceId?: string };

function hasFiles(transfer: DataTransfer): boolean {
  return Array.from(transfer.types ?? []).includes("Files") || transfer.files?.length > 0;
}

export function droppedPaths(transfer: DataTransfer): string[] {
  if (IS_REMOTE) return [];
  return (transfer.getData?.("text/uri-list") ?? "").split(/\r?\n/).flatMap((line) => {
    if (!line.startsWith("file:")) return [];
    try {
      const url = new URL(line);
      const path = decodeURIComponent(url.pathname);
      if (url.hostname && url.hostname !== "localhost") return [`//${url.hostname}${path}`];
      return [path.replace(/^\/([A-Za-z]:\/)/, "$1")];
    } catch {
      return [];
    }
  });
}

function base64(buffer: ArrayBuffer | Uint8Array): string {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  let binary = "";
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  }
  return btoa(binary);
}

/** Files stay in attachment storage while the composer keeps the person's words. */
export function useFileDrop(onAttachments: (files: AttachmentSnapshot[]) => void, enabled: boolean, media?: DropMedia) {
  const setError = useStore((state) => state.setError);
  const [dropping, setDropping] = useState(false);
  const [pending, setPending] = useState(0);
  const [note, setNote] = useState("");
  /** How far reading a video is, 0 to 1; null when no video is being read. */
  const [progress, setProgress] = useState<number | null>(null);
  // The drop listener below outlives renders; the places left and what the agent accepts are read when files arrive.
  const mediaRef = useRef(media);
  mediaRef.current = media;

  /** A video becomes contact sheets of frames and what is said in it as text (see videoAttachment.ts). */
  const attachVideo = async (buffer: ArrayBuffer, name: string, room: number, notes: string[]): Promise<AttachmentSnapshot[]> => {
    const accepted = mediaRef.current;
    const { files, note } = await attachVideoFile(buffer, name, { room, image: accepted?.image ?? true, audio: accepted?.audio ?? false, ...(accepted?.workspaceId ? { workspaceId: accepted.workspaceId } : {}) }, setProgress);
    notes.push(note);
    return files;
  };

  /** Everything dropped by path: documents and pictures as they are, videos read and split. */
  const attachPaths = async (paths: string[], notes: string[]): Promise<AttachmentSnapshot[]> => {
    const videos = paths.filter(isVideoName);
    const added = paths.length > videos.length ? await api.attachmentAddPaths(paths.filter((path) => !isVideoName(path))) : [];
    for (const path of videos) {
      const room = (mediaRef.current?.room ?? 8) - added.length;
      added.push(...(await attachVideo(await api.attachmentReadMedia(path), baseName(path), room, notes)));
    }
    return added;
  };

  const receive = async (operation: (notes: string[]) => Promise<AttachmentSnapshot[]>) => {
    setPending((count) => count + 1);
    setNote("");
    const notes: string[] = [];
    try {
      onAttachments(await operation(notes));
    } catch (error) {
      setError(error);
    } finally {
      setNote(notes.join(" "));
      setProgress(null);
      setPending((count) => count - 1);
    }
  };

  const attachFiles = (files: File[]) => receive(async (notes) => {
    if (files.length > 8) throw new Error("At most eight attachments per prompt.");
    const videos = files.filter((file) => isVideoName(file.name));
    const added = await Promise.all(files.filter((file) => !isVideoName(file.name)).map(async (file) => {
      if (file.size > 10 * 1024 * 1024) throw new Error(`${file.name}: attachment exceeds 10 MiB`);
      return api.attachmentAddBytes(file.name || "pasted-file", base64(await file.arrayBuffer()));
    }));
    for (const file of videos) {
      if (file.size > MAX_VIDEO_BYTES) throw new Error(`${file.name}: video exceeds ${MAX_VIDEO_BYTES / 1024 / 1024} MiB`);
      const room = (mediaRef.current?.room ?? 8) - added.length;
      added.push(...(await attachVideo(await file.arrayBuffer(), file.name, room, notes)));
    }
    return added;
  });

  useEffect(() => {
    if (!enabled || IS_REMOTE) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    try {
      void getCurrentWebview().onDragDropEvent((event) => {
        if (disposed) return;
        if (event.payload.type === "enter" || event.payload.type === "over") setDropping(true);
        else if (event.payload.type === "leave") setDropping(false);
        else if (event.payload.type === "drop") {
          setDropping(false);
          const paths = event.payload.paths;
          void receive((notes) => attachPaths(paths, notes));
        }
      }).then((stop) => {
        if (disposed) stop();
        else unlisten = stop;
      }).catch(() => undefined);
    } catch {
      // Browser clients use File objects from HTML drag events.
    }
    return () => { disposed = true; unlisten?.(); setDropping(false); };
  }, [enabled, onAttachments, setError]);

  const onDragOverCapture = (event: DragEvent<HTMLElement>) => {
    if (!hasFiles(event.dataTransfer) && !Array.from(event.dataTransfer.types ?? []).includes("text/uri-list")) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = enabled ? "copy" : "none";
    if (enabled) setDropping(true);
  };
  const onDropCapture = (event: DragEvent<HTMLElement>) => {
    const paths = droppedPaths(event.dataTransfer);
    if (!hasFiles(event.dataTransfer) && paths.length === 0) return;
    event.preventDefault();
    event.stopPropagation();
    setDropping(false);
    if (!enabled) return;
    const files = Array.from(event.dataTransfer.files ?? []);
    if (files.length > 0) void attachFiles(files);
    else if (paths.length > 0) void receive((notes) => attachPaths(paths, notes));
  };
  const onDragLeaveCapture = (event: DragEvent<HTMLElement>) => {
    if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDropping(false);
  };
  const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const files = Array.from(event.clipboardData?.files ?? []);
    if (files.length === 0) return;
    event.preventDefault();
    if (enabled) void attachFiles(files);
  };
  return { dropping: enabled && dropping, uploading: pending > 0, progress, note, onPaste, handlers: { onDragOverCapture, onDropCapture, onDragLeaveCapture } };
}
