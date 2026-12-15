import { describe, expect, it } from "vitest";
import {
  AUDIO_RATE,
  FRAMES_PER_SHEET,
  MAX_SHEETS,
  baseName,
  buildTranscript,
  clock,
  encodeWav,
  extensionOf,
  frameCountFor,
  frameTimes,
  isVideoName,
  pcm16,
  planVideo,
  sheetLayout,
  tileWidthFor,
  sheetSizes,
  soundDecodable,
  toBase64,
  toMono,
} from "./videoAttach";

describe("video names", () => {
  it("recognises the formats the webview can decode, whatever the case", () => {
    for (const name of ["a.mp4", "a.M4V", "dir/a.MOV", "a.webm", "a.ogv"]) expect(isVideoName(name)).toBe(true);
    for (const name of ["a.mkv", "a.avi", "a.txt", "mp4", "a.mp4.txt"]) expect(isVideoName(name)).toBe(false);
    expect(extensionOf("noextension")).toBe("");
  });

  it("takes the file name from a Windows or a Unix path", () => {
    expect(baseName("C:\\Users\\me\\clip.mp4")).toBe("clip.mp4");
    expect(baseName("/home/me/clip.mp4")).toBe("clip.mp4");
  });
});

describe("the clock", () => {
  it("reads minutes and seconds, and hours only when there are some", () => {
    expect(clock(0)).toBe("00:00");
    expect(clock(75.9)).toBe("01:15");
    expect(clock(3725)).toBe("1:02:05");
  });

  it("does not print nonsense for a time that is not a number", () => {
    expect(clock(Number.NaN)).toBe("00:00");
    expect(clock(-5)).toBe("00:00");
  });
});

describe("frames and sheets", () => {
  it("takes a frame every few seconds, between a handful and what the sheets hold", () => {
    expect(frameCountFor(2, MAX_SHEETS)).toBe(4);
    expect(frameCountFor(40, MAX_SHEETS)).toBe(20);
    expect(frameCountFor(3600, MAX_SHEETS)).toBe(MAX_SHEETS * FRAMES_PER_SHEET);
    expect(frameCountFor(3600, 1)).toBe(FRAMES_PER_SHEET);
  });

  it("takes nothing from a video of unknown length or when no sheet is wanted", () => {
    expect(frameCountFor(Number.POSITIVE_INFINITY, MAX_SHEETS)).toBe(0);
    expect(frameCountFor(Number.NaN, MAX_SHEETS)).toBe(0);
    expect(frameCountFor(0, MAX_SHEETS)).toBe(0);
    expect(frameCountFor(60, 0)).toBe(0);
  });

  it("takes the middle of equal slices, never the very first or last instant", () => {
    expect(frameTimes(60, 6)).toEqual([5, 15, 25, 35, 45, 55]);
    expect(frameTimes(Number.POSITIVE_INFINITY, 6)).toEqual([]);
    expect(frameTimes(10, 0)).toEqual([]);
  });

  it("fills as few sheets as possible, as evenly as possible, never past nine", () => {
    expect(sheetSizes(0)).toEqual([]);
    expect(sheetSizes(4)).toEqual([4]);
    expect(sheetSizes(9)).toEqual([9]);
    expect(sheetSizes(10)).toEqual([5, 5]);
    expect(sheetSizes(20)).toEqual([7, 7, 6]);
    expect(sheetSizes(36)).toEqual([9, 9, 9, 9]);
    for (let total = 1; total <= 36; total += 1) {
      const sizes = sheetSizes(total);
      expect(sizes.reduce((sum, size) => sum + size, 0)).toBe(total);
      expect(Math.max(...sizes)).toBeLessThanOrEqual(FRAMES_PER_SHEET);
      expect(Math.max(...sizes) - Math.min(...sizes)).toBeLessThanOrEqual(1);
    }
  });

  it("lays frames out three to a row", () => {
    expect(tileWidthFor(2)).toBe(768);
    expect(tileWidthFor(3)).toBe(512);
    expect(sheetLayout(1)).toEqual({ columns: 1, rows: 1 });
    expect(sheetLayout(2)).toEqual({ columns: 2, rows: 1 });
    expect(sheetLayout(3)).toEqual({ columns: 2, rows: 2 });
    expect(sheetLayout(4)).toEqual({ columns: 2, rows: 2 });
    expect(sheetLayout(5)).toEqual({ columns: 3, rows: 2 });
    expect(sheetLayout(9)).toEqual({ columns: 3, rows: 3 });
  });
});

describe("what to take from a video", () => {
  it("writes the speech out as text, for any agent, when the voice model is installed", () => {
    expect(planVideo(8, { image: true, audio: false, transcriber: true })).toEqual({ sheets: MAX_SHEETS, transcript: true, wav: false, soundLeftOut: null });
    // An agent that can hear still gets the text rather than the heavier sound.
    expect(planVideo(8, { image: true, audio: true, transcriber: true })).toEqual({ sheets: MAX_SHEETS, transcript: true, wav: false, soundLeftOut: null });
  });

  it("attaches the sound itself only when it cannot be written out and the agent can hear", () => {
    expect(planVideo(8, { image: true, audio: true, transcriber: false })).toEqual({ sheets: MAX_SHEETS, transcript: false, wav: true, soundLeftOut: null });
  });

  it("leaves the sound out, and says why, when it can neither be written out nor heard", () => {
    expect(planVideo(8, { image: true, audio: false, transcriber: false })).toEqual({ sheets: MAX_SHEETS, transcript: false, wav: false, soundLeftOut: "unavailable" });
  });

  it("keeps a place for the text document out of what the sheets may use", () => {
    expect(planVideo(3, { image: true, audio: false, transcriber: true }).sheets).toBe(2);
    expect(planVideo(5, { image: true, audio: false, transcriber: true }).sheets).toBe(4);
    expect(planVideo(7, { image: true, audio: false, transcriber: true }).sheets).toBe(MAX_SHEETS);
  });

  it("prefers a picture to the sound when only one place is left", () => {
    expect(planVideo(1, { image: true, audio: true, transcriber: true })).toEqual({ sheets: 1, transcript: false, wav: false, soundLeftOut: "room" });
  });

  it("takes only the text from an agent that cannot see", () => {
    expect(planVideo(3, { image: false, audio: false, transcriber: true })).toEqual({ sheets: 0, transcript: true, wav: false, soundLeftOut: null });
  });

  it("refuses when nothing can be attached", () => {
    expect(() => planVideo(8, { image: false, audio: false, transcriber: false })).toThrow(/neither pictures nor audio/);
    expect(() => planVideo(0, { image: true, audio: true, transcriber: true })).toThrow(/At most eight/);
  });
});

describe("the transcript document", () => {
  const sheets = [
    { file: "clip-frames-1.jpg", from: 5, to: 125 },
    { file: "clip-frames-2.jpg", from: 135, to: 245 },
  ];

  it("says what the pictures are, then what was said and when", () => {
    const text = buildTranscript("clip.mp4", 250, sheets, [
      { start: 0, text: " Hello everyone. " },
      { start: 30, text: "" },
      { start: 62.4, text: "Second part." },
    ]);
    const lines = text.split("\n");
    expect(lines[0]).toBe("Video: clip.mp4 (length 04:10)");
    expect(lines[1]).toContain("clip-frames-1.jpg (00:05-02:05), clip-frames-2.jpg (02:15-04:05)");
    expect(lines[1]).toContain("every frame shows its time");
    expect(lines.slice(3)).toEqual(["[00:00] Hello everyone.", "[01:02] Second part."]);
  });

  it("says so when nobody spoke, and leaves out the sheets line when there are none", () => {
    const text = buildTranscript("talk.webm", Number.NaN, [], [{ start: 0, text: "   " }]);
    expect(text).not.toContain("Frame sheets");
    expect(text).not.toContain("length");
    expect(text).toContain("No speech was found.");
  });
});

describe("decoding the sound", () => {
  it("only decodes a video known to be short, since the decoded sound is held in memory", () => {
    expect(soundDecodable(60)).toBe(true);
    expect(soundDecodable(900)).toBe(true);
    expect(soundDecodable(901)).toBe(false);
    expect(soundDecodable(Number.POSITIVE_INFINITY)).toBe(false);
    expect(soundDecodable(Number.NaN)).toBe(false);
  });
});

describe("PCM and WAV encoding", () => {
  it("writes signed 16-bit little-endian samples, kept inside the range instead of wrapping", () => {
    const view = new DataView(pcm16(new Float32Array([0, 1, -1, 4, -4])).buffer);
    expect([0, 1, 2, 3, 4].map((index) => view.getInt16(index * 2, true))).toEqual([0, 32767, -32768, 32767, -32768]);
  });

  it("writes the RIFF/WAVE header the attachment store looks for, mono 16-bit", () => {
    const wav = encodeWav(new Float32Array([0, 1, -1, 0.5]), AUDIO_RATE);
    const view = new DataView(wav.buffer);
    const text = (at: number, length: number) => String.fromCharCode(...wav.subarray(at, at + length));
    expect(text(0, 4)).toBe("RIFF");
    expect(text(8, 4)).toBe("WAVE");
    expect(text(36, 4)).toBe("data");
    expect(wav.length).toBe(44 + 8);
    expect(view.getUint32(4, true)).toBe(36 + 8);
    expect(view.getUint16(22, true)).toBe(1);
    expect(view.getUint32(24, true)).toBe(AUDIO_RATE);
    expect(view.getUint16(34, true)).toBe(16);
    expect(view.getUint32(40, true)).toBe(8);
    expect([view.getInt16(44, true), view.getInt16(46, true), view.getInt16(48, true)]).toEqual([0, 32767, -32768]);
  });

  it("encodes bytes as base64 in pieces, so long sound does not overflow the call stack", () => {
    expect(toBase64(new TextEncoder().encode("hello"))).toBe("aGVsbG8=");
    expect(atob(toBase64(new Uint8Array(100_000).fill(65))).length).toBe(100_000);
  });
});

describe("mono and rate", () => {
  it("averages the channels", () => {
    const { samples } = toMono([new Float32Array([1, 1, 1]), new Float32Array([0, 0.5, -1])], AUDIO_RATE, AUDIO_RATE, 10);
    expect(Array.from(samples)).toEqual([0.5, 0.75, 0]);
  });

  it("brings a higher rate down to the target by averaging neighbours", () => {
    const { samples, trimmed } = toMono([new Float32Array(48_000).fill(1)], 48_000, AUDIO_RATE, 300);
    expect(samples.length).toBe(16_000);
    expect(samples.every((sample) => sample === 1)).toBe(true);
    expect(trimmed).toBe(false);
  });

  it("keeps only the first seconds asked for and reports it", () => {
    const { samples, trimmed } = toMono([new Float32Array(AUDIO_RATE * 4)], AUDIO_RATE, AUDIO_RATE, 3);
    expect(samples.length).toBe(AUDIO_RATE * 3);
    expect(trimmed).toBe(true);
  });

  it("does not stretch a lower rate", () => {
    const { samples } = toMono([new Float32Array(8_000)], 8_000, AUDIO_RATE, 10);
    expect(samples.length).toBe(8_000);
  });

  it("has nothing to give without channels", () => {
    expect(toMono([], AUDIO_RATE, AUDIO_RATE, 10).samples.length).toBe(0);
  });
});
