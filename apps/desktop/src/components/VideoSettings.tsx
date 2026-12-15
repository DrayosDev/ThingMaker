import { useEffect, useState } from "react";
import { t } from "../i18n";
import { api } from "../ipc";
import { IS_REMOTE } from "../remote/mode";
import { useStore } from "../store";
import { FRAMES_PER_SECOND_CHOICES, PICTURES_CHOICES, loadVideoSettings, saveVideoSettings } from "../videoSettings";
import { clock, MAX_SPEECH_SECONDS } from "../videoAttach";
import { coveredSeconds, maxFrames } from "../videoFolder";
import { Select, SettingGroup, SettingRow } from "./settings/controls";

function size(bytes: number): string {
  return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.ceil(bytes / 1024)} KB`;
}

/** How a dropped video is read; the whole feature lives in videoAttach*.ts, videoFolder*.ts and videoSettings.ts. */
export function VideoSettings() {
  const [settings, setSettings] = useState(loadVideoSettings);
  const workspaces = useStore((state) => state.workspaces);
  const [used, setUsed] = useState<{ files: number; bytes: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const ids = workspaces.map((workspace) => workspace.id).join(",");
  const measure = async () => {
    const all = await Promise.all(workspaces.map((workspace) => api.videoFramesUsage(workspace.id).catch(() => ({ files: 0, bytes: 0 }))));
    setUsed(all.reduce((sum, one) => ({ files: sum.files + one.files, bytes: sum.bytes + one.bytes }), { files: 0, bytes: 0 }));
  };
  useEffect(() => {
    if (!IS_REMOTE) void measure();
  }, [ids]);
  if (IS_REMOTE) return null;
  const change = (patch: Partial<typeof settings>) => {
    const next = { ...settings, ...patch };
    setSettings(next);
    saveVideoSettings(next);
  };
  const rate = FRAMES_PER_SECOND_CHOICES.includes(settings.framesPerSecond) ? settings.framesPerSecond : 2;
  const pictures = PICTURES_CHOICES.includes(settings.pictures) ? settings.pictures : PICTURES_CHOICES[PICTURES_CHOICES.length - 1] ?? 6;
  const inProject = settings.storage === "project";
  const clear = async () => {
    setBusy(true);
    try {
      await Promise.all(workspaces.map((workspace) => api.videoFramesClear(workspace.id).catch(() => undefined)));
    } finally {
      setBusy(false);
      await measure();
    }
  };
  return (
    <SettingGroup title={t("Video")}>
      <SettingRow
        name={t("Where frames go")}
        hint={t("From a dropped video, before it is sent to the agent")}
        info={t("In the project folder: every frame is saved in the folder .thingmaker/video of the project the conversation belongs to (git ignores it), and the agent opens the ones it needs. In the message: a few pictures with up to 54 frames go inside the message.")}
      >
        <Select
          choices={[{ value: "project", label: t("In the project folder") }, { value: "message", label: t("In the message") }]}
          label={t("Where frames go")}
          onChange={(value) => change({ storage: value === "message" ? "message" : "project" })}
          value={settings.storage}
        />
      </SettingRow>
      <SettingRow
        name={t("Frames per second")}
        hint={t("Up to {time} of video in full; longer ones are sampled evenly ({count} frames at most)", { time: clock(coveredSeconds(settings.storage, pictures, rate)), count: maxFrames(settings.storage, pictures) })}
        info={t("More frames mean more precision (small numbers, quick changes) and more to read for the agent. A long video is sampled evenly when it would pass the maximum, so the real rate is lower.")}
      >
        <Select
          choices={FRAMES_PER_SECOND_CHOICES.map((value) => ({ value: String(value), label: t("{count} per second", { count: value }) }))}
          label={t("Frames per second")}
          onChange={(value) => change({ framesPerSecond: Number(value) })}
          value={String(rate)}
        />
      </SettingRow>
      {!inProject && (
        <SettingRow name={t("Pictures per video")} hint={t("Each picture is a grid of up to 9 frames")}>
          <Select
            choices={PICTURES_CHOICES.map((value) => ({ value: String(value), label: String(value) }))}
            label={t("Pictures per video")}
            onChange={(value) => change({ pictures: Number(value) })}
            value={String(pictures)}
          />
        </SettingRow>
      )}
      <SettingRow name={t("Longest video")} hint={t("Videos up to 300 MB. Speech is written out for the first {minutes} minutes only.", { minutes: MAX_SPEECH_SECONDS / 60 })} />
      <SettingRow name={t("Saved frames")} hint={used ? t("{files} files, {size}, in the projects' .thingmaker/video folders", { files: used.files, size: size(used.bytes) }) : undefined}>
        <button className="button small" disabled={busy || !used || used.files === 0} onClick={() => void clear()} type="button">
          {t("Delete saved frames")}
        </button>
      </SettingRow>
    </SettingGroup>
  );
}
