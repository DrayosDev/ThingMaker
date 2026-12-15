import { describe, expect, it } from "vitest";
import { DEFAULT_FRAMES_PER_SECOND, MAX_SHEETS, frameCountFor, planVideo } from "./videoAttach";
import { DEFAULT_VIDEO_SETTINGS, normalizeVideoSettings } from "./videoSettings";

describe("video settings", () => {
  it("falls back to defaults for missing or broken values", () => {
    expect(normalizeVideoSettings(null)).toEqual(DEFAULT_VIDEO_SETTINGS);
    expect(normalizeVideoSettings({ framesPerSecond: "x", pictures: -3 })).toEqual(DEFAULT_VIDEO_SETTINGS);
  });
  it("clamps to what the sheets can hold", () => {
    expect(normalizeVideoSettings({ framesPerSecond: 50, pictures: 99 })).toEqual({ framesPerSecond: 4, pictures: MAX_SHEETS, storage: "project" });
    expect(normalizeVideoSettings({ framesPerSecond: 1, pictures: 3, storage: "message" })).toEqual({ framesPerSecond: 1, pictures: 3, storage: "message" });
  });
  it("frame count follows the rate, up to the sheets", () => {
    expect(frameCountFor(20, MAX_SHEETS, 1)).toBe(20);
    expect(frameCountFor(20, MAX_SHEETS, 2)).toBe(40);
    expect(frameCountFor(600, MAX_SHEETS, 2)).toBe(MAX_SHEETS * 9);
    expect(frameCountFor(20, MAX_SHEETS)).toBe(Math.ceil(20 * DEFAULT_FRAMES_PER_SECOND));
    expect(frameCountFor(20, MAX_SHEETS, 0)).toBe(Math.ceil(20 * DEFAULT_FRAMES_PER_SECOND));
  });
  it("the plan honours the chosen number of pictures", () => {
    expect(planVideo(8, { image: true, audio: false, transcriber: true }, 2).sheets).toBe(2);
    expect(planVideo(8, { image: true, audio: false, transcriber: true }, 99).sheets).toBe(MAX_SHEETS);
  });
});
