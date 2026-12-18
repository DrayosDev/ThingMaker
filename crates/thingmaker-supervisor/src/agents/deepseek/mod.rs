//! DeepSeek: its models on Claude Code's own tools and loop.
//!
//! DeepSeek has no agent program of its own to drive, but its API speaks
//! Anthropic's protocol, so a DeepSeek session is the Claude adapter pointed
//! at `api.deepseek.com/anthropic`: reading, editing, running commands,
//! subagents and the team's MCP server all work as they do for Claude. This
//! module is everything that is DeepSeek's and nothing else: where it is
//! reached, the environment that points the adapter there, the models it
//! offers and (see [`balance`]) what it costs. The key is read from the
//! keychain by the desktop at launch and travels only in that environment.

pub mod balance;
pub mod models;
pub mod team;

use std::path::{Path, PathBuf};

/// Where the Anthropic-compatible API is, for Claude Code.
pub const ANTHROPIC_URL: &str = "https://api.deepseek.com/anthropic";
/// Where the rest of the API (model list, balance) is.
pub const API_URL: &str = "https://api.deepseek.com";
/// The cheap, quick model; also what titles, compaction and subagents use.
pub const FLASH: &str = "deepseek-flash";
/// The model for harder reasoning.
pub const PRO: &str = "deepseek-v4-pro";
/// The context window both models have, in tokens, and where Claude Code
/// should start compacting its history (DeepSeek's own advice).
pub const COMPACT_WINDOW: u64 = 786_432;

/// ThingMaker's folder for DeepSeek inside its data folder.
pub fn deepseek_home(data_dir: &Path) -> PathBuf {
    data_dir.join("deepseek")
}

/// The adapter's own Claude Code folder. The person's `~/.claude` (sign-in,
/// plugins, MCP servers) is never read by a DeepSeek session.
pub fn claude_dir(home: &Path) -> PathBuf {
    home.join("claude")
}

/// Where a session's transcript is kept.
pub fn transcript_path(home: &Path, root: &Path, session_id: &str) -> PathBuf {
    crate::agents::claude::transcript_usage::transcript_path_in(&claude_dir(home), root, session_id)
}

/// An API key. It prints as nothing, so no log line or debug dump can carry it.
#[derive(Clone, PartialEq, Eq)]
pub struct ApiKey(String);

impl ApiKey {
    /// `None` for anything that cannot be a key: empty, spaces or control characters.
    pub fn new(value: &str) -> Option<Self> {
        let value = value.trim();
        let plain = !value.is_empty() && value.len() <= 512 && value.chars().all(|c| c.is_ascii_graphic());
        plain.then(|| Self(value.to_string()))
    }

    pub fn expose(&self) -> &str {
        &self.0
    }
}

impl std::fmt::Debug for ApiKey {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str("ApiKey(<redacted>)")
    }
}

/// Everything a DeepSeek launch adds to a Claude one.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DeepseekTarget {
    /// The model the session runs on (`deepseek-flash`, `deepseek-v4-pro`).
    pub model: String,
    /// The reasoning effort, by DeepSeek's own name (`high`, `max`).
    pub effort: Option<String>,
    pub key: ApiKey,
    /// ThingMaker's folder for DeepSeek; see [`deepseek_home`].
    pub home: PathBuf,
}

/// What the effort name may be, since it ends up in an environment variable.
fn effort_name(value: &str) -> Option<&str> {
    (!value.is_empty() && value.len() <= 16 && value.chars().all(|c| c.is_ascii_lowercase())).then_some(value)
}

impl DeepseekTarget {
    /// Who is answering, for the session's system prompt: Claude Code's own prompt
    /// names the program, not the model. Short, as it is sent every turn.
    pub fn system_prompt(&self) -> String {
        format!("You are DeepSeek (model {}), working through ThingMaker's agent tools. If asked who or what you are, answer that you are DeepSeek.", self.model)
    }

    /// The variables the started program gets, set last so nothing inherited
    /// (an `ANTHROPIC_*` in the person's environment, say) can override them.
    pub fn environment(&self) -> Vec<(String, String)> {
        let pair = |name: &str, value: &str| (name.to_string(), value.to_string());
        // The `[1m]` suffix is how Claude Code is told a model has a 1M window.
        let main = format!("{}[1m]", self.model);
        let mut env = vec![
            pair("ANTHROPIC_BASE_URL", ANTHROPIC_URL),
            pair("ANTHROPIC_AUTH_TOKEN", self.key.expose()),
            pair("ANTHROPIC_API_KEY", ""),
            pair("CLAUDE_CONFIG_DIR", &claude_dir(&self.home).to_string_lossy()),
            pair("CLAUDE_CODE_AUTO_COMPACT_WINDOW", &COMPACT_WINDOW.to_string()),
            pair("CLAUDE_CODE_EFFORT_LEVEL", self.effort.as_deref().and_then(effort_name).unwrap_or("high")),
            pair("ANTHROPIC_MODEL", &main),
            pair("ANTHROPIC_DEFAULT_OPUS_MODEL", &main),
            pair("ANTHROPIC_DEFAULT_SONNET_MODEL", &main),
            // What Claude Code does by itself (titles, compaction) and what its
            // subagents do is the cheap model's work, whichever the session is on.
            pair("ANTHROPIC_DEFAULT_HAIKU_MODEL", FLASH),
            pair("CLAUDE_CODE_SUBAGENT_MODEL", FLASH),
        ];
        for name in ["CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC", "DISABLE_TELEMETRY", "DISABLE_ERROR_REPORTING", "DISABLE_AUTOUPDATER", "DISABLE_BUG_COMMAND", "CLAUDE_CODE_DISABLE_FEEDBACK_SURVEY"] {
            env.push(pair(name, "1"));
        }
        env
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn target(model: &str, effort: Option<&str>) -> DeepseekTarget {
        DeepseekTarget { model: model.into(), effort: effort.map(Into::into), key: ApiKey::new("sk-test-123").unwrap(), home: PathBuf::from("/data/deepseek") }
    }

    #[test]
    fn keys_are_checked_and_never_printed() {
        assert!(ApiKey::new("  ").is_none());
        assert!(ApiKey::new("has space").is_none());
        assert!(ApiKey::new("line\nbreak").is_none());
        assert!(ApiKey::new(&"k".repeat(513)).is_none());
        let key = ApiKey::new(" sk-abc ").unwrap();
        assert_eq!(key.expose(), "sk-abc");
        assert!(!format!("{key:?} {:?}", target("deepseek-flash", None)).contains("sk-abc"));
        assert!(!format!("{:?}", target("deepseek-flash", None)).contains("sk-test-123"));
    }

    #[test]
    fn the_environment_points_claude_code_at_deepseek() {
        let env: std::collections::HashMap<_, _> = target(PRO, Some("max")).environment().into_iter().collect();
        assert_eq!(env["ANTHROPIC_BASE_URL"], "https://api.deepseek.com/anthropic");
        assert_eq!(env["ANTHROPIC_AUTH_TOKEN"], "sk-test-123");
        assert_eq!(env["ANTHROPIC_API_KEY"], "");
        assert_eq!(env["ANTHROPIC_MODEL"], "deepseek-v4-pro[1m]");
        assert_eq!(env["ANTHROPIC_DEFAULT_HAIKU_MODEL"], FLASH);
        assert_eq!(env["CLAUDE_CODE_SUBAGENT_MODEL"], FLASH);
        assert_eq!(env["CLAUDE_CODE_EFFORT_LEVEL"], "max");
        assert!(env["CLAUDE_CONFIG_DIR"].replace('\\', "/").ends_with("deepseek/claude"));
        assert_eq!(env["DISABLE_TELEMETRY"], "1");
    }

    #[test]
    fn a_strange_effort_falls_back() {
        let env: std::collections::HashMap<_, _> = target(FLASH, Some("high; rm -rf")).environment().into_iter().collect();
        assert_eq!(env["CLAUDE_CODE_EFFORT_LEVEL"], "high");
        let env: std::collections::HashMap<_, _> = target(FLASH, None).environment().into_iter().collect();
        assert_eq!(env["CLAUDE_CODE_EFFORT_LEVEL"], "high");
    }
}
