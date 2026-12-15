import { describe, expect, it } from "vitest";
import { buildTranscript } from "./videoAttach";
import { MAX_FOLDER_FRAMES, canUseFolder, folderFrameCount, folderName, frameFileName, overviewIndices, planFolder } from "./videoFolder";

describe("video folder", () => {
  it("counts frames by rate, within bounds", () => {
    expect(folderFrameCount(139, 1)).toBe(139);
    expect(folderFrameCount(139, 2)).toBe(278);
    expect(folderFrameCount(2, 0.1)).toBe(4);
    expect(folderFrameCount(100000, 4)).toBe(MAX_FOLDER_FRAMES);
    expect(folderFrameCount(Number.NaN, 1)).toBe(0);
    expect(folderFrameCount(10, 0)).toBe(0);
  });
  it("names frames by number and time", () => {
    expect(frameFileName(0, 0.5)).toBe("frame-0001-00m00.5s.jpg");
    expect(frameFileName(1199, 3725.25)).toBe("frame-1200-62m05.3s.jpg");
  });
  it("makes safe unique folder names", () => {
    const at = new Date(2026, 11, 15, 13, 5, 9);
    expect(folderName("Mi vídeo (final).mp4", at)).toBe("Mi-video-final-20261215-130509");
    expect(folderName("日本.mp4", at)).toBe("video-20261215-130509");
    expect(folderName("a".repeat(200) + ".mov", at).length).toBeLessThan(70);
  });
  it("spreads the overview evenly", () => {
    expect(overviewIndices(100, 4)).toEqual([12, 37, 62, 87]);
    expect(overviewIndices(3, 18)).toEqual([0, 1, 2]);
    expect(overviewIndices(0, 18)).toEqual([]);
  });
  it("plans what goes in the message", () => {
    expect(planFolder(8, { image: true, audio: false, transcriber: true })).toEqual({ sheets: 2, transcript: true, wav: false, soundLeftOut: null });
    expect(planFolder(2, { image: true, audio: true, transcriber: false })).toEqual({ sheets: 0, transcript: false, wav: true, soundLeftOut: null });
    expect(planFolder(1, { image: true, audio: true, transcriber: false })).toEqual({ sheets: 0, transcript: false, wav: false, soundLeftOut: "room" });
    expect(planFolder(1, { image: true, audio: false, transcriber: false })).toEqual({ sheets: 0, transcript: false, wav: false, soundLeftOut: "unavailable" });
    expect(() => planFolder(0, { image: true, audio: false, transcriber: true })).toThrow();
  });
  it("uses the folder only with a project, pictures and the setting", () => {
    expect(canUseFolder("project", "w1", { image: true })).toBe(true);
    expect(canUseFolder("project", undefined, { image: true })).toBe(false);
    expect(canUseFolder("project", "w1", { image: false })).toBe(false);
    expect(canUseFolder("message", "w1", { image: true })).toBe(false);
  });
  it("tells the agent where the frames are", () => {
    const text = buildTranscript("a.mp4", 60, [], [{ start: 1, text: "hola" }], { path: ".thingmaker/video/a-1", frames: 60, every: 1 });
    expect(text).toContain(".thingmaker/video/a-1");
    expect(text).toContain("60 pictures");
    expect(text).toContain("[00:01] hola");
  });
});

import { coveredSeconds, maxFrames, sampledEvery } from "./videoFolder";
describe("video limits", () => {
  it("tells how much video fits", () => {
    expect(maxFrames("project", 6)).toBe(1200);
    expect(maxFrames("message", 4)).toBe(36);
    expect(coveredSeconds("project", 6, 2)).toBe(600);
    expect(coveredSeconds("message", 6, 0.5)).toBe(108);
  });
  it("reports sampling only when the video was too long", () => {
    expect(sampledEvery(139, 70, 0.5)).toBeNull();
    expect(sampledEvery(600, 54, 0.5)).toBeCloseTo(11.11, 1);
    expect(sampledEvery(10, 0, 1)).toBeNull();
  });
});
