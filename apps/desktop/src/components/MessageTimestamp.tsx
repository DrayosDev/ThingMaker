export function MessageTimestamp({ at }: { at: number | undefined }) {
  if (at == null) return null;
  const d = new Date(at);
  const label = d.toLocaleString([], { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
  return (
    <time className="msg-time" dateTime={d.toISOString()}>
      {label}
    </time>
  );
}
