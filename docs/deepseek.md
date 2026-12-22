# DeepSeek

DeepSeek is a separate agent provider (`Provider::Deepseek`). It can lead a team or work in one, next to Claude, Codex, Gemini and Local Models.

## How it connects

DeepSeek has no agent CLI of its own, so a session runs Claude Code's adapter (the tools: read and edit files, run commands) pointed at DeepSeek's Anthropic-compatible API (`https://api.deepseek.com/anthropic`). The model that thinks and answers is DeepSeek's; no Claude account or Claude spend is involved. The pattern is the same as Local Models: a Claude launch that carries a target (`ClaudeLaunchOptions.deepseek`).

All of it lives in `crates/thingmaker-supervisor/src/agents/deepseek/` and `apps/desktop/src-tauri/src/commands/deepseek.rs`. The rest of the code only has the hooks a new provider needs.

## Setting it up

Providers → DeepSeek: paste an API key from platform.deepseek.com and press Save key. The key is checked against DeepSeek before it is stored.

- The key is kept only in the operating system's keychain (Windows Credential Manager, macOS Keychain). Where there is no keychain (Linux) it is not saved. It is never written to a file, the database or the logs, and it is never sent back to the interface.
- Models come from `GET /models` (with a built-in fallback: `deepseek-flash`, `deepseek-v4-pro`).

## Spending

DeepSeek has no flat plan; it is pay as you go. The sidebar and the provider card show money: what is left on the account and what was spent since it was first seen (`GET /user/balance`). Peak hours (01:00–04:00 and 06:00–10:00 UTC, weekdays) cost twice the off-peak rate.

## Teams

A DeepSeek leader gets compact tool results (the duplicate `structuredContent` is folded into one short text), which saves tokens on every `await_jobs` and `list_workers`. Workers of any provider report the same way as before.

Big Thing goals are not led by DeepSeek yet.
