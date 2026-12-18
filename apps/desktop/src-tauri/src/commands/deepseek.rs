//! DeepSeek: its API key, its models, its balance and how a session is
//! launched on it. Everything specific to the provider is here and in
//! `agents::deepseek`; the shared commands only branch to these.
//!
//! The key lives in the OS keychain (the same store as runtime variables, under
//! a name no runtime variable can have, so it never reaches an agent as one),
//! is never kept in the database or a log and is never sent back to the
//! renderer: only whether one is stored, and its last four characters.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tauri::State;
use thingmaker_supervisor::{
    DesktopError,
    acp::{LaunchTarget, SessionId},
    agents::{
        Provider,
        auth::{ProviderAuthStatus, ProviderModel},
        claude::launch::ClaudeLaunchOptions,
        deepseek::{self, ApiKey, DeepseekTarget, balance::Balance},
    },
    storage::workspaces::WorkspaceRecord,
    supervisor::AgentLaunch,
};

use super::{CommandResult, runtime_env, session::permission_for, storage_error};
use crate::state::{AppState, ResolvedProvider};

/// Hyphens: a runtime variable's name has none, so this is never listed or exported.
const KEY_NAME: &str = "deepseek-api-key";
const SETTINGS_SCOPE: &str = "provider:deepseek";
const BASELINE_KEY: &str = "deepseekBalanceBaseline";

fn read_key() -> Option<ApiKey> {
    runtime_env::store::get(KEY_NAME).ok().flatten().and_then(|bytes| String::from_utf8(bytes).ok()).and_then(|text| ApiKey::new(&text))
}

/// The API base, overridable for tests and for someone behind a proxy that
/// speaks the same API. Only https (or this computer) is taken.
fn api_base() -> String {
    std::env::var("THINGMAKER_DEEPSEEK_API").ok().filter(|value| value.starts_with("https://") || value.starts_with("http://127.0.0.1")).unwrap_or_else(|| deepseek::API_URL.to_string())
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KeyStatus {
    /// Whether the keychain works here at all.
    pub available: bool,
    pub stored: bool,
    /// The last four characters, so a person can tell which key it is.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ends_with: Option<String>,
}

fn key_status() -> KeyStatus {
    let key = read_key();
    KeyStatus {
        available: runtime_env::store::AVAILABLE,
        stored: key.is_some(),
        ends_with: key.map(|key| key.expose().chars().rev().take(4).collect::<Vec<_>>().into_iter().rev().collect()),
    }
}

#[tauri::command]
pub fn deepseek_key_status() -> KeyStatus {
    key_status()
}

/// Checks a key with DeepSeek and keeps it in the keychain. A key DeepSeek
/// refuses is not stored; one it cannot be asked about (no network) is, and
/// the answer says it was not checked.
#[tauri::command]
pub async fn deepseek_key_set(key: String) -> CommandResult<KeyStatus> {
    if !runtime_env::store::AVAILABLE {
        return Err(DesktopError::unsupported("This system has no keychain ThingMaker can keep the key in, so it is not saved."));
    }
    let key = ApiKey::new(&key).ok_or_else(|| DesktopError::io("That does not look like an API key."))?;
    let checked = {
        let key = key.clone();
        tauri::async_runtime::spawn_blocking(move || deepseek::models::fetch(&api_base(), &key)).await.map_err(|error| DesktopError::io(error.to_string()))?
    };
    if let Err(message) = &checked && message.contains("did not accept") {
        return Err(DesktopError::unsupported(message.clone()));
    }
    runtime_env::store::set(KEY_NAME, key.expose().as_bytes())?;
    Ok(key_status())
}

#[tauri::command]
pub fn deepseek_key_clear(state: State<'_, AppState>) -> CommandResult<KeyStatus> {
    runtime_env::store::delete(KEY_NAME)?;
    let _ = state.with_storage(|storage| storage.setting_delete(BASELINE_KEY, SETTINGS_SCOPE));
    Ok(key_status())
}

/// The sign-in row for Providers: a key stands where an account would.
pub(crate) fn auth_status() -> ProviderAuthStatus {
    let status = key_status();
    ProviderAuthStatus {
        setup_required: None,
        provider: Provider::Deepseek,
        logged_in: Some(status.stored),
        method: Some("api-key".into()),
        account: status.ends_with.map(|tail| format!("API key …{tail}")),
        plan: None,
        problem: (!status.stored).then(|| "Add your DeepSeek API key.".to_string()),
    }
}

/// The models to offer: DeepSeek's own list for the key, or the short
/// built-in one when there is no key yet or DeepSeek cannot be asked.
pub(crate) async fn models() -> Vec<ProviderModel> {
    let Some(key) = read_key() else { return deepseek::models::fallback() };
    tauri::async_runtime::spawn_blocking(move || deepseek::models::fetch(&api_base(), &key))
        .await
        .ok()
        .and_then(Result::ok)
        .unwrap_or_else(deepseek::models::fallback)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct Baseline {
    /// The most the account has held since tracking began; a top-up raises it.
    held: f64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Money {
    #[serde(flatten)]
    pub balance: Balance,
    /// What has been spent out of what the account held.
    pub spent: f64,
    /// What the account held when the bar started, in the same currency.
    pub held: f64,
    /// 0 to 1: how much of it is used.
    pub used_fraction: f64,
}

/// The balance left and what has been spent of it. Spending is the fall
/// since the account last held more: DeepSeek has no usage history to ask.
#[tauri::command]
pub async fn deepseek_balance(state: State<'_, AppState>) -> CommandResult<Money> {
    let key = read_key().ok_or_else(|| DesktopError::not_ready("Add your DeepSeek API key first."))?;
    let balance = tauri::async_runtime::spawn_blocking(move || deepseek::balance::fetch(&api_base(), &key))
        .await
        .map_err(|error| DesktopError::io(error.to_string()))?
        .map_err(DesktopError::io)?;
    let stored: Option<Baseline> = state.with_storage(|storage| storage.setting_get(BASELINE_KEY, SETTINGS_SCOPE)).map_err(storage_error)?;
    let held = stored.map_or(balance.total, |baseline| baseline.held.max(balance.total));
    state.with_storage(|storage| storage.setting_set(BASELINE_KEY, SETTINGS_SCOPE, &Baseline { held })).map_err(storage_error)?;
    Ok(Money { spent: deepseek::balance::spent(held, balance.total), used_fraction: deepseek::balance::used_fraction(held, balance.total), held, balance })
}

/// A DeepSeek session: the Claude adapter, pointed at DeepSeek with the
/// key from the keychain. Nothing is sandboxed or restricted beyond what any
/// Claude Code session is; its folder keeps DeepSeek's history apart.
pub(super) fn launch(
    state: &AppState,
    root: &Path,
    record: &WorkspaceRecord,
    model: Option<String>,
    effort: Option<String>,
    resume: Option<String>,
    reserved: SessionId,
) -> CommandResult<(LaunchTarget, AgentLaunch)> {
    let key = read_key().ok_or_else(|| DesktopError::not_ready("Add your DeepSeek API key in Providers first."))?;
    let adapter = state.resolve_provider(Provider::Claude).map_err(|error| DesktopError::not_ready(format!("DeepSeek runs Claude Code's adapter, which is missing: {}", error.message)))?;
    let home = deepseek::deepseek_home(&state.data_dir);
    std::fs::create_dir_all(deepseek::claude_dir(&home)).map_err(|error| DesktopError::io(error.to_string()))?;
    Ok(launch_for(&adapter, key, home, root, record, model, effort, resume, reserved))
}

/// The launch itself, with everything it needs given.
#[allow(clippy::too_many_arguments)]
fn launch_for(
    adapter: &ResolvedProvider,
    key: ApiKey,
    home: PathBuf,
    root: &Path,
    record: &WorkspaceRecord,
    model: Option<String>,
    effort: Option<String>,
    resume: Option<String>,
    reserved: SessionId,
) -> (LaunchTarget, AgentLaunch) {
    // A name from another provider (a team slot changed over) is not DeepSeek's: the quick model stands.
    let model = model.filter(|name| name.starts_with("deepseek")).unwrap_or_else(|| deepseek::FLASH.to_string());
    let mut options = ClaudeLaunchOptions::new(root, adapter.program.clone(), adapter.prefix_args.clone());
    options.reserved = reserved;
    options.permission_mode = permission_for(record);
    options.resume = resume;
    options.deepseek = Some(DeepseekTarget { model, effort, key, home });
    (LaunchTarget::executable(adapter.program.clone()), AgentLaunch::Claude(options))
}

#[cfg(test)]
mod tests {
    use super::*;
    use thingmaker_supervisor::storage::Storage;

    fn adapter() -> ResolvedProvider {
        ResolvedProvider { provider: Provider::Deepseek, program: PathBuf::from("node"), prefix_args: vec!["adapter.js".into()], source: "test" }
    }

    fn record() -> WorkspaceRecord {
        Storage::open_in_memory().unwrap().workspace_upsert("project", "project", "project").unwrap()
    }

    #[test]
    fn a_launch_is_the_claude_adapter_on_deepseek() {
        let key = ApiKey::new("sk-launch-test").unwrap();
        let (target, launch) = launch_for(&adapter(), key, PathBuf::from("/data/deepseek"), Path::new("/project"), &record(), Some("deepseek-v4-pro".into()), Some("max".into()), None, SessionId::reserve());
        assert_eq!(launch.provider(), Provider::Deepseek);
        assert_eq!(target.executable, PathBuf::from("node"));
        let env: std::collections::HashMap<_, _> = launch.environment().into_iter().collect();
        assert_eq!(env["ANTHROPIC_AUTH_TOKEN"], "sk-launch-test");
        assert_eq!(env["ANTHROPIC_MODEL"], "deepseek-v4-pro[1m]");
        assert_eq!(env["CLAUDE_CODE_EFFORT_LEVEL"], "max");
        assert!(!format!("{launch:?}").contains("sk-launch-test"), "the key never prints");
    }

    #[test]
    fn a_model_of_another_provider_becomes_the_quick_one() {
        let key = ApiKey::new("sk-x").unwrap();
        let (_, launch) = launch_for(&adapter(), key, PathBuf::from("/d"), Path::new("/p"), &record(), Some("sonnet".into()), None, None, SessionId::reserve());
        let env: std::collections::HashMap<_, _> = launch.environment().into_iter().collect();
        assert_eq!(env["ANTHROPIC_MODEL"], "deepseek-flash[1m]");
    }
}
