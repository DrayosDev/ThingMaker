export function MessageTimestamp({ at }: { at: number | undefined }) {
  if (at == null) return null;
  const time = new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return (
    <time className="msg-time" dateTime={new Date(at).toISOString()}>
      {time}
    </time>
  );
}
