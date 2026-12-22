/**
 * A provider's mark at badge size: Claude Code's pixel mascot, Codex's cloud with a
 * prompt, Antigravity's arch. Drawn as glyphs rather than the app-icon tiles
 * (`ProviderLogo`), so they sit on the dark theme without a coloured square
 * around each, and read as one set: same box, same weight, each in its own
 * colour.
 */
import { useId } from "react";
import { PROVIDER_LABELS, type Provider } from "@thingmaker/contracts";

function Claude() {
  // Claude Code's pixel mascot, on its own 32-unit grid: a body with two eye
  // holes, arms either side and four legs.
  return (
    <g fill="#d97757" transform="translate(0 -10)">
      <path d="M64 106H448V362H64ZM128 170V234H160V170ZM352 170V234H384V170Z" fillRule="evenodd" />
      <rect height="64" width="512" x="0" y="234" />
      <rect height="64" width="32" x="96" y="362" />
      <rect height="64" width="32" x="160" y="362" />
      <rect height="64" width="32" x="320" y="362" />
      <rect height="64" width="32" x="384" y="362" />
    </g>
  );
}

function Codex({ id }: { id: string }) {
  const bumps = Array.from({ length: 8 }, (_, index) => (index * Math.PI) / 4);
  return (
    <>
      <defs>
        <linearGradient id={id} x1="0" x2="1" y1="0" y2="1">
          <stop offset="0" stopColor="#97a4ff" />
          <stop offset="1" stopColor="#5d66f2" />
        </linearGradient>
      </defs>
      <g fill={`url(#${id})`}>
        <circle cx="12" cy="12" r="7" />
        {bumps.map((angle, index) => (
          <circle cx={12 + Math.cos(angle) * 5.8} cy={12 + Math.sin(angle) * 5.8} key={index} r="4.3" />
        ))}
      </g>
      <g fill="none" stroke="#14151c" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.4">
        <polyline points="7.8,9.2 10.8,12 7.8,14.8" />
        <line x1="12.8" x2="16.4" y1="15" y2="15" />
      </g>
    </>
  );
}

function Antigravity({ id }: { id: string }) {
  return (
    <>
      <defs>
        <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="#f0544a" />
          <stop offset="0.3" stopColor="#f6b21b" />
          <stop offset="0.62" stopColor="#4c8df6" />
          <stop offset="1" stopColor="#3a74e8" />
        </linearGradient>
      </defs>
      <path
        d="M1.8 21C5.2 21 7.2 2.6 12 2.6C16.8 2.6 18.8 21 22.2 21C20.2 21 18.4 20 17.2 17.4C15.6 13.8 14.4 10.6 12 10.6C9.6 10.6 8.4 13.8 6.8 17.4C5.6 20 3.8 21 1.8 21Z"
        fill={`url(#${id})`}
      />
    </>
  );
}

/** Each provider's glyph. Exhaustive, so a new provider cannot fall back to
 *  another's mark. */
function glyph(provider: Provider, id: string) {
  switch (provider) {
    case "claude":
      return <Claude />;
    case "codex":
      return <Codex id={`${id}-codex`} />;
    case "gemini":
      return <Antigravity id={`${id}-agy`} />;
    case "local":
      return <Local />;
    case "deepseek":
      return <Deepseek />;
    default: {
      const unknown: never = provider;
      return unknown;
    }
  }
}

/** DeepSeek: a whale in its blue, drawn small enough to read at badge size. */
function Deepseek() {
  return (
    <g fill="#4d6bfe">
      <path d="M21 10.2c-.5-1.7-1.9-2.8-3.6-2.9-1-.1-1.9.2-2.6.7C13.6 6.6 12 6 10.3 6.2 6.9 6.6 4.5 9.5 4.5 12.9c0 .5.1 1 .2 1.4-.8.2-1.5.7-1.9 1.4 1.3.5 2.7.4 3.8-.3 1 1.5 2.6 2.4 4.4 2.5 2.6.1 4.9-1.2 6.2-3.4 1 .3 2 .1 2.8-.5.9-.7 1.4-1.8 1.2-2.9-.1-.7-.1-1.3-.4-1.9z" />
      <circle cx="16.6" cy="10.4" fill="#fff" r="1" />
    </g>
  );
}

/** Local Models: a chip, in the tile's green. */
function Local() {
  return (
    <g fill="none" stroke="#5fbf7a" strokeLinecap="round" strokeWidth="1.8">
      <rect height="11" rx="2" width="11" x="6.5" y="6.5" />
      <rect fill="#5fbf7a" height="4" rx="0.8" stroke="none" width="4" x="10" y="10" />
      <path d="M9.5 3.5v3M14.5 3.5v3M9.5 17.5v3M14.5 17.5v3M3.5 9.5h3M3.5 14.5h3M17.5 9.5h3M17.5 14.5h3" />
    </g>
  );
}

export function ProviderMark({ provider, size = 16 }: { provider: Provider; size?: number }) {
  // React's ids carry characters an SVG `url(#…)` reference cannot.
  const id = `pm${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  return (
    <svg aria-hidden="true" className="provider-mark-glyph" height={size} viewBox={provider === "claude" ? "0 0 512 512" : "0 0 24 24"} width={size}>
      {glyph(provider, id)}
    </svg>
  );
}

/** The mark in a small tile, for a row: the badge that replaces CC / CX. */
export function ProviderBadge({ provider, title }: { provider: Provider; title?: string }) {
  const label = provider === "gemini" ? "Gemini (Antigravity)" : PROVIDER_LABELS[provider];
  return (
    <span aria-label={label} className={`provider-mark provider-${provider}`} role="img" title={title ?? label}>
      <ProviderMark provider={provider} />
    </span>
  );
}
