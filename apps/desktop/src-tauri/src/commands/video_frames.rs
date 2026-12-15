//! Frames taken from a dropped video, kept in the project the conversation
//! belongs to: `<project>/.thingmaker/video/<video>/`. The folder ignores
//! itself in git and is the only place written; deleting it deletes them all.
use super::{CommandResult, storage_error};
use crate::state::AppState;
use serde::Serialize;
use std::path::{Path, PathBuf};
use tauri::{
    State,
    ipc::{InvokeBody, Request},
};
use thingmaker_supervisor::DesktopError;

const FOLDER: [&str; 2] = [".thingmaker", "video"];
const MAX_FILE_BYTES: usize = 8 * 1024 * 1024;
const MAX_NAME: usize = 96;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Usage {
    pub files: u64,
    pub bytes: u64,
}

fn project_root(state: &AppState, workspace_id: &str) -> CommandResult<PathBuf> {
    let record = state
        .with_storage(|s| s.workspace_get(workspace_id))
        .map_err(storage_error)?
        .ok_or_else(|| DesktopError::not_ready("Workspace not found"))?;
    Ok(PathBuf::from(record.canonical_root))
}

fn video_dir(root: &Path) -> PathBuf {
    FOLDER
        .iter()
        .fold(root.to_path_buf(), |path, part| path.join(part))
}

/// One plain name: letters, digits, dot, dash, underscore and space; nothing that climbs or hides.
fn plain_name(name: &str, what: &str) -> CommandResult<()> {
    let ok = !name.is_empty()
        && name.len() <= MAX_NAME
        && !name.starts_with('.')
        && !name.ends_with(' ')
        && !name.contains("..")
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_' | ' '));
    if ok {
        Ok(())
    } else {
        Err(DesktopError::unsupported(format!("Invalid {what} name")))
    }
}

fn header(request: &Request<'_>, name: &str) -> CommandResult<String> {
    request
        .headers()
        .get(name)
        .and_then(|value| value.to_str().ok())
        .map(str::to_owned)
        .ok_or_else(|| DesktopError::io(format!("missing {name}")))
}

fn is_link(path: &Path) -> bool {
    std::fs::symlink_metadata(path)
        .map(|m| m.file_type().is_symlink())
        .unwrap_or(false)
}

/// Writes one file of a video's folder; the body is the file's bytes.
#[tauri::command]
pub async fn video_frames_save(
    request: Request<'_>,
    state: State<'_, AppState>,
) -> CommandResult<()> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err(DesktopError::io("expected raw file bytes"));
    };
    if bytes.len() > MAX_FILE_BYTES {
        return Err(DesktopError::limit_exceeded("file is too large"));
    }
    let folder = header(&request, "x-folder")?;
    let file = header(&request, "x-file")?;
    plain_name(&folder, "folder")?;
    plain_name(&file, "file")?;
    if !(file.ends_with(".jpg") || file.ends_with(".txt")) {
        return Err(DesktopError::unsupported(
            "Only .jpg and .txt files are kept",
        ));
    }
    let root = project_root(&state, &header(&request, "x-workspace-id")?)?;
    let bytes = bytes.clone();
    tauri::async_runtime::spawn_blocking(move || save(&root, &folder, &file, &bytes))
        .await
        .map_err(|e| DesktopError::io(e.to_string()))?
}

fn save(root: &Path, folder: &str, file: &str, bytes: &[u8]) -> CommandResult<()> {
    let io = |e: std::io::Error| DesktopError::io(e.to_string());
    let base = video_dir(root);
    let dir = base.join(folder);
    // Neither the project folder nor ours may be a link that leads elsewhere.
    for link in [root.join(FOLDER[0]), base.clone(), dir.clone()] {
        if is_link(&link) {
            return Err(DesktopError::unsupported(
                "The video folder cannot be a link",
            ));
        }
    }
    std::fs::create_dir_all(&dir).map_err(io)?;
    let canonical = dir.canonicalize().map_err(io)?;
    if !canonical.starts_with(root.canonicalize().map_err(io)?) {
        return Err(DesktopError::unsupported(
            "The video folder is outside the project",
        ));
    }
    let ignore = base.join(".gitignore");
    if !ignore.exists() {
        std::fs::write(&ignore, "*\n").map_err(io)?;
    }
    std::fs::write(canonical.join(file), bytes).map_err(io)
}

fn measure(dir: &Path) -> Usage {
    let mut usage = Usage { files: 0, bytes: 0 };
    let mut pending = vec![dir.to_path_buf()];
    while let Some(next) = pending.pop() {
        let Ok(entries) = std::fs::read_dir(&next) else {
            continue;
        };
        for entry in entries.flatten() {
            let Ok(kind) = entry.file_type() else {
                continue;
            };
            if kind.is_dir() {
                pending.push(entry.path());
            } else if kind.is_file() {
                usage.files += 1;
                usage.bytes += entry.metadata().map(|m| m.len()).unwrap_or(0);
            }
        }
    }
    usage
}

/// How much the video folder of a project holds.
#[tauri::command]
pub async fn video_frames_usage(
    workspace_id: String,
    state: State<'_, AppState>,
) -> CommandResult<Usage> {
    let root = project_root(&state, &workspace_id)?;
    tauri::async_runtime::spawn_blocking(move || measure(&video_dir(&root)))
        .await
        .map_err(|e| DesktopError::io(e.to_string()))
}

/// Deletes every video folder of a project.
#[tauri::command]
pub async fn video_frames_clear(
    workspace_id: String,
    state: State<'_, AppState>,
) -> CommandResult<()> {
    let root = project_root(&state, &workspace_id)?;
    tauri::async_runtime::spawn_blocking(move || clear(&root))
        .await
        .map_err(|e| DesktopError::io(e.to_string()))?
}

fn clear(root: &Path) -> CommandResult<()> {
    let base = video_dir(root);
    if is_link(&root.join(FOLDER[0])) || is_link(&base) {
        return Err(DesktopError::unsupported(
            "The video folder cannot be a link",
        ));
    }
    match std::fs::remove_dir_all(&base) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(DesktopError::io(e.to_string())),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_cannot_climb_or_hide() {
        for bad in [
            "", ".hidden", "a/b", "a\\b", "..", "a..b", "trail ", "ñ", "a:b",
        ] {
            assert!(plain_name(bad, "x").is_err(), "{bad}");
        }
        for good in ["my video-1", "frame-0001-00-02.jpg", "clip_2.v1"] {
            assert!(plain_name(good, "x").is_ok(), "{good}");
        }
    }

    #[test]
    fn save_measure_and_clear_stay_inside_the_project() {
        let project = tempfile::tempdir().unwrap();
        let root = project.path().canonicalize().unwrap();
        save(&root, "clip", "frame-0001-00-00.jpg", &[1, 2, 3]).unwrap();
        save(&root, "clip", "index.txt", b"hi").unwrap();
        assert_eq!(
            std::fs::read_to_string(video_dir(&root).join(".gitignore")).unwrap(),
            "*\n"
        );
        let usage = measure(&video_dir(&root));
        assert_eq!((usage.files, usage.bytes), (3, 3 + 2 + 2));
        clear(&root).unwrap();
        assert!(!video_dir(&root).exists());
        clear(&root).unwrap();
    }
}
