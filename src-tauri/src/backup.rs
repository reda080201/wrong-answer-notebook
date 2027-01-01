use crate::images::{
    images_dir, validate_image_filename, validate_image_header_bytes, validate_image_magic,
    MAX_IMPORT_IMAGE_BYTES,
};
use crate::notebook_store::{
    parse_versioned_entries_value_with_missing_entries_error, NotebookStore,
};
use crate::original_documents::{self, MAX_ORIGINAL_BYTES, ORIGINALS};
use crate::storage::{
    app_dir, data_file, load_entries_raw, load_settings_raw, settings_file, unix_time_string,
    write_bytes_atomic, write_json_atomic, CURRENT_DATA_SCHEMA_VERSION,
};
use crate::WrongAnswerEntry;
use serde::Serialize;
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use uuid::Uuid;
use zip::write::FileOptions;

pub(crate) const MAX_BACKUP_ZIP_BYTES: u64 = 1024 * 1024 * 1024;
const MAX_BACKUP_JSON_BYTES: u64 = 100 * 1024 * 1024;
const MAX_BACKUP_TOTAL_IMAGE_BYTES: u64 = 1024 * 1024 * 1024;
const MAX_BACKUP_ENTRY_COUNT: usize = 10_000;
pub(crate) const PERSISTENT_DATA_FILES: &[&str] = &[
    "entries.json",
    "settings.json",
    "exam-sessions.json",
    "generated-exams.json",
    "ai-study.json",
    "gpt-solution-drafts.json",
    "library-folders.json",
    "import-workspace-draft.json",
    "review-sessions.json",
    "exam-corrections.json",
    "knowledge-graph.json",
    "data-schema.json",
];

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RestoreBackupResult {
    restored: bool,
    warnings: Vec<String>,
}

fn build_backup_meta(included_files: &[String]) -> serde_json::Value {
    serde_json::json!({
        "backupFormat": 2,
        "appVersion": env!("CARGO_PKG_VERSION"),
        "dataSchemaVersion": CURRENT_DATA_SCHEMA_VERSION,
        "createdAt": unix_time_string(),
        "source": "tauri",
        "includedFiles": included_files,
        "includesImages": included_files.iter().any(|name| name.starts_with("images/")),
        "includesImportWorkspaces": included_files.iter().any(|name| name.starts_with("import-workspaces/")),
    })
}

fn collect_workspace_files(
    root: &Path,
    current: &Path,
    output: &mut Vec<(String, PathBuf)>,
) -> Result<(), String> {
    if !current.exists() {
        return Ok(());
    }
    for item in fs::read_dir(current).map_err(|e| e.to_string())? {
        let path = item.map_err(|e| e.to_string())?.path();
        if path.is_dir() {
            collect_workspace_files(root, &path, output)?;
            continue;
        }
        let relative = path.strip_prefix(root).map_err(|e| e.to_string())?;
        let name = Path::new("import-workspaces")
            .join(relative)
            .to_string_lossy()
            .replace('\\', "/");
        output.push((name, path));
    }
    Ok(())
}

#[tauri::command]
pub(crate) fn create_backup_zip(
    app: tauri::AppHandle,
    backup_path: String,
    include_ai_conversations: Option<bool>,
) -> Result<(), String> {
    create_backup_zip_with_options(
        &app,
        Path::new(&backup_path),
        include_ai_conversations.unwrap_or(false),
    )
}

pub(crate) fn create_backup_zip_at(
    app: &tauri::AppHandle,
    backup_path: &Path,
) -> Result<(), String> {
    create_backup_zip_with_options(app, backup_path, false)
}

fn create_backup_zip_with_options(
    app: &tauri::AppHandle,
    backup_path: &Path,
    include_ai_conversations: bool,
) -> Result<(), String> {
    crate::notebook_store::with_shared_storage_lock(&app_dir(app)?, || {
        create_backup_zip_locked(app, backup_path, include_ai_conversations)
    })
}

fn create_backup_zip_locked(
    app: &tauri::AppHandle,
    backup_path: &Path,
    include_ai_conversations: bool,
) -> Result<(), String> {
    crate::exam_submission::ensure_no_pending_exam_submission_journal(
        &app_dir(app)?.join(crate::exam_submission::EXAM_SUBMISSION_JOURNAL_FILE),
    )?;
    let entries = load_entries_raw(app)?;
    let root = app_dir(app)?;
    let mut original_links = Vec::new();
    original_documents::collect_links(
        &serde_json::from_str(&entries).map_err(|e| e.to_string())?,
        &mut original_links,
    )?;
    let settings = load_settings_raw(app)?;
    if entries.len() as u64 > MAX_BACKUP_JSON_BYTES || settings.len() as u64 > MAX_BACKUP_JSON_BYTES
    {
        return Err("백업 데이터 JSON이 허용 용량을 초과했습니다.".into());
    }
    let image_dir = images_dir(app)?;
    let excluded_chat_images = if include_ai_conversations {
        std::collections::HashSet::new()
    } else {
        crate::notebook_store::ai_exclusive_image_filenames(&app_dir(app)?)?
    };
    let mut images: Vec<(String, PathBuf, u64)> = Vec::new();
    let mut total_image_bytes = 0u64;
    if image_dir.exists() {
        for item in fs::read_dir(&image_dir).map_err(|e| e.to_string())? {
            let path = item.map_err(|e| e.to_string())?.path();
            if !path.is_file() {
                continue;
            }
            let Some(filename) = path.file_name().and_then(|name| name.to_str()) else {
                continue;
            };
            if excluded_chat_images.contains(filename) {
                continue;
            }
            if validate_image_filename(filename).is_err() {
                continue;
            }
            let ext = path
                .extension()
                .and_then(|value| value.to_str())
                .ok_or_else(|| format!("{filename} 이미지 확장자를 확인할 수 없습니다."))?;
            validate_image_magic(&path, ext, MAX_IMPORT_IMAGE_BYTES)?;
            let size = fs::metadata(&path).map_err(|e| e.to_string())?.len();
            if size > MAX_IMPORT_IMAGE_BYTES {
                return Err(format!(
                    "{filename} 이미지가 {}MB 제한을 초과했습니다.",
                    MAX_IMPORT_IMAGE_BYTES / 1024 / 1024
                ));
            }
            total_image_bytes = total_image_bytes
                .checked_add(size)
                .ok_or_else(|| "백업 이미지 용량을 계산하지 못했습니다.".to_string())?;
            if total_image_bytes > MAX_BACKUP_TOTAL_IMAGE_BYTES {
                return Err("백업 이미지 전체 용량이 1GB 제한을 초과했습니다.".into());
            }
            images.push((filename.to_string(), path, size));
        }
    }
    if images.len() + 3 > MAX_BACKUP_ENTRY_COUNT {
        return Err("백업에 포함할 파일이 너무 많습니다.".into());
    }

    let parent = backup_path
        .parent()
        .ok_or_else(|| "백업 경로를 확인할 수 없습니다.".to_string())?;
    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    let temp_file = tempfile::NamedTempFile::new_in(parent).map_err(|e| e.to_string())?;
    let temp_path = temp_file.path().to_path_buf();
    let file = temp_file.reopen().map_err(|e| e.to_string())?;
    let mut zip = zip::ZipWriter::new(file);
    let options = FileOptions::default().compression_method(zip::CompressionMethod::Deflated);

    zip.start_file("entries.json", options)
        .map_err(|e| e.to_string())?;
    zip.write_all(entries.as_bytes())
        .map_err(|e| e.to_string())?;

    zip.start_file("settings.json", options)
        .map_err(|e| e.to_string())?;
    zip.write_all(settings.as_bytes())
        .map_err(|e| e.to_string())?;

    let mut included_files = vec![
        "entries.json".to_string(),
        "settings.json".to_string(),
        "backup-meta.json".to_string(),
    ];
    for filename in PERSISTENT_DATA_FILES
        .iter()
        .copied()
        .filter(|name| *name != "entries.json" && *name != "settings.json")
    {
        if filename == "ai-study.json" && !include_ai_conversations {
            continue;
        }
        let path = app_dir(app)?.join(filename);
        let Some(bytes) = crate::notebook_db::read_file(&path)? else {
            continue;
        };
        if bytes.len() as u64 > MAX_BACKUP_JSON_BYTES {
            return Err(format!("{filename} 파일이 백업 허용 용량을 초과했습니다."));
        }
        original_documents::collect_links(
            &serde_json::from_slice(&bytes).map_err(|e| e.to_string())?,
            &mut original_links,
        )?;
        zip.start_file(filename, options)
            .map_err(|e| e.to_string())?;
        zip.write_all(&bytes).map_err(|e| e.to_string())?;
        included_files.push(filename.to_string());
    }

    let workspace_root = app_dir(app)?.join("import-workspaces");
    let mut workspace_files = Vec::new();
    collect_workspace_files(&workspace_root, &workspace_root, &mut workspace_files)?;
    for (archive_name, path) in &workspace_files {
        let size = fs::metadata(path).map_err(|e| e.to_string())?.len();
        if size > MAX_BACKUP_JSON_BYTES {
            return Err(format!(
                "{archive_name} 파일이 백업 허용 용량을 초과했습니다."
            ));
        }
        zip.start_file(archive_name, options)
            .map_err(|e| e.to_string())?;
        let mut source = fs::File::open(path).map_err(|e| e.to_string())?;
        std::io::copy(&mut source, &mut zip).map_err(|e| e.to_string())?;
        included_files.push(archive_name.clone());
    }

    for (filename, _, _) in &images {
        included_files.push(format!("images/{filename}"));
    }

    let mut original_ids = std::collections::HashSet::new();
    let mut original_total = 0u64;
    for doc in &original_links {
        let bytes = original_documents::read(&root, &doc.original_asset_id)?;
        original_documents::check_link(doc, &bytes)?;
        if original_ids.insert(&doc.original_asset_id) {
            original_total += bytes.len() as u64;
            if original_total + total_image_bytes > MAX_BACKUP_ZIP_BYTES
                || included_files.len() >= MAX_BACKUP_ENTRY_COUNT
            {
                return Err(
                    "원본 문서를 포함한 백업 용량 또는 파일 수가 제한을 초과했습니다.".into(),
                );
            }
            let name = format!("{ORIGINALS}/{}", doc.original_asset_id);
            zip.start_file(&name, options).map_err(|e| e.to_string())?;
            zip.write_all(&bytes).map_err(|e| e.to_string())?;
            included_files.push(name);
        }
    }
    let meta = build_backup_meta(&included_files);
    zip.start_file("backup-meta.json", options)
        .map_err(|e| e.to_string())?;
    zip.write_all(
        serde_json::to_string_pretty(&meta)
            .map_err(|e| e.to_string())?
            .as_bytes(),
    )
    .map_err(|e| e.to_string())?;

    for (filename, path, _) in images {
        zip.start_file(format!("images/{filename}"), options)
            .map_err(|e| e.to_string())?;
        let mut image = fs::File::open(&path).map_err(|e| e.to_string())?;
        std::io::copy(&mut image, &mut zip).map_err(|e| e.to_string())?;
    }

    zip.finish().map_err(|e| e.to_string())?;
    if fs::metadata(&temp_path).map_err(|e| e.to_string())?.len() > MAX_BACKUP_ZIP_BYTES {
        let _ = fs::remove_file(&temp_path);
        return Err("완성된 백업 ZIP이 1GB 제한을 초과했습니다.".into());
    }
    temp_file
        .persist(backup_path)
        .map_err(|error| error.error.to_string())?;
    Ok(())
}

fn prune_auto_backups(backup_dir: &Path) -> Result<(), String> {
    let mut backups = Vec::new();
    for item in fs::read_dir(backup_dir).map_err(|error| error.to_string())? {
        let item = item.map_err(|error| error.to_string())?;
        if !item
            .file_type()
            .map_err(|error| error.to_string())?
            .is_file()
        {
            continue;
        }
        let name = item.file_name();
        let Some(timestamp) = name
            .to_str()
            .and_then(|name| name.strip_prefix("auto-backup-"))
            .and_then(|name| name.strip_suffix(".zip"))
            .and_then(|stamp| {
                stamp
                    .parse::<u64>()
                    .ok()
                    .filter(|time| time.to_string() == stamp)
            })
        else {
            continue;
        };
        backups.push((timestamp, item.path()));
    }
    backups.sort_unstable_by_key(|(timestamp, _)| *timestamp);
    let excess = backups.len().saturating_sub(10);
    for (_, path) in backups.into_iter().take(excess) {
        match fs::remove_file(path) {
            Ok(()) => {}
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => return Err(error.to_string()),
        }
    }
    Ok(())
}

#[tauri::command]
pub(crate) fn create_auto_backup(app: tauri::AppHandle) -> Result<String, String> {
    let backup_dir = app_dir(&app)?.join("backups");
    fs::create_dir_all(&backup_dir).map_err(|e| e.to_string())?;
    let backup_path = backup_dir.join(format!("auto-backup-{}.zip", unix_time_string()));
    create_backup_zip_at(&app, &backup_path)?;

    prune_auto_backups(&backup_dir)?;

    Ok(backup_path.to_string_lossy().to_string())
}

#[tauri::command]
pub(crate) fn create_pre_update_backup(
    app: tauri::AppHandle,
    from_version: String,
    to_version: String,
) -> Result<String, String> {
    let backup_dir = app_dir(&app)?.join("backups");
    fs::create_dir_all(&backup_dir).map_err(|e| e.to_string())?;
    let path = backup_dir.join(format!(
        "pre-update-{from_version}-to-{to_version}-{}.zip",
        unix_time_string()
    ));
    create_backup_zip_at(&app, &path)?;
    let mut backups: Vec<PathBuf> = fs::read_dir(&backup_dir)
        .map_err(|e| e.to_string())?
        .filter_map(|item| item.ok().map(|entry| entry.path()))
        .filter(|item| {
            item.file_name()
                .and_then(|name| name.to_str())
                .is_some_and(|name| name.starts_with("pre-update-") && name.ends_with(".zip"))
        })
        .collect();
    backups.sort();
    while backups.len() > 3 {
        if let Some(oldest) = backups.first().cloned() {
            fs::remove_file(oldest).map_err(|e| e.to_string())?;
            backups.remove(0);
        }
    }
    Ok(path.to_string_lossy().to_string())
}

fn remove_restore_path(path: &Path) -> Result<(), String> {
    if path.is_dir() {
        fs::remove_dir_all(path).map_err(|e| e.to_string())
    } else if path.exists() {
        fs::remove_file(path).map_err(|e| e.to_string())
    } else {
        Ok(())
    }
}

fn validate_optional_store_json(name: &str, bytes: &[u8]) -> Result<(), String> {
    let value: serde_json::Value = serde_json::from_slice(bytes)
        .map_err(|error| format!("백업의 {name} JSON이 올바르지 않습니다: {error}"))?;
    match name {
        "ai-study.json" => crate::ai::validate_ai_study_store(&value),
        "exam-sessions.json"
        | "generated-exams.json"
        | "gpt-solution-drafts.json"
        | "library-folders.json"
        | "review-sessions.json"
        | "exam-corrections.json"
            if !value.is_array() =>
        {
            Err(format!(
                "백업의 {name} 형식이 올바르지 않습니다. 배열이어야 합니다."
            ))
        }
        "exam-sessions.json"
        | "generated-exams.json"
        | "gpt-solution-drafts.json"
        | "library-folders.json"
        | "review-sessions.json"
        | "exam-corrections.json" => crate::validate_persistent_store_value(name, &value)
            .map_err(|error| format!("백업의 {name} 형식이 올바르지 않습니다: {error}")),
        "knowledge-graph.json" => crate::validate_knowledge_graph_value(&value).map_err(|error| {
            format!("백업의 knowledge-graph.json 형식이 올바르지 않습니다: {error}")
        }),
        "import-workspace-draft.json" if !value.is_object() => {
            Err("백업의 가져오기 작업실 초안은 객체여야 합니다.".into())
        }
        "data-schema.json" => {
            if value
                .get("schemaVersion")
                .and_then(serde_json::Value::as_u64)
                != Some(CURRENT_DATA_SCHEMA_VERSION as u64)
            {
                return Err("백업의 데이터 스키마 버전이 지원되지 않습니다.".into());
            }
            Ok(())
        }
        _ => Ok(()),
    }
}

#[derive(Clone, Copy)]
enum RestorePhase {
    MovingOriginals,
    Committing,
}

fn rollback_restore_paths_with_targets(
    moved: &[(PathBuf, PathBuf)],
    managed_targets: &[PathBuf],
    phase: RestorePhase,
) -> Result<(), String> {
    // Only the commit phase can have created replacement targets.
    if matches!(phase, RestorePhase::Committing) {
        for target in managed_targets.iter().rev() {
            remove_restore_path(target)?;
        }
    }
    for (original, backup) in moved.iter().rev() {
        if backup.exists() {
            if let Some(parent) = original.parent() {
                fs::create_dir_all(parent).map_err(|error| error.to_string())?;
            }
            fs::rename(backup, original).map_err(|error| error.to_string())?;
        }
    }
    Ok(())
}

fn rollback_restore_failure(
    error: String,
    moved: &[(PathBuf, PathBuf)],
    managed_targets: &[PathBuf],
    phase: RestorePhase,
    rollback_dir: &Path,
) -> String {
    match rollback_restore_paths_with_targets(moved, managed_targets, phase) {
        Err(rollback) => format!(
            "{error} Restore rollback failed: {rollback}. Recovery files preserved at: {}",
            rollback_dir.display()
        ),
        Ok(()) => match fs::remove_dir_all(rollback_dir) {
            Ok(()) => error,
            Err(cleanup) => format!(
                "{error} Rollback completed, but recovery directory cleanup failed: {cleanup}. Location: {}",
                rollback_dir.display()
            ),
        },
    }
}

#[tauri::command]
pub(crate) fn restore_backup_zip(
    app: tauri::AppHandle,
    store: tauri::State<'_, Arc<NotebookStore>>,
    backup_path: String,
) -> Result<RestoreBackupResult, String> {
    store.with_write_lock(|| restore_backup_zip_locked(app, &store, backup_path))
}

fn restore_backup_zip_locked(
    app: tauri::AppHandle,
    store: &NotebookStore,
    backup_path: String,
) -> Result<RestoreBackupResult, String> {
    let backup_metadata = fs::metadata(&backup_path).map_err(|e| e.to_string())?;
    if backup_metadata.len() > MAX_BACKUP_ZIP_BYTES {
        return Err(format!(
            "백업 ZIP 파일이 너무 큽니다. {}MB 이하만 복원할 수 있습니다.",
            MAX_BACKUP_ZIP_BYTES / 1024 / 1024
        ));
    }
    let file = fs::File::open(&backup_path).map_err(|e| e.to_string())?;
    let mut archive = zip::ZipArchive::new(file).map_err(|e| e.to_string())?;
    if archive.len() > MAX_BACKUP_ENTRY_COUNT {
        return Err("백업 ZIP 안의 파일이 너무 많습니다.".into());
    }
    let app_dir = app_dir(&app)?;
    crate::exam_submission::reconcile_locked(
        store,
        &app_dir.join("exam-sessions.json"),
        &app_dir.join(crate::exam_submission::EXAM_SUBMISSION_JOURNAL_FILE),
    )?;
    let image_dir = images_dir(&app)?;
    let sqlite = crate::notebook_db::active(&app_dir);
    let mut restored_entries: Option<Vec<WrongAnswerEntry>> = None;
    let mut settings_json: Option<serde_json::Value> = None;
    let mut optional_files: Vec<(String, Vec<u8>)> = Vec::new();
    let mut images: Vec<(String, Vec<u8>)> = Vec::new();
    let mut workspace_files: Vec<(String, Vec<u8>)> = Vec::new();
    let mut originals = std::collections::HashMap::<String, Vec<u8>>::new();
    let mut original_total = 0u64;
    let mut total_image_bytes = 0u64;

    for index in 0..archive.len() {
        let mut file = archive.by_index(index).map_err(|e| e.to_string())?;
        let name = file.name().to_string();
        if name == "entries.json" || name == "settings.json" {
            if file.size() > MAX_BACKUP_JSON_BYTES {
                return Err(format!("{name} 파일이 너무 큽니다."));
            }
            let mut content = String::new();
            file.read_to_string(&mut content)
                .map_err(|e| e.to_string())?;
            let value: serde_json::Value =
                serde_json::from_str(&content).map_err(|e| e.to_string())?;
            if name == "entries.json" {
                restored_entries = Some(parse_versioned_entries_value_with_missing_entries_error(
                    value,
                    "저장 데이터 entries를 확인할 수 없습니다.",
                )?);
            } else {
                settings_json = Some(value);
            }
        } else if PERSISTENT_DATA_FILES.contains(&name.as_str()) {
            if file.size() > MAX_BACKUP_JSON_BYTES {
                return Err(format!("{name} 파일이 너무 큽니다."));
            }
            let mut bytes = Vec::new();
            file.read_to_end(&mut bytes).map_err(|e| e.to_string())?;
            validate_optional_store_json(&name, &bytes)?;
            optional_files.push((name, bytes));
        } else if let Some(id) = name.strip_prefix(&format!("{ORIGINALS}/")) {
            if file.size() > MAX_ORIGINAL_BYTES as u64 || originals.contains_key(id) {
                return Err("백업의 원본 문서 크기 또는 중복을 확인하세요.".into());
            }
            let mut bytes = Vec::new();
            (&mut file)
                .take(MAX_ORIGINAL_BYTES as u64 + 1)
                .read_to_end(&mut bytes)
                .map_err(|e| e.to_string())?;
            original_documents::check_bytes(id, &bytes)?;
            original_total += bytes.len() as u64;
            if original_total > MAX_BACKUP_ZIP_BYTES {
                return Err("백업의 원본 문서 합계가 너무 큽니다.".into());
            }
            originals.insert(id.to_owned(), bytes);
        } else if let Some(filename) = name.strip_prefix("images/") {
            if filename.contains('/') || filename.is_empty() {
                continue;
            }
            validate_image_filename(filename)?;
            if file.size() > MAX_IMPORT_IMAGE_BYTES {
                return Err(format!(
                    "{filename} 이미지가 {}MB 제한을 초과했습니다.",
                    MAX_IMPORT_IMAGE_BYTES / 1024 / 1024
                ));
            }
            total_image_bytes = total_image_bytes
                .checked_add(file.size())
                .ok_or_else(|| "백업 이미지 용량을 계산하지 못했습니다.".to_string())?;
            if total_image_bytes > MAX_BACKUP_TOTAL_IMAGE_BYTES {
                return Err("백업 ZIP 안의 이미지 전체 용량이 너무 큽니다.".into());
            }
            let mut bytes = Vec::new();
            file.read_to_end(&mut bytes).map_err(|e| e.to_string())?;
            let ext = Path::new(filename)
                .extension()
                .and_then(|e| e.to_str())
                .ok_or_else(|| "이미지 확장자를 확인할 수 없습니다.".to_string())?;
            validate_image_header_bytes(&bytes, ext)?;
            images.push((filename.to_string(), bytes));
        } else if let Some(relative) = name.strip_prefix("import-workspaces/") {
            if relative.is_empty()
                || relative.contains("..")
                || Path::new(relative).is_absolute()
                || relative.contains('\\')
            {
                return Err("백업 작업실 경로가 올바르지 않습니다.".into());
            }
            if file.size() > MAX_BACKUP_JSON_BYTES {
                return Err(format!("{name} 파일이 너무 큽니다."));
            }
            let mut bytes = Vec::new();
            file.read_to_end(&mut bytes).map_err(|e| e.to_string())?;
            if relative.ends_with(".json") {
                serde_json::from_slice::<serde_json::Value>(&bytes)
                    .map_err(|e| format!("백업 작업실 JSON이 올바르지 않습니다: {e}"))?;
            }
            workspace_files.push((relative.to_string(), bytes));
        }
    }

    let restore_ai = optional_files
        .iter()
        .any(|(name, _)| name == "ai-study.json");
    if !restore_ai {
        let chat_path = app_dir.join("ai-study.json");
        if let Some(bytes) = crate::notebook_db::read_file(&chat_path)? {
            let value: serde_json::Value =
                serde_json::from_slice(&bytes).map_err(|e| e.to_string())?;
            crate::ai::validate_ai_study_store(&value)?;
            for filename in crate::image_references::ai_study_image_filenames(&value) {
                let path = image_dir.join(&filename);
                if matches!(fs::symlink_metadata(&path), Err(error) if error.kind() == std::io::ErrorKind::NotFound)
                    && images.iter().any(|(name, _)| *name == filename)
                {
                    continue;
                }
                let canonical_root = image_dir.canonicalize().map_err(|e| e.to_string())?;
                let canonical_path = path.canonicalize().map_err(|e| e.to_string())?;
                let metadata = fs::symlink_metadata(&path).map_err(|e| e.to_string())?;
                #[cfg(windows)]
                {
                    use std::os::windows::fs::MetadataExt;
                    if metadata.file_attributes() & 0x400 != 0 {
                        return Err("AI 대화 이미지의 reparse 경로는 허용하지 않습니다.".into());
                    }
                }
                if !canonical_root.starts_with(app_dir.canonicalize().map_err(|e| e.to_string())?)
                    || !canonical_path.starts_with(&canonical_root)
                    || !metadata.is_file()
                    || metadata.file_type().is_symlink()
                {
                    return Err("AI 대화 이미지 경로를 안전하게 확인하지 못했습니다.".into());
                }
                let mut bytes = Vec::new();
                fs::File::open(&canonical_path)
                    .map_err(|e| e.to_string())?
                    .take(MAX_IMPORT_IMAGE_BYTES + 1)
                    .read_to_end(&mut bytes)
                    .map_err(|e| e.to_string())?;
                if bytes.len() as u64 > MAX_IMPORT_IMAGE_BYTES {
                    return Err("AI 대화 이미지가 복원 한도를 넘습니다.".into());
                }
                if let Some((_, incoming)) = images.iter().find(|(name, _)| *name == filename) {
                    if incoming != &bytes {
                        return Err(format!("AI 대화 이미지 {filename}이 백업과 충돌합니다."));
                    }
                } else {
                    images.push((filename, bytes));
                }
            }
        }
    }
    let restored_entries =
        restored_entries.ok_or_else(|| "백업 ZIP에 entries.json이 없습니다.".to_string())?;
    if original_total + total_image_bytes > MAX_BACKUP_ZIP_BYTES {
        return Err("백업의 원본 문서와 이미지 합계가 너무 큽니다.".into());
    }
    let mut original_links = Vec::new();
    original_documents::collect_links(
        &serde_json::to_value(&restored_entries).map_err(|e| e.to_string())?,
        &mut original_links,
    )?;
    for (_, bytes) in &optional_files {
        original_documents::collect_links(
            &serde_json::from_slice(bytes).map_err(|e| e.to_string())?,
            &mut original_links,
        )?;
    }
    for doc in &original_links {
        let bytes = originals
            .get(&doc.original_asset_id)
            .ok_or_else(|| "백업에 참조된 원본 문서가 없습니다.".to_string())?;
        original_documents::check_link(doc, bytes)?;
    }
    // Write immutable bytes before publishing any references. Other live or Undo
    // references can still use the previous assets. A failed restore adds no links.
    for (id, bytes) in &originals {
        original_documents::put(&app_dir, id, bytes)?;
    }
    let mut managed_targets = vec![
        data_file(&app)?,
        settings_file(&app)?,
        app_dir.join("exam-sessions.json"),
        app_dir.join("generated-exams.json"),
        app_dir.join("gpt-solution-drafts.json"),
        app_dir.join("library-folders.json"),
        app_dir.join("import-workspace-draft.json"),
        app_dir.join("review-sessions.json"),
        app_dir.join("exam-corrections.json"),
        app_dir.join("data-schema.json"),
        image_dir.clone(),
        app_dir.join("import-workspaces"),
    ];
    if restore_ai && !sqlite {
        managed_targets.push(app_dir.join("ai-study.json"));
    }
    if sqlite {
        managed_targets.retain(|path| {
            path.file_name()
                .and_then(|name| name.to_str())
                .and_then(crate::notebook_catalog::Document::for_filename)
                .is_none()
        });
    }
    let rollback_dir = app_dir.join(format!(".restore-rollback-{}", Uuid::new_v4()));
    fs::create_dir_all(&rollback_dir).map_err(|e| e.to_string())?;
    let mut moved: Vec<(PathBuf, PathBuf)> = Vec::new();
    let mut move_target = |target: PathBuf, label: &str| -> Result<(), String> {
        if !target.exists() {
            return Ok(());
        }
        let backup = rollback_dir.join(label);
        fs::rename(&target, &backup).map_err(|e| e.to_string())?;
        moved.push((target, backup));
        Ok(())
    };
    let move_result = (|| -> Result<(), String> {
        if !sqlite {
            move_target(data_file(&app)?, "entries.json")?;
        }
        move_target(settings_file(&app)?, "settings.json")?;
        for name in PERSISTENT_DATA_FILES
            .iter()
            .copied()
            .filter(|name| *name != "entries.json" && *name != "settings.json")
        {
            if name == "ai-study.json" && (sqlite || !restore_ai) {
                continue;
            }
            if sqlite && crate::notebook_catalog::Document::for_filename(name).is_some() {
                continue;
            }
            move_target(
                app_dir.join(name),
                &format!("optional-{}", name.replace('/', "_")),
            )?;
        }
        // Replace managed directories even when the backup contains no files;
        // otherwise stale images/workspaces survive a restore.
        move_target(image_dir.clone(), "images")?;
        move_target(app_dir.join("import-workspaces"), "import-workspaces")?;
        Ok(())
    })();
    #[allow(clippy::drop_non_drop)]
    drop(move_target);
    if let Err(error) = move_result {
        return Err(rollback_restore_failure(
            error,
            &moved,
            &managed_targets,
            RestorePhase::MovingOriginals,
            &rollback_dir,
        ));
    }

    let commit_result = (|| -> Result<(), String> {
        if !sqlite {
            store.write_entries_locked(&restored_entries)?;
        }
        if let Some(settings_json) = settings_json {
            write_json_atomic(&settings_file(&app)?, &settings_json)?;
        }
        for (name, bytes) in &optional_files {
            if sqlite
                && (name == "ai-study.json"
                    || crate::notebook_catalog::Document::for_filename(name).is_some())
            {
                continue;
            }
            write_bytes_atomic(&app_dir.join(name), bytes)?;
        }
        for (filename, bytes) in &images {
            write_bytes_atomic(&image_dir.join(filename), bytes)?;
        }
        for (relative, bytes) in &workspace_files {
            write_bytes_atomic(&app_dir.join("import-workspaces").join(relative), bytes)?;
        }
        fs::create_dir_all(&image_dir).map_err(|e| e.to_string())?;
        fs::create_dir_all(app_dir.join("import-workspaces")).map_err(|e| e.to_string())?;
        if sqlite {
            use crate::{
                notebook_catalog::Document, notebook_db, notebook_store::entries_document_bytes,
            };
            let entries_bytes = entries_document_bytes(&restored_entries)?;
            let optional = |document: Document| {
                optional_files
                    .iter()
                    .find(|(name, _)| name == document.filename())
                    .map_or(&b"[]"[..], |(_, bytes)| bytes.as_slice())
            };
            notebook_db::restore_with_ai(
                &app_dir,
                [
                    (Document::Entries, entries_bytes.as_slice()),
                    (Document::Sessions, optional(Document::Sessions)),
                    (Document::Generated, optional(Document::Generated)),
                ],
                optional_files
                    .iter()
                    .find(|(name, _)| name == "ai-study.json")
                    .map(|(_, bytes)| bytes.as_slice()),
            )?;
        }
        Ok(())
    })();
    if let Err(error) = commit_result {
        return Err(rollback_restore_failure(
            error,
            &moved,
            &managed_targets,
            RestorePhase::Committing,
            &rollback_dir,
        ));
    }
    // Data has already been restored successfully. Cleanup failure must not
    // report a false restore failure or trigger a second restore attempt.
    let mut warnings = Vec::new();
    if let Err(error) = fs::remove_dir_all(&rollback_dir) {
        warnings.push(format!("복원 임시 디렉터리를 정리하지 못했습니다: {error}"));
    }
    Ok(RestoreBackupResult {
        restored: true,
        warnings,
    })
}

#[cfg(test)]
mod tests {
    use super::{
        build_backup_meta, rollback_restore_failure, rollback_restore_paths_with_targets,
        validate_optional_store_json, RestorePhase, PERSISTENT_DATA_FILES,
    };

    #[test]
    fn prunes_only_automatic_backups_in_timestamp_order() {
        let folder = tempfile::tempdir().unwrap();
        for timestamp in 9..=19 {
            std::fs::write(
                folder.path().join(format!("auto-backup-{timestamp}.zip")),
                [],
            )
            .unwrap();
        }
        for name in [
            "0-manual.zip",
            "pre-update-1-to-2-8.zip",
            "auto-backup-manual.zip",
        ] {
            std::fs::write(folder.path().join(name), []).unwrap();
        }
        super::prune_auto_backups(folder.path()).unwrap();
        assert!(!folder.path().join("auto-backup-9.zip").exists());
        for name in [
            "auto-backup-10.zip",
            "0-manual.zip",
            "pre-update-1-to-2-8.zip",
            "auto-backup-manual.zip",
        ] {
            assert!(folder.path().join(name).exists(), "{name}");
        }
    }

    #[test]
    fn validates_optional_json_store_shapes() {
        assert!(validate_optional_store_json("exam-sessions.json", br#"[]"#).is_ok());
        assert!(validate_optional_store_json("generated-exams.json", br#"[]"#).is_ok());
        assert!(validate_optional_store_json("gpt-solution-drafts.json", br#"[]"#).is_ok());
        assert!(validate_optional_store_json("library-folders.json", br#"[]"#).is_ok());
        assert!(validate_optional_store_json("review-sessions.json", br#"[]"#).is_ok());
        assert!(validate_optional_store_json("exam-sessions.json", br#"{}"#).is_err());
        assert!(validate_optional_store_json("generated-exams.json", b"{").is_err());
        assert!(validate_optional_store_json("gpt-solution-drafts.json", b"{}").is_err());
        assert!(validate_optional_store_json("library-folders.json", b"{}").is_err());
        assert!(validate_optional_store_json("review-sessions.json", b"{}").is_err());
        assert!(validate_optional_store_json("exam-sessions.json", br#"[{}]"#).is_err());
        assert!(validate_optional_store_json("generated-exams.json", br#"[{}]"#).is_err());
        assert!(validate_optional_store_json("gpt-solution-drafts.json", br#"[{}]"#).is_err());
        assert!(validate_optional_store_json("library-folders.json", br#"[{}]"#).is_err());
        assert!(validate_optional_store_json(
            "library-folders.json",
            br#"[{"id":"a","name":"A","sortOrder":0,"createdAt":"a","updatedAt":"a","parentId":"a"}]"#,
        ).is_err());
        assert!(
            validate_optional_store_json("data-schema.json", br#"{"schemaVersion":1}"#).is_ok()
        );
        assert!(
            validate_optional_store_json("data-schema.json", br#"{"schemaVersion":2}"#).is_err()
        );
    }

    #[test]
    fn rollback_removes_targets_created_by_failed_restore() {
        let directory = tempfile::tempdir().expect("temp directory");
        let entries = directory.path().join("entries.json");
        let rollback = directory.path().join("rollback-entries.json");
        let generated = directory.path().join("generated-exams.json");
        let images = directory.path().join("images");
        std::fs::write(&rollback, b"before").expect("seed rollback file");
        std::fs::write(&entries, b"restored").expect("seed restored file");
        std::fs::write(&generated, b"[]").expect("seed new optional store");
        std::fs::create_dir_all(&images).expect("create images");
        std::fs::write(images.join("new.png"), b"image").expect("seed image");

        rollback_restore_paths_with_targets(
            &[(entries.clone(), rollback)],
            &[entries.clone(), generated.clone(), images.clone()],
            RestorePhase::Committing,
        )
        .expect("rollback");

        assert_eq!(
            std::fs::read(&entries).expect("restored original"),
            b"before"
        );
        assert!(!generated.exists());
        assert!(!images.exists());
    }

    #[test]
    fn move_failure_preserves_unmoved_originals_and_images() {
        let directory = tempfile::tempdir().expect("temp directory");
        let root = directory.path();
        let rollback_dir = root.join("rollback");
        std::fs::create_dir(&rollback_dir).expect("recovery directory");
        let entries = root.join("entries.json");
        let settings = root.join("settings.json");
        let exam = root.join("exam-sessions.json");
        let images = root.join("images");
        std::fs::write(&entries, b"original entries").expect("entries");
        std::fs::write(&settings, b"original settings").expect("settings");
        std::fs::write(&exam, b"original exam").expect("exam");
        std::fs::create_dir(&images).expect("images");
        std::fs::write(images.join("original.png"), b"original image").expect("image");
        let saved_entries = rollback_dir.join("entries.json");
        std::fs::rename(&entries, &saved_entries).expect("first move");
        // A missing destination parent fails the second move on every platform.
        let error = std::fs::rename(&settings, rollback_dir.join("missing/settings.json"))
            .expect_err("second move must fail");
        let message = rollback_restore_failure(
            error.to_string(),
            &[(entries.clone(), saved_entries)],
            &[
                entries.clone(),
                settings.clone(),
                exam.clone(),
                images.clone(),
            ],
            RestorePhase::MovingOriginals,
            &rollback_dir,
        );
        assert_eq!(message, error.to_string());
        assert_eq!(std::fs::read(entries).unwrap(), b"original entries");
        assert_eq!(std::fs::read(settings).unwrap(), b"original settings");
        assert_eq!(std::fs::read(exam).unwrap(), b"original exam");
        assert_eq!(
            std::fs::read(images.join("original.png")).unwrap(),
            b"original image"
        );
        assert!(!rollback_dir.exists());
    }

    #[test]
    fn rollback_failure_preserves_recovery_directory_in_both_phases() {
        for phase in [RestorePhase::MovingOriginals, RestorePhase::Committing] {
            let directory = tempfile::tempdir().expect("temp directory");
            let root = directory.path();
            let rollback_dir = root.join("rollback");
            std::fs::create_dir(&rollback_dir).expect("recovery directory");
            let saved_entries = rollback_dir.join("entries.json");
            std::fs::write(&saved_entries, b"recoverable original").expect("original");
            let blocked_parent = root.join("blocked");
            std::fs::write(&blocked_parent, b"not a directory").expect("block parent");
            let original = blocked_parent.join("entries.json");
            let generated = root.join("generated-exams.json");
            std::fs::write(&generated, b"replacement").expect("replacement");
            let message = rollback_restore_failure(
                "injected restore failure".into(),
                &[(original, saved_entries.clone())],
                std::slice::from_ref(&generated),
                phase,
                &rollback_dir,
            );
            assert!(message.contains("injected restore failure"));
            assert!(message.contains("Restore rollback failed"));
            assert!(message.contains(rollback_dir.to_string_lossy().as_ref()));
            assert!(rollback_dir.is_dir());
            assert_eq!(
                std::fs::read(saved_entries).unwrap(),
                b"recoverable original"
            );
            assert_eq!(std::fs::read(blocked_parent).unwrap(), b"not a directory");
            assert_eq!(
                generated.exists(),
                matches!(phase, RestorePhase::MovingOriginals)
            );
        }
    }

    #[test]
    fn backup_meta_matches_planned_archive_entries() {
        let files = vec![
            "entries.json".to_string(),
            "settings.json".to_string(),
            "images/diagram.png".to_string(),
            "import-workspaces/session/workspace.json".to_string(),
            "backup-meta.json".to_string(),
        ];
        let meta = build_backup_meta(&files);
        assert_eq!(
            meta.get("includedFiles")
                .and_then(serde_json::Value::as_array)
                .map(Vec::len),
            Some(files.len())
        );
        assert_eq!(
            meta.get("includesImages")
                .and_then(serde_json::Value::as_bool),
            Some(true)
        );
        assert_eq!(
            meta.get("includesImportWorkspaces")
                .and_then(serde_json::Value::as_bool),
            Some(true)
        );
    }

    #[test]
    fn review_sessions_are_in_the_persistent_backup_set() {
        assert!(PERSISTENT_DATA_FILES.contains(&"review-sessions.json"));
        assert!(!PERSISTENT_DATA_FILES.contains(&"pending-deletions.json"));
    }

    #[test]
    fn knowledge_graph_is_an_object_store_in_the_persistent_backup_set() {
        assert!(PERSISTENT_DATA_FILES.contains(&"knowledge-graph.json"));
        assert!(validate_optional_store_json(
            "knowledge-graph.json",
            br#"{"entities":[],"relations":[],"questionLinks":[]}"#
        )
        .is_ok());
        assert!(validate_optional_store_json("knowledge-graph.json", br#"[]"#).is_err());
    }
}
