//! Single-owner persistence layer for the notebook data file.
//!
//! Tauri commands and the local MCP bridge both read through this type.  The
//! bridge deliberately receives only its read APIs; mutations stay in the
//! desktop application commands.

use crate::WrongAnswerEntry;
use crate::{notebook_catalog::Document, notebook_db};
use fs2::FileExt;
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

pub const ENTRIES_SCHEMA_VERSION: u32 = 2;

#[derive(Debug, Clone)]
pub struct StagedCommitResult {
    pub filenames: Vec<String>,
    pub revision: String,
    pub entries: Vec<WrongAnswerEntry>,
}

/// Cross-process lock shared by Tauri mutations and the desktop preview bridge.
/// The lock lives beside the entries document so both runtimes serialize the
/// same data directory even when they have different process-local mutexes.
pub(crate) fn with_shared_storage_lock<T>(
    root: &Path,
    operation: impl FnOnce() -> Result<T, String>,
) -> Result<T, String> {
    fs::create_dir_all(root).map_err(|error| error.to_string())?;
    let lock_path = root.join(".desktop-storage.lock");
    let file_lock = fs::OpenOptions::new()
        .create(true)
        .truncate(false)
        .read(true)
        .write(true)
        .open(lock_path)
        .map_err(|error| error.to_string())?;
    file_lock
        .lock_exclusive()
        .map_err(|error| error.to_string())?;
    let result = operation();
    let _ = file_lock.unlock();
    result
}

fn looks_like_image_filename(value: &str) -> bool {
    if value.is_empty()
        || value.len() > 255
        || value.contains('/')
        || value.contains('\\')
        || value.contains(':')
        || value.contains("..")
    {
        return false;
    }
    matches!(
        Path::new(value)
            .extension()
            .and_then(|extension| extension.to_str())
            .unwrap_or("")
            .to_ascii_lowercase()
            .as_str(),
        "png" | "jpg" | "jpeg" | "gif" | "webp"
    )
}

fn collect_persisted_image_references(value: &Value, referenced: &mut HashSet<String>) {
    match value {
        Value::String(filename) if looks_like_image_filename(filename) => {
            referenced.insert(filename.clone());
        }
        Value::Array(values) => {
            for value in values {
                collect_persisted_image_references(value, referenced);
            }
        }
        Value::Object(values) => {
            for value in values.values() {
                collect_persisted_image_references(value, referenced);
            }
        }
        _ => {}
    }
}

fn collect_json_file_references(
    path: &Path,
    referenced: &mut HashSet<String>,
) -> Result<(), String> {
    if let Some(root) = path.parent().filter(|root| notebook_db::active(root)) {
        if let Some(document) = path
            .file_name()
            .and_then(|name| name.to_str())
            .and_then(Document::for_filename)
        {
            let conn = notebook_db::open(root)?;
            return notebook_db::visit_records(&conn, document, |value: Value| {
                let batch = Value::Array(vec![value]);
                crate::image_references::validate_reference_document(&batch, document.filename())?;
                collect_persisted_image_references(&batch, referenced);
                if matches!(document, Document::Entries) {
                    let entry: WrongAnswerEntry = serde_json::from_value(batch[0].clone())
                        .map_err(|error| error.to_string())?;
                    referenced.extend(collect_entry_image_filenames(&entry));
                }
                Ok(())
            });
        }
    }
    let Some(contents) = notebook_db::read_file(path)? else {
        return Ok(());
    };
    let value: Value = serde_json::from_slice(&contents).map_err(|error| error.to_string())?;
    crate::image_references::validate_reference_document(
        &value,
        path.file_name()
            .and_then(|name| name.to_str())
            .unwrap_or(""),
    )?;
    if path.file_name().is_some_and(|name| name == "ai-study.json") {
        referenced.extend(crate::image_references::ai_study_image_filenames(&value));
    } else {
        collect_persisted_image_references(&value, referenced);
    }
    Ok(())
}

/// Omit chat-only assets from an opt-out backup while keeping images shared by other stores.
pub(crate) fn ai_exclusive_image_filenames(root: &Path) -> Result<HashSet<String>, String> {
    let mut chat = HashSet::new();
    collect_json_file_references(&root.join("ai-study.json"), &mut chat)?;
    let mut others = HashSet::new();
    for name in [
        "entries.json",
        "exam-sessions.json",
        "generated-exams.json",
        "gpt-solution-drafts.json",
        "import-workspace-draft.json",
        "pending-deletions.json",
    ] {
        collect_json_file_references(&root.join(name), &mut others)?;
    }
    collect_json_tree_references(&root.join("import-workspaces"), &mut others)?;
    chat.retain(|name| !others.contains(name));
    Ok(chat)
}

fn collect_json_tree_references(
    path: &Path,
    referenced: &mut HashSet<String>,
) -> Result<(), String> {
    if !path.exists() {
        return Ok(());
    }
    for item in fs::read_dir(path).map_err(|error| error.to_string())? {
        let item = item.map_err(|error| error.to_string())?;
        let file_type = item.file_type().map_err(|error| error.to_string())?;
        if file_type.is_dir() {
            collect_json_tree_references(&item.path(), referenced)?;
        } else if item
            .path()
            .extension()
            .and_then(|extension| extension.to_str())
            == Some("json")
        {
            collect_json_file_references(&item.path(), referenced)?;
        }
    }
    Ok(())
}

pub fn collect_entry_image_filenames(entry: &WrongAnswerEntry) -> HashSet<String> {
    let mut referenced = HashSet::new();
    referenced.extend(entry.question_images.iter().cloned());
    referenced.extend(entry.explanation_images.iter().cloned());
    referenced.extend(entry.images.iter().cloned());
    referenced.extend(
        entry
            .extra
            .get("sourcePageImages")
            .and_then(Value::as_array)
            .into_iter()
            .flat_map(|items| items.iter().filter_map(Value::as_str).map(str::to_owned)),
    );
    for field in [
        "questionSourceCrops",
        "questionRenderVerification",
        "questionSolutionHotspots",
    ] {
        referenced.extend(
            entry
                .extra
                .get(field)
                .and_then(Value::as_array)
                .into_iter()
                .flat_map(|items| {
                    items.iter().flat_map(|item| {
                        ["image", "sourcePageImage", "renderedImage"]
                            .into_iter()
                            .filter_map(move |key| {
                                item.get(key).and_then(Value::as_str).map(str::to_owned)
                            })
                    })
                }),
        );
    }
    referenced.extend(
        entry
            .explanation_parts
            .iter()
            .flat_map(|part| part.images.iter().cloned()),
    );
    referenced.extend(
        entry
            .extra
            .get("learningBlocks")
            .and_then(Value::as_array)
            .into_iter()
            .flat_map(|blocks| {
                blocks.iter().flat_map(|block| {
                    block
                        .get("images")
                        .and_then(Value::as_array)
                        .into_iter()
                        .flat_map(|images| {
                            images.iter().filter_map(Value::as_str).map(str::to_owned)
                        })
                })
            }),
    );
    referenced.extend(
        entry
            .extra
            .get("supplementalResources")
            .and_then(Value::as_array)
            .into_iter()
            .flat_map(|resources| {
                resources.iter().flat_map(|resource| {
                    resource
                        .get("images")
                        .and_then(Value::as_array)
                        .into_iter()
                        .flat_map(|images| {
                            images.iter().filter_map(Value::as_str).map(str::to_owned)
                        })
                })
            }),
    );
    for figure in &entry.figures {
        if let Some(image) = &figure.image {
            referenced.insert(image.clone());
        }
        for key in ["original", "cleaned"] {
            if let Some(image) = figure
                .extra
                .get(key)
                .and_then(|value| value.get("image"))
                .and_then(Value::as_str)
            {
                referenced.insert(image.to_owned());
            }
        }
        if let Some(source_page) = figure
            .extra
            .get("original")
            .and_then(|value| value.get("sourcePageImage"))
            .and_then(Value::as_str)
        {
            referenced.insert(source_page.to_owned());
        }
    }
    referenced
}

#[derive(Debug)]
pub struct NotebookStore {
    entries_path: PathBuf,
    images_path: PathBuf,
    write_lock: Mutex<()>,
}

#[derive(Debug, Clone)]
pub struct SearchQuery<'a> {
    pub query: &'a str,
    pub subject: Option<&'a str>,
    pub entry_kind: Option<&'a str>,
    pub limit: usize,
}

#[derive(Debug, Clone)]
pub struct QuestionRecord {
    pub entry: WrongAnswerEntry,
    pub question_number: String,
    pub body: String,
    pub choices: Vec<String>,
    pub answer_key: Option<Value>,
}

impl NotebookStore {
    pub fn new(entries_path: PathBuf, images_path: PathBuf) -> Self {
        Self {
            entries_path,
            images_path,
            write_lock: Mutex::new(()),
        }
    }

    pub(crate) fn entries_path(&self) -> &Path {
        &self.entries_path
    }
    pub(crate) fn root(&self) -> Result<&Path, String> {
        self.entries_path
            .parent()
            .ok_or_else(|| "저장 경로를 확인할 수 없습니다.".to_owned())
    }
    pub fn images_path(&self) -> &Path {
        &self.images_path
    }

    /// Serializes operations that must observe the entries document and image
    /// references as one coherent state.
    pub fn with_write_lock<T>(
        &self,
        operation: impl FnOnce() -> Result<T, String>,
    ) -> Result<T, String> {
        let _guard = self
            .write_lock
            .lock()
            .map_err(|_| "노트 저장 잠금을 얻지 못했습니다.".to_owned())?;
        let root = self
            .entries_path
            .parent()
            .ok_or_else(|| "저장 경로를 확인할 수 없습니다.".to_owned())?;
        with_shared_storage_lock(root, operation)
    }

    /// Accepts the historical array format and the current schema-v2 wrapper.
    pub fn load_entries(&self) -> Result<Vec<WrongAnswerEntry>, String> {
        if notebook_db::active(self.root()?) {
            return notebook_db::records(&notebook_db::open(self.root()?)?, Document::Entries);
        }
        self.read_entries_bytes()?
            .map_or_else(|| Ok(Vec::new()), |bytes| Self::parse_entries_bytes(&bytes))
    }

    fn read_entries_bytes(&self) -> Result<Option<Vec<u8>>, String> {
        match fs::read(&self.entries_path) {
            Ok(bytes) => Ok(Some(bytes)),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(error) => Err(error.to_string()),
        }
    }

    fn parse_entries_bytes(bytes: &[u8]) -> Result<Vec<WrongAnswerEntry>, String> {
        #[derive(serde::Deserialize)]
        struct EntriesDocument {
            entries: Vec<WrongAnswerEntry>,
        }

        let raw = std::str::from_utf8(bytes).map_err(|error| error.to_string())?;
        match raw.trim_start().as_bytes().first() {
            None => return Ok(Vec::new()),
            Some(b'[') => {
                if let Ok(entries) = serde_json::from_str(raw) {
                    return Ok(entries);
                }
            }
            Some(b'{') => {
                if let Ok(document) = serde_json::from_str::<EntriesDocument>(raw) {
                    return Ok(document.entries);
                }
            }
            _ => {}
        }
        // Keep the legacy parser's behavior for older or unusual documents.
        let value: Value = serde_json::from_str(raw).map_err(|error| error.to_string())?;
        parse_entries_value(value)
    }

    pub fn entries_revision(&self) -> Result<String, String> {
        if notebook_db::active(self.root()?) {
            return notebook_db::revision(&notebook_db::open(self.root()?)?, Document::Entries);
        }
        Ok(self
            .read_entries_bytes()?
            .map_or_else(String::new, |bytes| format!("{:x}", Sha256::digest(bytes))))
    }

    /// Reads the document and its revision while holding the same cross-process
    /// lock. Callers must not pair independently-read values.
    pub fn entries_snapshot(&self) -> Result<(Vec<WrongAnswerEntry>, String), String> {
        self.with_write_lock(|| {
            if notebook_db::active(self.root()?) {
                let connection = notebook_db::open(self.root()?)?;
                return Ok((
                    notebook_db::records(&connection, Document::Entries)?,
                    notebook_db::revision(&connection, Document::Entries)?,
                ));
            }
            match self.read_entries_bytes()? {
                Some(bytes) => Ok((
                    Self::parse_entries_bytes(&bytes)?,
                    format!("{:x}", Sha256::digest(&bytes)),
                )),
                None => Ok((Vec::new(), String::new())),
            }
        })
    }

    pub fn save_entries(&self, entries: &[WrongAnswerEntry]) -> Result<(), String> {
        self.with_write_lock(|| self.write_entries_locked(entries))
    }

    pub fn save_entries_if_revision(
        &self,
        entries: &[WrongAnswerEntry],
        expected_revision: &str,
    ) -> Result<String, String> {
        self.with_write_lock(|| {
            let current_revision = self.entries_revision()?;
            if current_revision != expected_revision {
                return Err("다른 실행 창에서 노트가 변경되었습니다. 최신 내용을 다시 불러온 뒤 저장해 주세요.".to_owned());
            }
            self.write_entries_with_revision_locked(entries)
        })
    }

    /// Promotes one staged import session only if the target entry still matches the
    /// review baseline. If writing entries fails, every promoted asset is moved back.
    pub fn commit_staged_entry_update(
        &self,
        assets_dir: &Path,
        entry_id: &str,
        expected_updated_at: &str,
        next_entry: WrongAnswerEntry,
    ) -> Result<StagedCommitResult, String> {
        self.commit_staged_entry_update_impl(
            assets_dir,
            entry_id,
            expected_updated_at,
            next_entry,
            false,
        )
    }

    pub(crate) fn commit_staged_scoped_entry_update(
        &self,
        assets_dir: &Path,
        entry_id: &str,
        expected_updated_at: &str,
        next_entry: WrongAnswerEntry,
    ) -> Result<StagedCommitResult, String> {
        self.commit_staged_entry_update_impl(
            assets_dir,
            entry_id,
            expected_updated_at,
            next_entry,
            true,
        )
    }

    fn commit_staged_entry_update_impl(
        &self,
        assets_dir: &Path,
        entry_id: &str,
        expected_updated_at: &str,
        next_entry: WrongAnswerEntry,
        scoped: bool,
    ) -> Result<StagedCommitResult, String> {
        self.with_write_lock(|| {
            if !assets_dir.exists() {
                return Err("가져오기 자산 session을 찾을 수 없습니다.".to_owned());
            }
            let mut entries = Vec::new();
            let (index, previous_updated_at, revision) = if scoped {
                let db = notebook_db::open(self.root()?)?;
                let (ordinal, updated_at): (usize, String) = db.query_row(
                    "SELECT ordinal,json_extract(payload,'$.updatedAt') FROM records WHERE document='entries.json' AND id=?1",
                    [entry_id], |row| Ok((row.get(0)?, row.get(1)?)),
                ).map_err(|error| error.to_string())?;
                (ordinal, updated_at, Some(notebook_db::revision(&db, Document::Entries)?))
            } else {
                entries = self.load_entries()?;
                let index = entries.iter().position(|entry| entry.id == entry_id)
                    .ok_or_else(|| "대상 문제지를 찾을 수 없습니다.".to_owned())?;
                (index, entries[index].updated_at.clone(), None)
            };
            if previous_updated_at != expected_updated_at || next_entry.id != entry_id {
                return Err(
                    "대상 문제지가 저장 중 변경되었습니다. 병합 내용을 다시 확인해 주세요."
                        .to_owned(),
                );
            }
            let mut moved: Vec<(PathBuf, PathBuf)> = Vec::new();
            let result = (|| -> Result<String, String> {
                for item in fs::read_dir(assets_dir).map_err(|error| error.to_string())? {
                    let source = item.map_err(|error| error.to_string())?.path();
                    if !source.is_file() {
                        continue;
                    }
                    let filename = source
                        .file_name()
                        .and_then(|name| name.to_str())
                        .ok_or_else(|| "staged 이미지 파일명을 읽지 못했습니다.".to_owned())?
                        .to_owned();
                    let target = self.images_path.join(&filename);
                    if target.exists() {
                        return Err(format!("이미지 파일명이 이미 사용 중입니다: {filename}"));
                    }
                    fs::rename(&source, &target).map_err(|error| error.to_string())?;
                    moved.push((source, target));
                }
                if let Some(revision) = revision {
                    return notebook_db::patch_entries_locked(
                        self, &revision, vec![notebook_db::EntryPatch { ordinal: index, entry: next_entry }], true,
                    )?.ok_or_else(|| "SQLite 저장소를 열지 못했습니다.".to_owned());
                }
                entries[index] = next_entry;
                self.write_entries_locked(&entries)?;
                self.entries_revision()
            })();

            let revision = match result {
                Ok(revision) => revision,
                Err(error) => {
                    for (source, target) in moved.iter().rev() {
                        let _ = fs::rename(target, source);
                    }
                    return Err(error);
                }
            };
            Ok(StagedCommitResult {
                filenames: moved
                    .iter()
                    .filter_map(|(_, target)| target.file_name()?.to_str().map(str::to_owned))
                    .collect(),
                revision,
                entries,
            })
        })
    }

    /// Adds imported entries and promotes their staged assets as one locked operation.
    /// A failed entries write moves every promoted asset back to the staging directory.
    pub fn commit_staged_entries_add(
        &self,
        assets_dir: &Path,
        added_entries: Vec<WrongAnswerEntry>,
    ) -> Result<StagedCommitResult, String> {
        self.commit_entries_add(Some(assets_dir), added_entries, false)
    }

    pub(crate) fn commit_scoped_entries_add(
        &self,
        assets_dir: Option<&Path>,
        added_entries: Vec<WrongAnswerEntry>,
    ) -> Result<String, String> {
        self.commit_entries_add(assets_dir, added_entries, true)
            .map(|result| result.revision)
    }

    fn commit_entries_add(
        &self,
        assets_dir: Option<&Path>,
        added_entries: Vec<WrongAnswerEntry>,
        scoped: bool,
    ) -> Result<StagedCommitResult, String> {
        self.with_write_lock(|| {
            if assets_dir.is_some_and(|dir| !dir.exists()) {
                return Err("가져오기 자산 session을 찾을 수 없습니다.".to_owned());
            }
            let mut entries = if scoped {
                Vec::new()
            } else {
                self.load_entries()?
            };
            let mut moved: Vec<(PathBuf, PathBuf)> = Vec::new();
            let result = (|| -> Result<String, String> {
                let files = assets_dir
                    .map(fs::read_dir)
                    .transpose()
                    .map_err(|error| error.to_string())?;
                for item in files.into_iter().flatten() {
                    let source = item.map_err(|error| error.to_string())?.path();
                    if !source.is_file() {
                        continue;
                    }
                    let filename = source
                        .file_name()
                        .and_then(|name| name.to_str())
                        .ok_or_else(|| "staged 이미지 파일명을 읽지 못했습니다.".to_owned())?
                        .to_owned();
                    let target = self.images_path.join(&filename);
                    if target.exists() {
                        return Err(format!("이미지 파일명이 이미 사용 중입니다: {filename}"));
                    }
                    fs::rename(&source, &target).map_err(|error| error.to_string())?;
                    moved.push((source, target));
                }
                if scoped {
                    return notebook_db::append_checked(self, &added_entries);
                }
                entries.splice(0..0, added_entries);
                self.write_entries_locked(&entries)?;
                self.entries_revision()
            })();

            let revision = match result {
                Ok(revision) => revision,
                Err(error) => {
                    for (source, target) in moved.iter().rev() {
                        let _ = fs::rename(target, source);
                    }
                    return Err(error);
                }
            };
            Ok(StagedCommitResult {
                filenames: moved
                    .iter()
                    .filter_map(|(_, target)| target.file_name()?.to_str().map(str::to_owned))
                    .collect(),
                revision,
                entries,
            })
        })
    }

    pub fn get_entry(&self, entry_id: &str) -> Result<Option<WrongAnswerEntry>, String> {
        if let Ok(entry) = crate::notebook_catalog::detail(
            self,
            crate::notebook_catalog::Document::Entries,
            entry_id,
        ) {
            return Ok(entry);
        }
        Ok(self
            .load_entries()?
            .into_iter()
            .find(|entry| entry.id == entry_id))
    }

    pub fn search(&self, query: SearchQuery<'_>) -> Result<Vec<WrongAnswerEntry>, String> {
        if let Ok(entries) = crate::notebook_catalog::search_entries(self, &query) {
            return Ok(entries);
        }
        let needle = query.query.trim().to_lowercase();
        let subject = query
            .subject
            .map(|value| value.trim().to_lowercase())
            .filter(|value| !value.is_empty());
        let entry_kind = query
            .entry_kind
            .map(str::trim)
            .filter(|value| !value.is_empty());
        let limit = query.limit.clamp(1, 50);
        Ok(self
            .load_entries()?
            .into_iter()
            .filter(|entry| {
                let matches_subject = subject
                    .as_ref()
                    .is_none_or(|value| entry.subject.to_lowercase() == *value);
                let matches_kind = entry_kind.is_none_or(|value| entry.entry_kind == value);
                let haystack = entry_search_text(entry).to_lowercase();
                matches_subject && matches_kind && (needle.is_empty() || haystack.contains(&needle))
            })
            .take(limit)
            .collect())
    }

    pub fn get_question(
        &self,
        entry_id: &str,
        question_number: &str,
    ) -> Result<Option<QuestionRecord>, String> {
        let wanted = normalize_question_number(question_number);
        let Some(entry) = self.get_entry(entry_id)? else {
            return Ok(None);
        };
        if entry.entry_kind != "problem_sheet" {
            return Ok(Some(QuestionRecord {
                body: entry.question.clone(),
                choices: Vec::new(),
                answer_key: None,
                question_number: wanted,
                entry,
            }));
        }
        let blocks = parse_question_blocks(&entry.question);
        let Some((number, body, choices)) = blocks
            .into_iter()
            .find(|(number, _, _)| normalize_question_number(number) == wanted)
        else {
            return Ok(None);
        };
        let answer_key = entry
            .answer_key
            .iter()
            .find(|item| {
                item.get("questionNumber")
                    .and_then(Value::as_str)
                    .map(normalize_question_number)
                    .as_deref()
                    == Some(wanted.as_str())
            })
            .cloned();
        Ok(Some(QuestionRecord {
            entry,
            question_number: number,
            body,
            choices,
            answer_key,
        }))
    }

    pub fn referenced_image_filenames(&self) -> Result<HashSet<String>, String> {
        let mut referenced = HashSet::new();
        collect_json_file_references(&self.entries_path, &mut referenced)?;
        if !notebook_db::active(self.root()?) {
            for entry in self.load_entries()? {
                referenced.extend(collect_entry_image_filenames(&entry));
            }
        }
        if let Some(root) = self.entries_path.parent() {
            for filename in [
                "exam-sessions.json",
                "generated-exams.json",
                "ai-study.json",
                "gpt-solution-drafts.json",
                "import-workspace-draft.json",
            ] {
                collect_json_file_references(&root.join(filename), &mut referenced)?;
            }
            collect_json_tree_references(&root.join("import-workspaces"), &mut referenced)?;
        }
        Ok(referenced)
    }

    /// Undoable deletions protect assets; finalization excludes only its confirmed records.
    pub fn pending_deletion_image_filenames(&self) -> Result<HashSet<String>, String> {
        let mut referenced = HashSet::new();
        if let Some(root) = self.entries_path.parent() {
            collect_json_file_references(&root.join("pending-deletions.json"), &mut referenced)?;
        }
        Ok(referenced)
    }

    pub fn is_referenced_image(&self, filename: &str) -> Result<bool, String> {
        Ok(self.protected_image_filenames(&[])?.contains(filename))
    }

    pub(crate) fn protected_image_filenames(
        &self,
        excluded: &[String],
    ) -> Result<HashSet<String>, String> {
        let mut referenced = self.referenced_image_filenames()?;
        if let Some(root) = self.entries_path.parent() {
            let path = root.join("pending-deletions.json");
            if path.exists() {
                let value: Value = serde_json::from_str(
                    &fs::read_to_string(&path).map_err(|error| error.to_string())?,
                )
                .map_err(|error| error.to_string())?;
                crate::image_references::validate_reference_document(
                    &value,
                    "pending-deletions.json",
                )?;
                for item in value.as_array().unwrap() {
                    let id = item["id"].as_str();
                    if id.is_some_and(|id| excluded.iter().any(|excluded_id| excluded_id == id)) {
                        continue;
                    }
                    collect_persisted_image_references(item, &mut referenced);
                }
            }
        }
        Ok(referenced)
    }

    pub(crate) fn write_entries_locked(&self, entries: &[WrongAnswerEntry]) -> Result<(), String> {
        if notebook_db::active(self.root()?) {
            return self.write_entries_with_revision_locked(entries).map(|_| ());
        }
        crate::write_bytes_atomic(&self.entries_path, &entries_document_bytes(entries)?)
    }

    fn write_entries_with_revision_locked(
        &self,
        entries: &[WrongAnswerEntry],
    ) -> Result<String, String> {
        let bytes = entries_document_bytes(entries)?;
        if notebook_db::active(self.root()?) {
            return notebook_db::write(self.root()?, Document::Entries, &bytes);
        }
        let revision = format!("{:x}", Sha256::digest(&bytes));
        crate::write_bytes_atomic(&self.entries_path, &bytes)?;
        Ok(revision)
    }
}

pub(crate) fn entries_document_bytes(entries: &[WrongAnswerEntry]) -> Result<Vec<u8>, String> {
    #[derive(serde::Serialize)]
    #[serde(rename_all = "camelCase")]
    struct EntriesDocument<'a> {
        schema_version: u32,
        entries: &'a [WrongAnswerEntry],
    }
    serde_json::to_vec(&EntriesDocument {
        schema_version: ENTRIES_SCHEMA_VERSION,
        entries,
    })
    .map_err(|error| error.to_string())
}

/// Searchable text intentionally includes concepts stored at both entry and
/// answer-key/question level without changing the persisted model.
pub fn entry_search_text(entry: &WrongAnswerEntry) -> String {
    let mut parts = vec![
        entry.title.clone(),
        entry.question.clone(),
        entry.memo.clone(),
        entry.tags.join(" "),
    ];
    append_json_search_text(entry.extra.get("concepts"), &mut parts);
    for answer in &entry.answer_key {
        append_json_search_text(answer.get("concepts"), &mut parts);
        append_json_search_text(answer.get("strategy"), &mut parts);
        append_json_search_text(answer.get("importantPoints"), &mut parts);
    }
    parts.retain(|value| !value.trim().is_empty());
    parts.join("\n")
}

fn append_json_search_text(value: Option<&Value>, parts: &mut Vec<String>) {
    match value {
        Some(Value::String(text)) => parts.push(text.clone()),
        Some(Value::Array(values)) => values
            .iter()
            .for_each(|item| append_json_search_text(Some(item), parts)),
        _ => {}
    }
}

/// Returns a bounded excerpt centred on an actual match instead of blindly
/// returning the beginning of a long question sheet.
pub fn matched_snippet(entry: &WrongAnswerEntry, query: &str, max_chars: usize) -> String {
    let text = entry_search_text(entry);
    let needle = query.trim();
    if needle.is_empty() {
        return text.chars().take(max_chars).collect();
    }
    let lowered = text.to_lowercase();
    let lowered_needle = needle.to_lowercase();
    let Some(byte_index) = lowered.find(&lowered_needle) else {
        return text.chars().take(max_chars).collect();
    };
    let start_chars = text[..byte_index]
        .chars()
        .count()
        .saturating_sub(max_chars / 3);
    let all_chars: Vec<char> = text.chars().collect();
    let end_chars = (start_chars + max_chars).min(all_chars.len());
    let mut snippet: String = all_chars[start_chars..end_chars].iter().collect();
    if start_chars > 0 {
        snippet.insert_str(0, "...");
    }
    if end_chars < all_chars.len() {
        snippet.push_str("...");
    }
    snippet
}

pub fn parse_entries_value(value: Value) -> Result<Vec<WrongAnswerEntry>, String> {
    let entries = match value {
        Value::Array(entries) => entries,
        Value::Object(mut document) => match document.remove("entries") {
            Some(Value::Array(entries)) => entries,
            _ => return Err("저장 데이터 형식이 올바르지 않습니다.".to_owned()),
        },
        _ => return Err("저장 데이터 형식이 올바르지 않습니다.".to_owned()),
    };
    entries
        .into_iter()
        .map(|entry| serde_json::from_value(entry).map_err(|error| error.to_string()))
        .collect()
}

/// Parses the historical array format and the current schema-v2 wrapper used
/// at startup and during backup restore. Unlike `parse_entries_value`, this
/// rejects unversioned wrapper objects so those boundaries keep their existing
/// schema guard.
pub fn parse_versioned_entries_value(value: Value) -> Result<Vec<WrongAnswerEntry>, String> {
    parse_versioned_entries_value_with_missing_entries_error(
        value,
        "저장 데이터에 entries가 없습니다.",
    )
}

pub(crate) fn parse_versioned_entries_value_with_missing_entries_error(
    value: Value,
    missing_entries_error: &str,
) -> Result<Vec<WrongAnswerEntry>, String> {
    if value.is_array() {
        return serde_json::from_value(value).map_err(|error| error.to_string());
    }
    let version = value
        .get("schemaVersion")
        .and_then(Value::as_u64)
        .ok_or_else(|| "저장 데이터 schemaVersion을 확인할 수 없습니다.".to_string())?;
    if version != ENTRIES_SCHEMA_VERSION as u64 {
        return Err(format!(
            "지원하지 않는 저장 데이터 schemaVersion입니다: {version}"
        ));
    }
    let entries = value
        .get("entries")
        .cloned()
        .ok_or_else(|| missing_entries_error.to_string())?;
    serde_json::from_value(entries).map_err(|error| error.to_string())
}

/// The same human forms accepted by the import validator: 01, 1., 1번, 문제 1, #1.
pub fn normalize_question_number(value: &str) -> String {
    let value = value
        .trim()
        .trim_start_matches('#')
        .trim()
        .trim_start_matches("문제")
        .trim();
    let value = value
        .strip_suffix('번')
        .unwrap_or(value)
        .trim_end_matches('.')
        .trim();
    if value.chars().all(|character| character.is_ascii_digit()) {
        value
            .parse::<u32>()
            .map(|number| number.to_string())
            .unwrap_or_else(|_| value.to_owned())
    } else {
        value.to_owned()
    }
}

/// Line parser kept deliberately in parity with the frontend `parseQuestionText`:
/// it identifies the same question headers and never treats choice markers as
/// question headers after body text has started.
pub fn parse_question_blocks(text: &str) -> Vec<(String, String, Vec<String>)> {
    let lines: Vec<&str> = text.lines().collect();
    let starts: Vec<usize> = lines
        .iter()
        .enumerate()
        .filter_map(|(index, line)| {
            let previous = index
                .checked_sub(1)
                .and_then(|value| lines.get(value))
                .copied();
            is_question_start(line, previous).then_some(index)
        })
        .collect();

    starts
        .iter()
        .enumerate()
        .filter_map(|(position, &start)| {
            let end = starts.get(position + 1).copied().unwrap_or(lines.len());
            let first = *lines.get(start)?;
            let (number, prefix_len) = parse_number_prefix(first.trim_start())?;
            let mut body = Vec::new();
            let mut choices = Vec::new();
            let mut inside_view = false;
            for (line_index, line) in lines[start..end].iter().enumerate() {
                if line_index == 0 {
                    let leading = line.len() - line.trim_start().len();
                    let content = &line[(leading + prefix_len).min(line.len())..];
                    if !content.trim().is_empty() {
                        body.push(content.trim().to_owned());
                    }
                    continue;
                }
                let trimmed = line.trim();
                if is_view_marker(trimmed) {
                    inside_view = true;
                    body.push(trimmed.to_owned());
                    continue;
                }
                if inside_view && is_view_item(trimmed) {
                    body.push(trimmed.to_owned());
                    continue;
                }
                if is_choice_prefix(trimmed) {
                    inside_view = false;
                    choices.push(trimmed.to_owned());
                } else if !trimmed.is_empty() {
                    body.push(trimmed.to_owned());
                }
            }
            Some((number, body.join("\n"), choices))
        })
        .collect()
}

fn is_question_start(value: &str, previous: Option<&str>) -> bool {
    let value = value.trim_start();
    let Some(_) = parse_number_prefix(value) else {
        return false;
    };
    !(has_numeric_close_marker(value) && previous.is_some_and(|line| !line.trim().is_empty()))
}

fn has_numeric_close_marker(value: &str) -> bool {
    let digits: String = value
        .chars()
        .take_while(|character| character.is_ascii_digit())
        .collect();
    !digits.is_empty() && value[digits.len()..].starts_with(')')
}

fn parse_number_prefix(value: &str) -> Option<(String, usize)> {
    let value = value.trim_start();
    if let Some(rest) = value.strip_prefix("[문제 ") {
        let digits: String = rest
            .chars()
            .take_while(|character| character.is_ascii_digit())
            .collect();
        let consumed = "[문제 ".len() + digits.len();
        if !digits.is_empty() && rest[digits.len()..].starts_with(']') {
            return Some((normalize_question_number(&digits), consumed + 1));
        }
    }
    for prefix in ["문제 ", "#"] {
        if let Some(rest) = value.strip_prefix(prefix) {
            let digits: String = rest
                .chars()
                .take_while(|character| character.is_ascii_digit())
                .collect();
            if !digits.is_empty() {
                return Some((
                    normalize_question_number(&digits),
                    prefix.len() + digits.len(),
                ));
            }
        }
    }
    let digits: String = value
        .chars()
        .take_while(|character| character.is_ascii_digit())
        .collect();
    if digits.is_empty() {
        return None;
    }
    let suffix = &value[digits.len()..];
    if suffix.starts_with('.') || suffix.starts_with(')') || suffix.starts_with("번") {
        Some((
            normalize_question_number(&digits),
            digits.len()
                + if suffix.starts_with("번") {
                    "번".len()
                } else {
                    1
                },
        ))
    } else {
        None
    }
}

fn is_choice_prefix(value: &str) -> bool {
    let first = value.chars().next();
    if matches!(
        first,
        Some('①' | '②' | '③' | '④' | '⑤' | '⑥' | '⑦' | '⑧' | '⑨' | '⑩')
    ) {
        return true;
    }
    let bytes = value.as_bytes();
    if value.starts_with('(') && bytes.get(1).is_some_and(|byte| byte.is_ascii_digit()) {
        return true;
    }
    if value
        .chars()
        .next()
        .is_some_and(|character| character.is_ascii_digit())
        && value.chars().find(|character| !character.is_ascii_digit()) == Some(')')
    {
        return true;
    }
    let mut chars = value.chars();
    let Some(first) = chars.next() else {
        return false;
    };
    matches!(first, 'ㄱ'..='ㅎ' | 'A'..='E' | 'a'..='e') && matches!(chars.next(), Some('.' | ')'))
}

fn is_view_marker(value: &str) -> bool {
    matches!(value, "보기" | "<보기>")
}
fn is_view_item(value: &str) -> bool {
    let mut chars = value.chars();
    matches!(
        (chars.next(), chars.next()),
        (Some('ㄱ'..='ㅎ'), Some('.' | ')'))
    )
}

#[cfg(test)]
mod tests {
    use super::{
        collect_entry_image_filenames, entry_search_text, matched_snippet,
        normalize_question_number, parse_entries_value, parse_question_blocks,
        parse_versioned_entries_value, NotebookStore, ENTRIES_SCHEMA_VERSION,
    };
    use crate::SheetFigureItem;
    use serde_json::json;
    #[test]
    fn normalizes_import_number_forms() {
        for value in ["01", "1", "1.", "1번", "문제 1", "#1", "10.", "문제 10"] {
            assert_eq!(
                normalize_question_number(value),
                if value.contains("10") { "10" } else { "1" }
            );
        }
    }

    #[test]
    fn versioned_entry_parser_preserves_startup_and_restore_schema_guard() {
        assert!(parse_versioned_entries_value(json!([]))
            .expect("legacy arrays remain valid")
            .is_empty());
        assert!(parse_versioned_entries_value(json!({
            "schemaVersion": ENTRIES_SCHEMA_VERSION,
            "entries": [],
        }))
        .expect("current wrapper remains valid")
        .is_empty());
        assert!(parse_versioned_entries_value(json!({ "entries": [] }))
            .expect_err("unversioned wrapper must be rejected")
            .contains("schemaVersion"));
        assert!(parse_versioned_entries_value(json!({
            "schemaVersion": ENTRIES_SCHEMA_VERSION + 1,
            "entries": [],
        }))
        .expect_err("future schemas must be rejected")
        .contains("지원하지 않는"));
    }

    #[test]
    fn parses_frontend_question_forms_without_promoting_choices() {
        let text = "[문제 1] 첫 문제\n조건: x > 0\n① 선택지\n(1) 보기\n1) 보기\nㄱ. 보기\nA. 보기\n문제 10 둘째 문제\n<보기>\nㄱ. 참\n① ㄱ";
        let blocks = parse_question_blocks(text);
        assert_eq!(
            blocks
                .iter()
                .map(|(number, _, _)| number.as_str())
                .collect::<Vec<_>>(),
            ["1", "10"]
        );
        assert!(blocks[0].1.contains("조건"));
        assert!(!blocks[0].1.contains("① 선택지"));
        assert_eq!(blocks[0].2.len(), 5);
        assert!(blocks[1].1.contains("ㄱ. 참"));
    }

    #[test]
    fn satisfies_shared_question_parser_fixture() {
        let fixture: Vec<serde_json::Value> = serde_json::from_str(include_str!(
            "../../../src/fixtures/question-parser-parity.json"
        ))
        .expect("shared fixture must be valid JSON");
        for case in fixture {
            let source = case["source"].as_str().expect("source");
            let expected_numbers: Vec<&str> = case["numbers"]
                .as_array()
                .expect("numbers")
                .iter()
                .map(|value| value.as_str().expect("number"))
                .collect();
            let expected_bodies: Vec<&str> = case["bodies"]
                .as_array()
                .expect("bodies")
                .iter()
                .map(|value| value.as_str().expect("body"))
                .collect();
            let parsed = parse_question_blocks(source);
            assert_eq!(
                parsed
                    .iter()
                    .map(|(number, _, _)| number.as_str())
                    .collect::<Vec<_>>(),
                expected_numbers
            );
            assert_eq!(
                parsed
                    .iter()
                    .map(|(_, body, _)| body.as_str())
                    .collect::<Vec<_>>(),
                expected_bodies
            );
        }
    }

    #[test]
    fn searches_entry_and_question_concepts_and_centres_snippet() {
        let entry = serde_json::from_value(json!({
            "id":"e1", "subject":"윤리", "question":"긴 본문", "myAnswer":"", "correctAnswer":"", "createdAt":"a", "updatedAt":"b", "mastered":false,
            "concepts":["칸트 의무론"],
            "answerKey":[{"questionNumber":"1","concepts":["정언명령"]}]
        })).unwrap();
        assert!(entry_search_text(&entry).contains("정언명령"));
        assert!(matched_snippet(&entry, "정언명령", 30).contains("정언명령"));
    }

    #[test]
    fn figure_round_trip_preserves_current_and_unknown_fields() {
        let entries = parse_entries_value(json!([{
            "id":"e1", "subject":"수학", "question":"1. 문제", "myAnswer":"", "correctAnswer":"", "createdAt":"a", "updatedAt":"b", "mastered":false,
            "figures":[{"id":"f1","questionNumber":"1","title":"그래프","caption":"설명","image":"f.png","source":"described_only","needsReview":true,"future":{"nested":true}}]
        }])).unwrap();
        let figure: &SheetFigureItem = &entries[0].figures[0];
        assert_eq!(figure.question_number, "1");
        assert_eq!(figure.source, "described_only");
        assert_eq!(figure.extra["future"]["nested"], true);
        let written = serde_json::to_value(&entries).unwrap();
        assert_eq!(written[0]["figures"][0]["future"]["nested"], true);
    }

    #[test]
    fn image_reference_collector_protects_crops_and_rendered_verification_assets() {
        let entries = parse_entries_value(json!([{
            "id":"e1", "subject":"수학", "question":"1. 문제", "myAnswer":"", "correctAnswer":"", "createdAt":"a", "updatedAt":"b", "mastered":false,
            "questionSourceCrops":[
                {"id":"crop-1","questionNumber":"1","image":"crop.png","sourcePageImage":"page.png"}
            ],
            "questionRenderVerification":[
                {"questionNumber":"1","scope":"question","rendererVersion":"v3","renderedImage":"rendered.png"}
            ]
        }])).unwrap();
        let referenced = collect_entry_image_filenames(&entries[0]);
        assert!(referenced.contains("crop.png"));
        assert!(referenced.contains("page.png"));
        assert!(referenced.contains("rendered.png"));
    }

    #[test]
    fn store_round_trip_keeps_figure_fields_and_unknown_nested_data() {
        let entries = parse_entries_value(json!([{
            "id":"e1", "subject":"수학", "question":"1. 문제", "myAnswer":"", "correctAnswer":"", "createdAt":"a", "updatedAt":"b", "mastered":false,
            "figures":[{"id":"f1","questionNumber":"1","title":"그래프","caption":"설명","image":"f.png","source":"gpt_cleaned","needsReview":false,"future":{"nested":{"kept":true}}}]
        }])).unwrap();
        let directory = tempfile::tempdir().unwrap();
        let store = NotebookStore::new(
            directory.path().join("entries.json"),
            directory.path().join("images"),
        );
        store.save_entries(&entries).unwrap();
        let restored = store.load_entries().unwrap();
        let figure = &restored[0].figures[0];
        assert_eq!(figure.id, "f1");
        assert_eq!(figure.question_number, "1");
        assert_eq!(figure.title, "그래프");
        assert_eq!(figure.caption, "설명");
        assert_eq!(figure.image.as_deref(), Some("f.png"));
        assert_eq!(figure.source, "gpt_cleaned");
        assert_eq!(figure.needs_review, Some(false));
        assert_eq!(figure.extra["future"]["nested"]["kept"], true);
    }

    #[test]
    fn staged_entry_commit_checks_the_review_baseline_before_promoting_images() {
        let entry = parse_entries_value(json!([{
            "id":"e1", "subject":"수학", "question":"1. 문제", "myAnswer":"", "correctAnswer":"", "createdAt":"a", "updatedAt":"baseline", "mastered":false
        }]))
        .unwrap()
        .pop()
        .unwrap();
        let directory = tempfile::tempdir().unwrap();
        let images = directory.path().join("images");
        std::fs::create_dir_all(&images).unwrap();
        let store = NotebookStore::new(directory.path().join("entries.json"), images.clone());
        store.save_entries(std::slice::from_ref(&entry)).unwrap();
        let assets = directory.path().join("staged-assets");
        std::fs::create_dir_all(&assets).unwrap();
        std::fs::write(assets.join("new-image.png"), [1_u8, 2, 3]).unwrap();

        let mut next = entry.clone();
        next.memo = "병합됨".to_owned();
        next.updated_at = "after".to_owned();
        let filenames = store
            .commit_staged_entry_update(&assets, "e1", "baseline", next)
            .unwrap();

        assert_eq!(filenames.filenames, vec!["new-image.png"]);
        assert_eq!(filenames.revision, store.entries_revision().unwrap());
        assert!(images.join("new-image.png").exists());
        assert!(!assets.join("new-image.png").exists());
        assert_eq!(store.load_entries().unwrap()[0].memo, "병합됨");
    }

    #[test]
    fn malformed_reference_documents_block_cleanup_before_exclusions() {
        let directory = tempfile::tempdir().unwrap();
        let root = directory.path();
        let store = NotebookStore::new(root.join("entries.json"), root.join("images"));
        store.save_entries(&[]).unwrap();
        for (name, value) in [
            ("exam-sessions.json", json!({"broken": "lost sessions"})),
            ("generated-exams.json", json!([{"questions":null}])),
            ("gpt-solution-drafts.json", json!([{}])),
            ("import-workspace-draft.json", json!({})),
            (
                "pending-deletions.json",
                json!([{"id":"self","imageReferences":"lost"}]),
            ),
        ] {
            std::fs::write(root.join(name), value.to_string()).unwrap();
            assert!(
                store.protected_image_filenames(&["self".into()]).is_err(),
                "{name}"
            );
            std::fs::remove_file(root.join(name)).unwrap();
        }
        std::fs::write(
            root.join("pending-deletions.json"),
            json!([
                {"id":"self","imageReferences":["own.png","shared.png"]},
                {"id":"other","imageReferences":["shared.png"]}
            ])
            .to_string(),
        )
        .unwrap();
        let protected = store.protected_image_filenames(&["self".into()]).unwrap();
        assert!(!protected.contains("own.png"));
        assert!(protected.contains("shared.png"));
    }

    #[test]
    fn image_references_include_saved_exam_snapshots_but_not_pending_deletion_records() {
        let directory = tempfile::tempdir().unwrap();
        let root = directory.path();
        let store = NotebookStore::new(root.join("entries.json"), root.join("images"));
        store.save_entries(&[]).unwrap();
        std::fs::write(
            root.join("exam-sessions.json"),
            r#"[{"questions":[{"questionImages":["exam-question.png"],"figures":[{"image":"exam-figure.webp"}]}]}]"#,
        ).unwrap();
        std::fs::write(
            root.join("pending-deletions.json"),
            r#"[{"imageReferences":["undo-window.jpg"]}]"#,
        )
        .unwrap();

        let referenced = store.referenced_image_filenames().unwrap();
        let pending = store.pending_deletion_image_filenames().unwrap();

        assert!(referenced.contains("exam-question.png"));
        assert!(referenced.contains("exam-figure.webp"));
        assert!(!referenced.contains("undo-window.jpg"));
        assert!(pending.contains("undo-window.jpg"));
        assert!(store.is_referenced_image("exam-question.png").unwrap());
        assert!(store.is_referenced_image("undo-window.jpg").unwrap());
    }

    #[test]
    fn conditional_entry_save_rejects_a_stale_revision() {
        let directory = tempfile::tempdir().unwrap();
        let store = NotebookStore::new(
            directory.path().join("entries.json"),
            directory.path().join("images"),
        );
        let first = parse_entries_value(json!([{
            "id":"e1", "subject":"수학", "question":"첫 내용", "myAnswer":"", "correctAnswer":"", "createdAt":"a", "updatedAt":"a", "mastered":false
        }])).unwrap();
        store.save_entries(&first).unwrap();
        let revision = store.entries_revision().unwrap();
        let mut second = first.clone();
        second[0].memo = "다른 창의 수정".to_owned();
        store.save_entries(&second).unwrap();
        let error = store
            .save_entries_if_revision(&first, &revision)
            .unwrap_err();
        assert!(error.contains("다른 실행 창"));
        assert_eq!(store.load_entries().unwrap()[0].memo, "다른 창의 수정");
    }

    #[test]
    fn entries_snapshot_returns_document_and_revision_from_one_locked_read() {
        let directory = tempfile::tempdir().unwrap();
        let store = NotebookStore::new(
            directory.path().join("entries.json"),
            directory.path().join("images"),
        );
        let entries = parse_entries_value(json!([{
            "id":"e1", "subject":"수학", "question":"원자적 스냅샷", "myAnswer":"", "correctAnswer":"", "createdAt":"a", "updatedAt":"a", "mastered":false
        }])).unwrap();
        store.save_entries(&entries).unwrap();
        let (snapshot, revision) = store.entries_snapshot().unwrap();
        assert_eq!(snapshot[0].question, "원자적 스냅샷");
        assert_eq!(revision, store.entries_revision().unwrap());
    }

    #[test]
    fn staged_entry_commit_keeps_assets_staged_when_the_review_baseline_is_stale() {
        let entry = parse_entries_value(json!([{
            "id":"e1", "subject":"수학", "question":"1. 문제", "myAnswer":"", "correctAnswer":"", "createdAt":"a", "updatedAt":"baseline", "mastered":false
        }]))
        .unwrap()
        .pop()
        .unwrap();
        let directory = tempfile::tempdir().unwrap();
        let images = directory.path().join("images");
        std::fs::create_dir_all(&images).unwrap();
        let store = NotebookStore::new(directory.path().join("entries.json"), images.clone());
        store.save_entries(std::slice::from_ref(&entry)).unwrap();
        let assets = directory.path().join("staged-assets");
        std::fs::create_dir_all(&assets).unwrap();
        std::fs::write(assets.join("new-image.png"), [1_u8, 2, 3]).unwrap();

        let error = store
            .commit_staged_entry_update(&assets, "e1", "stale", entry)
            .unwrap_err();

        assert!(error.contains("변경"));
        assert!(assets.join("new-image.png").exists());
        assert!(!images.join("new-image.png").exists());
    }

    #[test]
    fn staged_entries_add_promotes_assets_and_entries_together() {
        let existing = parse_entries_value(json!([{
            "id":"e1", "subject":"수학", "question":"기존", "myAnswer":"", "correctAnswer":"", "createdAt":"a", "updatedAt":"b", "mastered":false
        }]))
        .unwrap()
        .pop()
        .unwrap();
        let added = parse_entries_value(json!([{
            "id":"e2", "subject":"수학", "question":"가져온 문제", "myAnswer":"", "correctAnswer":"", "createdAt":"c", "updatedAt":"d", "mastered":false
        }]))
        .unwrap()
        .pop()
        .unwrap();
        let directory = tempfile::tempdir().unwrap();
        let images = directory.path().join("images");
        std::fs::create_dir_all(&images).unwrap();
        let store = NotebookStore::new(directory.path().join("entries.json"), images.clone());
        store.save_entries(&[existing]).unwrap();
        let assets = directory.path().join("staged-assets");
        std::fs::create_dir_all(&assets).unwrap();
        std::fs::write(assets.join("new-image.png"), [1_u8, 2, 3]).unwrap();

        let filenames = store
            .commit_staged_entries_add(&assets, vec![added])
            .unwrap();

        assert_eq!(filenames.filenames, vec!["new-image.png"]);
        assert_eq!(filenames.revision, store.entries_revision().unwrap());
        assert!(images.join("new-image.png").exists());
        assert!(!assets.join("new-image.png").exists());
        assert_eq!(store.load_entries().unwrap()[0].id, "e2");
    }
}
