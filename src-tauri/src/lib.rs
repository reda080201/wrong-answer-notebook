mod ai;
mod ai_study_db;
mod backup;
mod dev_storage_bridge;
mod exam_submission;
mod image_references;
mod images;
mod import_assets;
mod integrity;
mod learning_catalog;
mod mcp_bridge;
mod mcp_bridge_contract;
mod notebook_catalog;
mod notebook_db;
mod notebook_store;
mod original_documents;
mod question_catalog;
mod question_search_index;
mod scoped_notebook;
mod storage;

pub use dev_storage_bridge::run_dev_storage_bridge;

pub(crate) use images::{
    image_path, images_dir, save_import_image_bytes_to_dir, validate_image_filename,
    validate_image_magic,
};
pub(crate) use storage::{
    app_dir, data_file, data_schema_file, load_settings_raw, settings_file, unix_time_string,
    write_bytes_atomic, write_json_atomic, CURRENT_DATA_SCHEMA_VERSION,
};

use serde::{Deserialize, Serialize};
use std::fs;
use std::path::Path;
use std::sync::Arc;
use tauri::Manager;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExplanationPart {
    pub id: String,
    #[serde(default)]
    pub text: String,
    #[serde(default)]
    pub images: Vec<String>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SheetFigureItem {
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub question_number: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub caption: String,
    #[serde(default)]
    pub image: Option<String>,
    #[serde(default = "default_figure_source")]
    pub source: String,
    #[serde(default)]
    pub needs_review: Option<bool>,
    /// Preserve forward-compatible figure metadata written by the frontend.
    #[serde(flatten)]
    pub extra: serde_json::Map<String, serde_json::Value>,
}

fn default_figure_source() -> String {
    "original".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WrongAnswerEntry {
    pub id: String,
    pub subject: String,
    #[serde(default)]
    pub title: String,
    pub question: String,
    #[serde(default)]
    pub question_images: Vec<String>,
    #[serde(default = "default_entry_kind")]
    pub entry_kind: String,
    #[serde(default)]
    pub difficult: bool,
    #[serde(default)]
    pub difficulty: String,
    pub my_answer: String,
    pub correct_answer: String,
    #[serde(default)]
    pub explanation: String,
    #[serde(default)]
    pub explanation_images: Vec<String>,
    #[serde(default)]
    pub explanation_parts: Vec<ExplanationPart>,
    #[serde(default)]
    pub memo: String,
    #[serde(default)]
    pub annotations: Vec<serde_json::Value>,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub answer_key: Vec<serde_json::Value>,
    #[serde(default)]
    pub figures: Vec<SheetFigureItem>,
    #[serde(default)]
    pub import_audit: Option<serde_json::Value>,
    #[serde(default)]
    pub rejected_notes: Vec<String>,
    #[serde(default)]
    pub review: Option<serde_json::Value>,
    #[serde(default)]
    pub checklist: Vec<serde_json::Value>,
    #[serde(default)]
    pub images: Vec<String>,
    pub created_at: String,
    pub updated_at: String,
    pub mastered: bool,
    #[serde(flatten)]
    pub extra: serde_json::Map<String, serde_json::Value>,
}

fn default_entry_kind() -> String {
    "wrong_answer".to_string()
}

#[tauri::command]
fn report_frontend_ready() -> Result<(), String> {
    let Ok(path) = std::env::var("WRONG_ANSWER_STARTUP_TRACE") else {
        return Ok(());
    };
    let path = std::path::PathBuf::from(path);
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    write_bytes_atomic(&path, unix_time_string().as_bytes())
}

#[cfg(windows)]
mod webview_memory;

#[tauri::command]
fn set_webview_idle(
    webview: tauri::Webview,
    idle: bool,
    trim_after_exam: Option<bool>,
) -> Result<(), String> {
    #[cfg(windows)]
    {
        webview_memory::set_idle(webview, idle, trim_after_exam.unwrap_or(false))
    }
    #[cfg(not(windows))]
    {
        let _ = (webview, idle, trim_after_exam);
        Ok(())
    }
}

/// MCP active-exam sharing consent parsed from active-exam-context.json.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ActiveExamContext {
    #[serde(default)]
    pub share_user_response: bool,
    #[serde(default)]
    pub share_scratch_note: bool,
    #[serde(default)]
    pub share_question_images: bool,
    #[serde(default)]
    pub share_source_page_images: bool,
    #[serde(default)]
    pub context_updated_at: Option<String>,
}

impl ActiveExamContext {
    pub fn from_value(value: &serde_json::Value) -> Self {
        serde_json::from_value(value.clone()).unwrap_or_default()
    }
}

#[tauri::command]
async fn list_notebook_entries(
    store: tauri::State<'_, Arc<notebook_store::NotebookStore>>,
    document: notebook_catalog::Document,
    entry_kind: Option<String>,
    offset: usize,
    limit: usize,
) -> Result<notebook_catalog::CatalogPage, String> {
    let store = Arc::clone(store.inner());
    tokio::task::spawn_blocking(move || {
        notebook_catalog::list(&store, document, entry_kind.as_deref(), offset, limit)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn browse_notebook_entries(
    store: tauri::State<'_, Arc<notebook_store::NotebookStore>>,
    entry_kind: String,
    subject: Option<String>,
    offset: usize,
    limit: usize,
    options: Option<notebook_catalog::EntryBrowseOptions>,
) -> Result<notebook_catalog::EntryPage, String> {
    let store = Arc::clone(store.inner());
    tokio::task::spawn_blocking(move || {
        notebook_catalog::entry_page_with_options(
            &store,
            &entry_kind,
            subject.as_deref(),
            offset,
            limit,
            &options.unwrap_or_default(),
        )
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn preview_notebook_entry(
    store: tauri::State<'_, Arc<notebook_store::NotebookStore>>,
    entry_id: String,
) -> Result<Option<notebook_catalog::EntryPreview>, String> {
    let store = Arc::clone(store.inner());
    tokio::task::spawn_blocking(move || notebook_catalog::entry_preview(&store, &entry_id))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn list_library_metadata(
    store: tauri::State<'_, Arc<notebook_store::NotebookStore>>,
    offset: usize,
) -> Result<notebook_catalog::LibraryMetadataPage, String> {
    let store = Arc::clone(store.inner());
    tokio::task::spawn_blocking(move || notebook_catalog::library_metadata(&store, offset))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn list_form_candidates(
    store: tauri::State<'_, Arc<notebook_store::NotebookStore>>,
    entry_kind: String,
    offset: usize,
) -> Result<Vec<serde_json::Value>, String> {
    let store = Arc::clone(store.inner());
    tokio::task::spawn_blocking(move || {
        notebook_catalog::form_candidates(&store, &entry_kind, offset)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn read_notebook_entry(
    store: tauri::State<'_, Arc<notebook_store::NotebookStore>>,
    entry_id: String,
) -> Result<Option<WrongAnswerEntry>, String> {
    let store = Arc::clone(store.inner());
    tokio::task::spawn_blocking(move || question_catalog::entry(&store, &entry_id))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn browse_learning_cards(
    store: tauri::State<'_, Arc<notebook_store::NotebookStore>>,
    request: learning_catalog::LearningQuery,
) -> Result<learning_catalog::LearningPage, String> {
    let store = Arc::clone(store.inner());
    tokio::task::spawn_blocking(move || learning_catalog::cards(&store, request))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn browse_learning_candidates(
    store: tauri::State<'_, Arc<notebook_store::NotebookStore>>,
    subject: Option<String>,
    query: String,
    offset: usize,
) -> Result<Vec<serde_json::Value>, String> {
    let store = Arc::clone(store.inner());
    tokio::task::spawn_blocking(move || {
        learning_catalog::candidates(&store, subject, query, offset)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn browse_learning_graph(
    store: tauri::State<'_, Arc<notebook_store::NotebookStore>>,
    offset: usize,
) -> Result<Vec<serde_json::Value>, String> {
    let store = Arc::clone(store.inner());
    tokio::task::spawn_blocking(move || learning_catalog::graph_rows(&store, offset))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn read_notebook_protection(
    store: tauri::State<'_, Arc<notebook_store::NotebookStore>>,
) -> Result<bool, String> {
    let store = Arc::clone(store.inner());
    tokio::task::spawn_blocking(move || {
        store.with_write_lock(|| {
            let root = store.root()?;
            let conn = notebook_db::open(root)?;
            notebook_catalog::reading_protected(root, &conn)
        })
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn browse_notebook_questions(
    store: tauri::State<'_, Arc<notebook_store::NotebookStore>>,
    groups: Vec<Vec<question_catalog::Term>>,
    subject: Option<String>,
    offset: usize,
    limit: usize,
    filters: Option<question_catalog::Filters>,
) -> Result<question_catalog::QuestionPage, String> {
    let store = Arc::clone(store.inner());
    tokio::task::spawn_blocking(move || match filters {
        Some(filters) => {
            question_catalog::page_filtered(&store, groups, subject, offset, limit, filters)
        }
        None => question_catalog::page(&store, groups, subject, offset, limit),
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn read_entry_for_edit(
    store: tauri::State<'_, Arc<notebook_store::NotebookStore>>,
    entry_id: String,
) -> Result<scoped_notebook::EntryForEdit, String> {
    let store = Arc::clone(store.inner());
    tokio::task::spawn_blocking(move || scoped_notebook::edit_snapshot(&store, &entry_id))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn save_scoped_entry(
    store: tauri::State<'_, Arc<notebook_store::NotebookStore>>,
    revision: String,
    patch: notebook_db::EntryPatch,
) -> Result<Option<String>, String> {
    let store = Arc::clone(store.inner());
    tokio::task::spawn_blocking(move || {
        notebook_db::patch_entries_with_guard(&store, &revision, vec![patch], true)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn save_scoped_entries(
    store: tauri::State<'_, Arc<notebook_store::NotebookStore>>,
    revision: String,
    patches: Vec<notebook_db::EntryPatch>,
) -> Result<Option<String>, String> {
    let store = Arc::clone(store.inner());
    tokio::task::spawn_blocking(move || {
        notebook_db::patch_entries_with_guard(&store, &revision, patches, true)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn remove_scoped_notebook_entry(
    store: tauri::State<'_, Arc<notebook_store::NotebookStore>>,
    entry_id: String,
    revision: String,
) -> Result<(), String> {
    let store = Arc::clone(store.inner());
    tokio::task::spawn_blocking(move || notebook_db::remove_scoped(&store, &entry_id, &revision))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn read_entry_exam_sessions(
    store: tauri::State<'_, Arc<notebook_store::NotebookStore>>,
    entry_id: String,
) -> Result<Vec<serde_json::Value>, String> {
    let store = Arc::clone(store.inner());
    tokio::task::spawn_blocking(move || scoped_notebook::read_sessions(&store, &entry_id, true))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn read_exam_history(
    store: tauri::State<'_, Arc<notebook_store::NotebookStore>>,
    entry_id: String,
    offset: usize,
) -> Result<scoped_notebook::HistoryPage, String> {
    let store = Arc::clone(store.inner());
    tokio::task::spawn_blocking(move || scoped_notebook::exam_history(&store, &entry_id, offset))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn read_exam_result(
    store: tauri::State<'_, Arc<notebook_store::NotebookStore>>,
    entry_id: String,
    session_id: String,
) -> Result<serde_json::Value, String> {
    let store = Arc::clone(store.inner());
    tokio::task::spawn_blocking(move || {
        scoped_notebook::exam_result(&store, &entry_id, &session_id)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn submit_scoped_exam(
    store: tauri::State<'_, Arc<notebook_store::NotebookStore>>,
    input: exam_submission::ExamSubmissionTransactionInput,
    expected: Option<String>,
) -> Result<exam_submission::ExamSubmissionTransactionResult, String> {
    let store = Arc::clone(store.inner());
    tokio::task::spawn_blocking(move || scoped_notebook::submit(&store, input, expected))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn load_notebook_entry(
    store: tauri::State<'_, Arc<notebook_store::NotebookStore>>,
    entry_id: String,
) -> Result<Option<WrongAnswerEntry>, String> {
    let store = Arc::clone(store.inner());
    tokio::task::spawn_blocking(move || store.get_entry(&entry_id))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
fn load_entries(
    app: tauri::AppHandle,
    store: tauri::State<'_, Arc<notebook_store::NotebookStore>>,
) -> Result<Vec<WrongAnswerEntry>, String> {
    exam_submission::reconcile_exam_submission(
        &store,
        &app_dir(&app)?.join("exam-sessions.json"),
        &app_dir(&app)?.join(exam_submission::EXAM_SUBMISSION_JOURNAL_FILE),
    )?;
    store.load_entries()
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct EntriesSnapshot {
    entries: Vec<WrongAnswerEntry>,
    revision: String,
}

#[tauri::command]
async fn load_entries_snapshot(
    app: tauri::AppHandle,
    store: tauri::State<'_, Arc<notebook_store::NotebookStore>>,
) -> Result<EntriesSnapshot, String> {
    let directory = app_dir(&app)?;
    let store = Arc::clone(store.inner());
    tokio::task::spawn_blocking(move || {
        exam_submission::reconcile_exam_submission(
            &store,
            &directory.join("exam-sessions.json"),
            &directory.join(exam_submission::EXAM_SUBMISSION_JOURNAL_FILE),
        )?;
        let (entries, revision) = store.entries_snapshot()?;
        Ok(EntriesSnapshot { entries, revision })
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn patch_notebook_entries(
    store: tauri::State<'_, Arc<notebook_store::NotebookStore>>,
    expected_revision: String,
    patches: Vec<notebook_db::EntryPatch>,
) -> Result<Option<String>, String> {
    let store = Arc::clone(store.inner());
    tokio::task::spawn_blocking(move || {
        notebook_db::patch_entries(&store, &expected_revision, patches)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
fn save_entries_if_revision(
    store: tauri::State<'_, Arc<notebook_store::NotebookStore>>,
    entries: Vec<WrongAnswerEntry>,
    expected_revision: String,
) -> Result<String, String> {
    store.save_entries_if_revision(&entries, &expected_revision)
}

#[tauri::command]
fn save_entries(
    app: tauri::AppHandle,
    store: tauri::State<'_, Arc<notebook_store::NotebookStore>>,
    entries: Vec<WrongAnswerEntry>,
) -> Result<(), String> {
    exam_submission::reconcile_exam_submission(
        &store,
        &app_dir(&app)?.join("exam-sessions.json"),
        &app_dir(&app)?.join(exam_submission::EXAM_SUBMISSION_JOURNAL_FILE),
    )?;
    store.save_entries(&entries)
}

#[tauri::command]
fn load_exam_sessions(
    app: tauri::AppHandle,
    store: tauri::State<'_, Arc<notebook_store::NotebookStore>>,
) -> Result<serde_json::Value, String> {
    exam_submission::reconcile_exam_submission(
        &store,
        &app_dir(&app)?.join("exam-sessions.json"),
        &app_dir(&app)?.join(exam_submission::EXAM_SUBMISSION_JOURNAL_FILE),
    )?;
    load_array_json_file(
        &app_dir(&app)?.join("exam-sessions.json"),
        "모의고사 세션 저장 형식이 올바르지 않습니다. 배열이어야 합니다.",
    )
}

#[tauri::command]
fn load_exam_corrections(app: tauri::AppHandle) -> Result<serde_json::Value, String> {
    read_exam_corrections(&app_dir(&app)?)
}

fn read_exam_corrections(directory: &std::path::Path) -> Result<serde_json::Value, String> {
    let value = load_array_json_file(
        &directory.join("exam-corrections.json"),
        "재채점 기록 형식을 확인할 수 없습니다.",
    )?;
    validate_persistent_store_value("exam-corrections.json", &value)?;
    Ok(value)
}

#[tauri::command]
fn append_exam_corrections(
    app: tauri::AppHandle,
    store: tauri::State<'_, Arc<notebook_store::NotebookStore>>,
    expected: Vec<serde_json::Value>,
    additions: Vec<serde_json::Value>,
) -> Result<(), String> {
    persist_exam_corrections(&app_dir(&app)?, &store, expected, additions)
}

fn persist_exam_corrections(
    directory: &std::path::Path,
    store: &notebook_store::NotebookStore,
    expected: Vec<serde_json::Value>,
    additions: Vec<serde_json::Value>,
) -> Result<(), String> {
    store.with_write_lock(|| {
        let current = read_exam_corrections(directory)?;
        if current.as_array() != Some(&expected) {
            return Err("재채점 기록이 변경되었습니다. 다시 미리 보세요.".into());
        }
        let updates = serde_json::Value::Array(additions);
        validate_persistent_store_value("exam-corrections.json", &updates)?;
        let sessions_path = directory.join("exam-sessions.json");
        exam_submission::reconcile_locked(
            store,
            &sessions_path,
            &directory.join(exam_submission::EXAM_SUBMISSION_JOURNAL_FILE),
        )?;
        let sessions =
            load_array_json_file(&sessions_path, "시험 기록 형식을 확인할 수 없습니다.")?;
        let sessions = sessions
            .as_array()
            .ok_or("시험 기록 형식을 확인할 수 없습니다.")?;
        let mut next = expected;
        for update in updates
            .as_array()
            .ok_or("재채점 기록을 확인할 수 없습니다.")?
        {
            let session = sessions
                .iter()
                .find(|session| {
                    session["id"] == update["sessionId"]
                        && session["updatedAt"] == update["submittedVersion"]
                        && session["status"] == "submitted"
                })
                .ok_or("제출 기록이 변경되었습니다. 다시 미리 보세요.")?;
            let questions = session["questions"]
                .as_array()
                .ok_or("시험 문항을 확인할 수 없습니다.")?;
            let mut matching = questions
                .iter()
                .filter(|item| item["id"] == update["questionId"]);
            let question = matching
                .next()
                .ok_or("재채점 대상 문항을 찾을 수 없습니다.")?;
            if matching.next().is_some() {
                return Err("재채점 대상 문항이 중복됩니다.".into());
            }
            let current_answer = next
                .iter()
                .rev()
                .find(|item| {
                    item["sessionId"] == update["sessionId"]
                        && item["submittedVersion"] == update["submittedVersion"]
                        && item["questionId"] == update["questionId"]
                })
                .map(|item| &item["answer"])
                .unwrap_or(&question["correctAnswer"]);
            if *current_answer != update["previousAnswer"]
                || update["answer"] == update["previousAnswer"]
            {
                return Err("채점 정답이 변경되었습니다. 다시 미리 보세요.".into());
            }
            next.push(update.clone());
        }
        write_json_atomic(
            &directory.join("exam-corrections.json"),
            &serde_json::Value::Array(next),
        )
    })
}

#[tauri::command]
fn save_exam_sessions(
    app: tauri::AppHandle,
    store: tauri::State<'_, Arc<notebook_store::NotebookStore>>,
    sessions: serde_json::Value,
) -> Result<(), String> {
    let sessions_path = app_dir(&app)?.join("exam-sessions.json");
    let journal_path = app_dir(&app)?.join(exam_submission::EXAM_SUBMISSION_JOURNAL_FILE);
    store.with_write_lock(|| {
        exam_submission::reconcile_locked(&store, &sessions_path, &journal_path)?;
        save_array_json_file(
            &sessions_path,
            &sessions,
            "모의고사 세션 저장 형식이 올바르지 않습니다. 배열이어야 합니다.",
        )
    })
}

#[tauri::command]
async fn save_exam_session(
    app: tauri::AppHandle,
    store: tauri::State<'_, Arc<notebook_store::NotebookStore>>,
    session: serde_json::Value,
    expected_updated_at: Option<String>,
) -> Result<(), String> {
    let directory = app_dir(&app)?;
    let store = Arc::clone(store.inner());
    tokio::task::spawn_blocking(move || {
        exam_submission::save_exam_session(
            &store,
            &directory.join("exam-sessions.json"),
            &directory.join(exam_submission::EXAM_SUBMISSION_JOURNAL_FILE),
            session,
            expected_updated_at.as_deref(),
        )
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
fn submit_exam_transaction(
    app: tauri::AppHandle,
    store: tauri::State<'_, Arc<notebook_store::NotebookStore>>,
    input: exam_submission::ExamSubmissionTransactionInput,
) -> Result<exam_submission::ExamSubmissionTransactionResult, String> {
    let directory = app_dir(&app)?;
    exam_submission::submit_exam_transaction(
        &store,
        &directory.join("exam-sessions.json"),
        &directory.join(exam_submission::EXAM_SUBMISSION_JOURNAL_FILE),
        input,
    )
}

fn ensure_data_schema_manifest(app: &tauri::AppHandle) -> Result<(), String> {
    let path = data_schema_file(app)?;
    if path.exists() {
        let raw = fs::read_to_string(&path).map_err(|e| e.to_string())?;
        let value: serde_json::Value = serde_json::from_str(&raw)
            .map_err(|e| format!("데이터 스키마를 읽지 못했습니다: {e}"))?;
        if value
            .get("schemaVersion")
            .and_then(serde_json::Value::as_u64)
            != Some(CURRENT_DATA_SCHEMA_VERSION as u64)
        {
            return Err("지원하지 않는 데이터 스키마 버전입니다.".into());
        }
        return Ok(());
    }
    let entries_path = data_file(app)?;
    if entries_path.exists() {
        let raw = fs::read_to_string(entries_path).map_err(|e| e.to_string())?;
        let document: serde_json::Value = serde_json::from_str(&raw)
            .map_err(|e| format!("entries.json을 읽지 못했습니다: {e}"))?;
        notebook_store::parse_versioned_entries_value(document)?;
    }
    let settings_path = settings_file(app)?;
    if settings_path.exists() {
        let raw = fs::read_to_string(settings_path).map_err(|e| e.to_string())?;
        let _: serde_json::Value = serde_json::from_str(&raw)
            .map_err(|e| format!("settings.json을 읽지 못했습니다: {e}"))?;
    }
    let value = serde_json::json!({
        "schemaVersion": CURRENT_DATA_SCHEMA_VERSION,
        "appVersion": env!("CARGO_PKG_VERSION"),
        "updatedAt": unix_time_string(),
    });
    write_json_atomic(&path, &value)
}

#[tauri::command]
fn load_generated_exams(app: tauri::AppHandle) -> Result<serde_json::Value, String> {
    let value = load_array_json_file(
        &app_dir(&app)?.join("generated-exams.json"),
        "생성 모의고사 저장 형식이 올바르지 않습니다. 배열이어야 합니다.",
    )?;
    validate_persistent_store_value("generated-exams.json", &value)?;
    Ok(value)
}

#[tauri::command]
async fn browse_exam_builder_sources(
    store: tauri::State<'_, Arc<notebook_store::NotebookStore>>,
    subject: Option<String>,
    ids: Option<Vec<String>>,
    offset: usize,
) -> Result<scoped_notebook::BuilderPage, String> {
    let store = Arc::clone(store.inner());
    tokio::task::spawn_blocking(move || {
        scoped_notebook::builder_sources(&store, subject, ids, offset)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn save_scoped_generated_exam(
    store: tauri::State<'_, Arc<notebook_store::NotebookStore>>,
    exam: serde_json::Value,
) -> Result<(), String> {
    let store = Arc::clone(store.inner());
    tokio::task::spawn_blocking(move || scoped_notebook::save_generated(&store, exam))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
fn save_generated_exams(app: tauri::AppHandle, exams: serde_json::Value) -> Result<(), String> {
    validate_persistent_store_value("generated-exams.json", &exams)?;
    let directory = app_dir(&app)?;
    notebook_store::with_shared_storage_lock(&directory, || {
        save_array_json_file(
            &directory.join("generated-exams.json"),
            &exams,
            "생성 모의고사 저장 형식이 올바르지 않습니다. 배열이어야 합니다.",
        )
    })
}

fn validate_array_json(
    value: serde_json::Value,
    error_message: &str,
) -> Result<serde_json::Value, String> {
    if value.is_array() {
        Ok(value)
    } else {
        Err(error_message.to_string())
    }
}

fn load_array_json_file(path: &Path, error_message: &str) -> Result<serde_json::Value, String> {
    let Some(raw) = notebook_db::read_file(path)? else {
        return Ok(serde_json::json!([]));
    };
    let value = serde_json::from_slice(&raw).map_err(|error| error.to_string())?;
    validate_array_json(value, error_message)
}

fn save_array_json_file(
    path: &Path,
    value: &serde_json::Value,
    error_message: &str,
) -> Result<(), String> {
    if !value.is_array() {
        return Err(error_message.to_owned());
    }
    if let (Some(root), Some(document)) = (
        path.parent(),
        path.file_name()
            .and_then(|name| name.to_str())
            .and_then(notebook_catalog::Document::for_filename),
    ) {
        if notebook_db::active(root) {
            return notebook_db::write_value(root, document, value).map(|_| ());
        }
    }
    let bytes = serde_json::to_vec(value).map_err(|error| error.to_string())?;
    write_bytes_atomic(path, &bytes)
}

#[tauri::command]
fn load_gpt_solution_roundtrip_drafts(app: tauri::AppHandle) -> Result<serde_json::Value, String> {
    let path = app_dir(&app)?.join("gpt-solution-drafts.json");
    if !path.exists() {
        return Ok(serde_json::json!([]));
    }
    let raw = fs::read_to_string(path).map_err(|error| error.to_string())?;
    let drafts: serde_json::Value =
        serde_json::from_str(&raw).map_err(|error| error.to_string())?;
    if !drafts.is_array() {
        return Err("GPT 해설 초안 형식이 올바르지 않습니다. 배열이어야 합니다.".into());
    }
    validate_persistent_store_value("gpt-solution-drafts.json", &drafts)?;
    Ok(drafts)
}

#[tauri::command]
fn save_gpt_solution_roundtrip_drafts(
    app: tauri::AppHandle,
    drafts: serde_json::Value,
) -> Result<(), String> {
    if !drafts.is_array() {
        return Err("GPT 해설 초안 형식이 올바르지 않습니다. 배열이어야 합니다.".into());
    }
    validate_persistent_store_value("gpt-solution-drafts.json", &drafts)?;
    write_json_atomic(&app_dir(&app)?.join("gpt-solution-drafts.json"), &drafts)
}

#[tauri::command]
fn load_review_sessions(app: tauri::AppHandle) -> Result<serde_json::Value, String> {
    let path = app_dir(&app)?.join("review-sessions.json");
    let value = load_array_json_file(
        &path,
        "복습 세션 저장 형식이 올바르지 않습니다. 배열이어야 합니다.",
    )?;
    validate_persistent_store_value("review-sessions.json", &value)?;
    Ok(value)
}

#[tauri::command]
fn save_review_sessions(app: tauri::AppHandle, sessions: serde_json::Value) -> Result<(), String> {
    let path = app_dir(&app)?.join("review-sessions.json");
    validate_persistent_store_value("review-sessions.json", &sessions)?;
    save_array_json_file(
        &path,
        &sessions,
        "복습 세션 저장 형식이 올바르지 않습니다. 배열이어야 합니다.",
    )
}

#[tauri::command]
fn load_pending_deletions(app: tauri::AppHandle) -> Result<serde_json::Value, String> {
    let path = app_dir(&app)?.join("pending-deletions.json");
    let value = load_array_json_file(
        &path,
        "삭제 대기 항목 형식이 올바르지 않습니다. 배열이어야 합니다.",
    )?;
    validate_persistent_store_value("pending-deletions.json", &value)?;
    Ok(value)
}

#[tauri::command]
fn save_pending_deletions(
    app: tauri::AppHandle,
    deletions: serde_json::Value,
) -> Result<(), String> {
    let path = app_dir(&app)?.join("pending-deletions.json");
    validate_persistent_store_value("pending-deletions.json", &deletions)?;
    save_array_json_file(
        &path,
        &deletions,
        "삭제 대기 항목 형식이 올바르지 않습니다. 배열이어야 합니다.",
    )
}

#[tauri::command]
fn load_knowledge_graph(app: tauri::AppHandle) -> Result<serde_json::Value, String> {
    let path = app_dir(&app)?.join("knowledge-graph.json");
    if !path.exists() {
        return Ok(serde_json::json!({ "entities": [], "relations": [], "questionLinks": [] }));
    }
    let raw = fs::read_to_string(path).map_err(|error| error.to_string())?;
    let value: serde_json::Value = serde_json::from_str(&raw).map_err(|error| error.to_string())?;
    validate_knowledge_graph_value(&value)?;
    Ok(value)
}

#[tauri::command]
fn save_knowledge_graph(app: tauri::AppHandle, graph: serde_json::Value) -> Result<(), String> {
    validate_knowledge_graph_value(&graph)?;
    write_json_atomic(&app_dir(&app)?.join("knowledge-graph.json"), &graph)
}

pub(crate) fn validate_knowledge_graph_value(value: &serde_json::Value) -> Result<(), String> {
    let object = value
        .as_object()
        .ok_or_else(|| "지식 그래프 저장 형식이 올바르지 않습니다. 객체여야 합니다.".to_string())?;
    for key in ["entities", "relations", "questionLinks"] {
        if !object.get(key).is_some_and(serde_json::Value::is_array) {
            return Err(format!("지식 그래프의 {key}는 배열이어야 합니다."));
        }
    }
    let valid_entity = ["concept", "person", "theory", "strategy", "topic", "work"];
    let valid_relation = [
        "related",
        "requires",
        "contrasts_with",
        "agrees_with",
        "rejects",
        "extends",
        "example_of",
        "tests",
        "associated_with",
    ];
    let valid_provenance = ["manual", "import", "ai_suggestion"];
    let empty_rows = Vec::new();
    let required_string = |row: &serde_json::Map<String, serde_json::Value>, key: &str| {
        row.get(key)
            .and_then(serde_json::Value::as_str)
            .is_some_and(|value| !value.trim().is_empty())
    };
    let mut entity_ids = std::collections::HashSet::new();
    for entity in object["entities"].as_array().unwrap_or(&empty_rows) {
        let row = entity
            .as_object()
            .ok_or_else(|| "지식 그래프 entity 형식이 올바르지 않습니다.".to_string())?;
        if !required_string(row, "id")
            || !required_string(row, "name")
            || !required_string(row, "createdAt")
            || !required_string(row, "updatedAt")
            || !row.get("aliases").is_some_and(|aliases| {
                aliases.as_array().is_some_and(|items| {
                    items
                        .iter()
                        .all(|item| item.as_str().is_some_and(|value| !value.trim().is_empty()))
                })
            })
            || !row
                .get("type")
                .and_then(serde_json::Value::as_str)
                .is_some_and(|v| valid_entity.contains(&v))
            || !row
                .get("provenance")
                .and_then(serde_json::Value::as_str)
                .is_some_and(|v| valid_provenance.contains(&v))
        {
            return Err("지식 그래프 entity 값이 올바르지 않습니다.".to_string());
        }
        if !entity_ids.insert(row["id"].as_str().unwrap().trim().to_string()) {
            return Err("지식 그래프 entity ID가 중복되었습니다.".to_string());
        }
    }
    let mut relation_ids = std::collections::HashSet::new();
    for relation in object["relations"].as_array().unwrap_or(&empty_rows) {
        let row = relation
            .as_object()
            .ok_or_else(|| "지식 그래프 relation 형식이 올바르지 않습니다.".to_string())?;
        if !required_string(row, "id")
            || !required_string(row, "fromEntityId")
            || !required_string(row, "toEntityId")
            || !required_string(row, "createdAt")
            || !required_string(row, "updatedAt")
            || row["fromEntityId"] == row["toEntityId"]
            || !entity_ids.contains(row["fromEntityId"].as_str().unwrap().trim())
            || !entity_ids.contains(row["toEntityId"].as_str().unwrap().trim())
            || !row
                .get("type")
                .and_then(serde_json::Value::as_str)
                .is_some_and(|v| valid_relation.contains(&v))
            || !row
                .get("provenance")
                .and_then(serde_json::Value::as_str)
                .is_some_and(|v| valid_provenance.contains(&v))
        {
            return Err("지식 그래프 relation 값이 올바르지 않습니다.".to_string());
        }
        if !relation_ids.insert(row["id"].as_str().unwrap().trim().to_string()) {
            return Err("지식 그래프 relation ID가 중복되었습니다.".to_string());
        }
    }
    let valid_question_relation = ["tests", "example_of", "associated_with"];
    let mut link_ids = std::collections::HashSet::new();
    for link in object["questionLinks"].as_array().unwrap_or(&empty_rows) {
        let row = link
            .as_object()
            .ok_or_else(|| "지식 그래프 question link 형식이 올바르지 않습니다.".to_string())?;
        if !required_string(row, "id")
            || !required_string(row, "entityId")
            || !required_string(row, "entryId")
            || !required_string(row, "questionNumber")
            || !required_string(row, "createdAt")
            || !entity_ids.contains(row["entityId"].as_str().unwrap().trim())
            || !row
                .get("relation")
                .and_then(serde_json::Value::as_str)
                .is_some_and(|value| valid_question_relation.contains(&value))
            || !row
                .get("provenance")
                .and_then(serde_json::Value::as_str)
                .is_some_and(|value| valid_provenance.contains(&value))
        {
            return Err("지식 그래프 question link 값이 올바르지 않습니다.".to_string());
        }
        if !link_ids.insert(row["id"].as_str().unwrap().trim().to_string()) {
            return Err("지식 그래프 question link ID가 중복되었습니다.".to_string());
        }
    }
    Ok(())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct LibraryFolder {
    id: String,
    name: String,
    #[serde(default)]
    parent_id: Option<String>,
    sort_order: i64,
    created_at: String,
    updated_at: String,
}

fn validate_library_folders(folders: &[LibraryFolder]) -> Result<(), String> {
    let mut ids = std::collections::HashSet::new();
    for folder in folders {
        if folder.id.trim().is_empty()
            || folder.name.trim().is_empty()
            || folder.created_at.trim().is_empty()
            || folder.updated_at.trim().is_empty()
        {
            return Err("폴더 데이터의 필수 값이 비어 있습니다.".into());
        }
        if !ids.insert(folder.id.trim()) {
            return Err("폴더 ID가 중복되었습니다.".into());
        }
        if folder.parent_id.as_deref().map(str::trim) == Some(folder.id.trim()) {
            return Err("폴더는 자기 자신을 부모로 가질 수 없습니다.".into());
        }
    }

    let by_id: std::collections::HashMap<&str, &LibraryFolder> = folders
        .iter()
        .map(|folder| (folder.id.trim(), folder))
        .collect();
    for folder in folders {
        let mut seen = std::collections::HashSet::new();
        let mut current = folder;
        while let Some(parent_id) = current.parent_id.as_deref().map(str::trim) {
            let parent = by_id
                .get(parent_id)
                .ok_or_else(|| "존재하지 않는 상위 폴더를 지정할 수 없습니다.".to_string())?;
            if !seen.insert(parent_id) {
                return Err("폴더를 자신의 하위 폴더로 이동할 수 없습니다.".into());
            }
            current = parent;
        }
    }
    Ok(())
}

pub(crate) fn validate_persistent_store_value(
    name: &str,
    value: &serde_json::Value,
) -> Result<(), String> {
    let items = value
        .as_array()
        .ok_or_else(|| format!("{name} 형식이 올바르지 않습니다. 배열이어야 합니다."))?;
    match name {
        "exam-sessions.json" => exam_submission::validate_sessions_value(value),
        "exam-corrections.json" => {
            let keys = [
                "sessionId",
                "submittedVersion",
                "questionId",
                "previousAnswer",
                "answer",
                "correctedAt",
            ];
            if items.iter().all(|item| {
                keys.iter().all(|key| {
                    item.get(*key)
                        .and_then(serde_json::Value::as_str)
                        .is_some_and(|value| !value.trim().is_empty())
                })
            }) {
                Ok(())
            } else {
                Err("재채점 기록에 필요한 값이 비어 있습니다.".into())
            }
        }
        "generated-exams.json" => {
            for item in items {
                let object = item
                    .as_object()
                    .ok_or_else(|| "생성 모의고사 항목이 객체가 아닙니다.".to_string())?;
                if object
                    .get("id")
                    .and_then(serde_json::Value::as_str)
                    .is_none()
                    || !object
                        .get("questions")
                        .is_some_and(serde_json::Value::is_array)
                {
                    return Err("생성 모의고사 항목의 필수 값이 올바르지 않습니다.".into());
                }
            }
            Ok(())
        }
        "gpt-solution-drafts.json" => {
            for item in items {
                let object = item
                    .as_object()
                    .ok_or_else(|| "GPT 해설 초안 항목이 객체가 아닙니다.".to_string())?;
                for key in ["id", "entryId", "status"] {
                    if object
                        .get(key)
                        .and_then(serde_json::Value::as_str)
                        .map(str::trim)
                        .filter(|value| !value.is_empty())
                        .is_none()
                    {
                        return Err(format!("GPT 해설 초안의 {key} 값이 올바르지 않습니다."));
                    }
                }
                if !object
                    .get("requestedQuestionNumbers")
                    .is_some_and(serde_json::Value::is_array)
                {
                    return Err(
                        "GPT 해설 초안의 requestedQuestionNumbers는 배열이어야 합니다.".into(),
                    );
                }
            }
            Ok(())
        }
        "review-sessions.json" => {
            for item in items {
                let object = item
                    .as_object()
                    .ok_or_else(|| "복습 세션 항목이 객체가 아닙니다.".to_string())?;
                for key in ["id", "mode", "createdAt", "updatedAt"] {
                    if object
                        .get(key)
                        .and_then(serde_json::Value::as_str)
                        .map(str::trim)
                        .filter(|value| !value.is_empty())
                        .is_none()
                    {
                        return Err(format!("복습 세션의 {key} 값이 올바르지 않습니다."));
                    }
                }
                for key in ["itemRefs", "completedItemKeys", "reviewEvents"] {
                    if !object.get(key).is_some_and(serde_json::Value::is_array) {
                        return Err(format!("복습 세션의 {key} 값은 배열이어야 합니다."));
                    }
                }
            }
            Ok(())
        }
        "pending-deletions.json" => {
            for item in items {
                let object = item
                    .as_object()
                    .ok_or_else(|| "삭제 대기 항목이 객체가 아닙니다.".to_string())?;
                for key in ["id", "requestedAt", "finalizeAfter"] {
                    if object
                        .get(key)
                        .and_then(serde_json::Value::as_str)
                        .map(str::trim)
                        .filter(|value| !value.is_empty())
                        .is_none()
                    {
                        return Err(format!("삭제 대기 항목의 {key} 값이 올바르지 않습니다."));
                    }
                }
                if !object
                    .get("entry")
                    .is_some_and(serde_json::Value::is_object)
                    || !object
                        .get("imageReferences")
                        .is_some_and(serde_json::Value::is_array)
                {
                    return Err(
                        "삭제 대기 항목의 entry 또는 imageReferences 값이 올바르지 않습니다."
                            .into(),
                    );
                }
            }
            Ok(())
        }
        "library-folders.json" => {
            let folders: Vec<LibraryFolder> =
                serde_json::from_value(value.clone()).map_err(|error| error.to_string())?;
            validate_library_folders(&folders)
        }
        _ => Ok(()),
    }
}

#[tauri::command]
fn load_library_folders(app: tauri::AppHandle) -> Result<Vec<LibraryFolder>, String> {
    let path = app_dir(&app)?.join("library-folders.json");
    if !path.exists() {
        return Ok(Vec::new());
    }
    let raw = fs::read_to_string(path).map_err(|error| error.to_string())?;
    let folders: Vec<LibraryFolder> =
        serde_json::from_str(&raw).map_err(|error| error.to_string())?;
    validate_library_folders(&folders)?;
    Ok(folders)
}

#[tauri::command]
fn save_library_folders(app: tauri::AppHandle, folders: Vec<LibraryFolder>) -> Result<(), String> {
    validate_library_folders(&folders)?;
    let value = serde_json::to_value(folders).map_err(|error| error.to_string())?;
    write_json_atomic(&app_dir(&app)?.join("library-folders.json"), &value)
}

#[tauri::command]
fn load_import_workspace_draft(app: tauri::AppHandle) -> Result<Option<serde_json::Value>, String> {
    let path = app_dir(&app)?.join("import-workspace-draft.json");
    if !path.exists() {
        return Ok(None);
    }
    let value: serde_json::Value =
        serde_json::from_slice(&fs::read(path).map_err(|error| error.to_string())?)
            .map_err(|error| error.to_string())?;
    if !value.is_object() {
        return Err("가져오기 작업실 초안은 객체여야 합니다.".into());
    }
    Ok(Some(value))
}

#[tauri::command]
fn save_import_workspace_draft(
    app: tauri::AppHandle,
    draft: serde_json::Value,
) -> Result<(), String> {
    if !draft.is_object() {
        return Err("가져오기 작업실 초안은 객체여야 합니다.".into());
    }
    write_json_atomic(&app_dir(&app)?.join("import-workspace-draft.json"), &draft)
}

#[tauri::command]
fn clear_import_workspace_draft(app: tauri::AppHandle) -> Result<(), String> {
    let path = app_dir(&app)?.join("import-workspace-draft.json");
    if path.exists() {
        fs::remove_file(path).map_err(|error| error.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn get_mcp_bridge_status(
    bridge: tauri::State<'_, Arc<mcp_bridge::McpBridgeManager>>,
) -> mcp_bridge::McpBridgeStatus {
    bridge.status()
}

#[tauri::command]
async fn set_mcp_bridge_enabled(
    bridge: tauri::State<'_, Arc<mcp_bridge::McpBridgeManager>>,
    enabled: bool,
    port: Option<u16>,
) -> Result<mcp_bridge::McpBridgeStatus, String> {
    let requested_port = port.unwrap_or(mcp_bridge::DEFAULT_MCP_PORT);
    if requested_port < 1024 {
        return Err("MCP 포트는 1024 이상이어야 합니다.".into());
    }
    // Settings persistence stays in the settings queue on the frontend. This
    // command owns only the live bridge so a runtime change cannot race a
    // separate full-settings write with an older snapshot.
    bridge.set_enabled(enabled, requested_port).await
}

#[tauri::command]
async fn test_mcp_bridge(
    bridge: tauri::State<'_, Arc<mcp_bridge::McpBridgeManager>>,
) -> Result<mcp_bridge::McpBridgeStatus, String> {
    bridge.test().await
}

/// Returns only a short-lived one-time code; the bearer credential never
/// crosses the Tauri command boundary or appears in settings.json.
#[tauri::command]
fn create_mcp_bridge_pairing(
    bridge: tauri::State<'_, Arc<mcp_bridge::McpBridgeManager>>,
) -> Result<serde_json::Value, String> {
    let code = bridge.create_pairing_code()?;
    let expires_at = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|value| value.as_millis() + 300_000)
        .unwrap_or(0)
        .to_string();
    let status = bridge.status();
    Ok(serde_json::json!({
        "code": code,
        "expiresAt": expires_at,
        "pairingUrl": format!("http://127.0.0.1:{}/pair", status.port),
        "mcpUrl": format!("http://127.0.0.1:{}/mcp", status.port),
        "bridgeUrl": format!("http://127.0.0.1:{}/mcp", status.port),
    }))
}

#[tauri::command]
fn rotate_mcp_bridge_credential(
    bridge: tauri::State<'_, Arc<mcp_bridge::McpBridgeManager>>,
) -> Result<mcp_bridge::McpBridgeStatus, String> {
    bridge.rotate_token()?;
    Ok(bridge.status())
}

#[tauri::command]
fn disconnect_mcp_bridge_clients(
    bridge: tauri::State<'_, Arc<mcp_bridge::McpBridgeManager>>,
) -> Result<mcp_bridge::McpBridgeStatus, String> {
    bridge.disconnect()?;
    Ok(bridge.status())
}

#[tauri::command]
fn sync_active_context(
    bridge: tauri::State<'_, Arc<mcp_bridge::McpBridgeManager>>,
    entry_id: Option<String>,
    question_number: Option<String>,
) {
    bridge.sync_active_context(entry_id, question_number);
}

#[tauri::command]
fn sync_active_exam_context(
    bridge: tauri::State<'_, Arc<mcp_bridge::McpBridgeManager>>,
    context: serde_json::Value,
) -> Result<(), String> {
    bridge.sync_active_exam_context(context)
}

#[tauri::command]
fn sync_active_export_context(
    bridge: tauri::State<'_, Arc<mcp_bridge::McpBridgeManager>>,
    context: serde_json::Value,
) -> Result<(), String> {
    bridge.sync_active_export_context(context)
}

#[tauri::command]
fn clear_mcp_shared_contexts(
    bridge: tauri::State<'_, Arc<mcp_bridge::McpBridgeManager>>,
) -> Result<(), String> {
    bridge.clear_shared_contexts()
}

#[tauri::command]
fn get_mcp_shared_context_status(
    bridge: tauri::State<'_, Arc<mcp_bridge::McpBridgeManager>>,
) -> mcp_bridge::McpSharedContextStatus {
    bridge.shared_context_status()
}

#[tauri::command]
fn load_settings(app: tauri::AppHandle) -> Result<serde_json::Value, String> {
    serde_json::from_str(&load_settings_raw(&app)?).map_err(|e| e.to_string())
}

#[tauri::command]
fn save_settings(app: tauri::AppHandle, mut settings: serde_json::Value) -> Result<(), String> {
    notebook_store::with_shared_storage_lock(&app_dir(&app)?, || {
        let stored: serde_json::Value =
            serde_json::from_str(&load_settings_raw(&app)?).map_err(|error| error.to_string())?;
        // Dedicated AI commands own these settings. An older view of general
        // settings must never overwrite the current provider or its profiles.
        if let (Some(target), Some(provider)) = (settings.as_object_mut(), stored.get("aiProvider"))
        {
            target.insert("aiProvider".to_owned(), provider.clone());
        }
        write_json_atomic(&settings_file(&app)?, &settings)
    })
}

#[cfg(test)]
#[allow(clippy::items_after_test_module)]
mod tests {
    use super::*;
    use crate::images::{
        extension_from_magic, resolve_import_image_extension, validate_image_header_bytes,
        validate_import_filename_hint, MAX_IMPORT_IMAGE_BYTES,
    };

    #[test]
    fn exam_corrections_keep_submissions_and_reject_partial_or_stale_changes() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path();
        let store =
            notebook_store::NotebookStore::new(path.join("entries.json"), path.join("images"));
        let sessions = serde_json::json!([{
            "id": "session", "status": "submitted", "updatedAt": "version",
            "questions": [{"id": "question", "correctAnswer": "A"}]
        }]);
        write_json_atomic(&path.join("exam-sessions.json"), &sessions).unwrap();
        let correction = serde_json::json!({
            "sessionId": "session", "submittedVersion": "version", "questionId": "question",
            "previousAnswer": "A", "answer": "B", "correctedAt": "2026-12-30T09:00:00Z"
        });
        let mut invalid = correction.clone();
        invalid["questionId"] = serde_json::json!("missing");
        assert!(
            persist_exam_corrections(path, &store, vec![], vec![correction.clone(), invalid])
                .is_err()
        );
        assert_eq!(read_exam_corrections(path).unwrap(), serde_json::json!([]));
        persist_exam_corrections(path, &store, vec![], vec![correction.clone()]).unwrap();
        assert!(persist_exam_corrections(path, &store, vec![], vec![correction.clone()]).is_err());
        assert_eq!(
            read_exam_corrections(path).unwrap(),
            serde_json::json!([correction])
        );
        assert_eq!(
            load_array_json_file(&path.join("exam-sessions.json"), "").unwrap(),
            sessions
        );
    }

    fn sample_entry() -> WrongAnswerEntry {
        WrongAnswerEntry {
            id: "1".into(),
            subject: "수학".into(),
            title: "테스트".into(),
            question: "문제".into(),
            question_images: vec![],
            entry_kind: "wrong_answer".into(),
            difficult: false,
            difficulty: "none".into(),
            my_answer: "".into(),
            correct_answer: "".into(),
            explanation: "".into(),
            explanation_images: vec![],
            explanation_parts: vec![],
            memo: "".into(),
            annotations: vec![],
            tags: vec![],
            answer_key: vec![],
            figures: vec![],
            import_audit: None,
            rejected_notes: vec![],
            review: None,
            checklist: vec![],
            images: vec![],
            created_at: "2026-01-01T00:00:00.000Z".into(),
            updated_at: "2026-01-01T00:00:00.000Z".into(),
            mastered: false,
            extra: serde_json::Map::new(),
        }
    }

    #[test]
    fn import_image_byte_limit_is_25mb() {
        assert_eq!(MAX_IMPORT_IMAGE_BYTES, 25 * 1024 * 1024);
    }

    #[test]
    fn knowledge_graph_validation_rejects_malformed_children_and_dangling_references() {
        let valid = serde_json::json!({
            "entities": [{ "id": "e1", "name": "정언 명령", "type": "concept", "aliases": [], "provenance": "manual", "createdAt": "2026-01-01T00:00:00.000Z", "updatedAt": "2026-01-01T00:00:00.000Z" }],
            "relations": [],
            "questionLinks": [{ "id": "q1", "entityId": "e1", "entryId": "entry-1", "questionNumber": "9", "relation": "tests", "provenance": "manual", "createdAt": "2026-01-01T00:00:00.000Z" }]
        });
        assert!(validate_knowledge_graph_value(&valid).is_ok());
        assert!(validate_knowledge_graph_value(&serde_json::json!({ "hello": "world" })).is_err());
        assert!(validate_knowledge_graph_value(&serde_json::json!({
            "entities": valid["entities"].clone(), "relations": [],
            "questionLinks": [{ "id": "q1", "entityId": "missing", "entryId": "entry-1", "questionNumber": "9", "relation": "tests", "provenance": "manual", "createdAt": "2026-01-01T00:00:00.000Z" }]
        })).is_err());
    }

    #[test]
    fn ai_image_limits_remain_unchanged() {
        assert_eq!(ai::MAX_AI_IMAGE_BYTES, 10 * 1024 * 1024);
        assert_eq!(ai::MAX_AI_IMAGE_COUNT, 20);
        assert_eq!(ai::MAX_AI_IMAGE_TOTAL_BYTES, 14 * 1024 * 1024);
    }

    #[test]
    fn similar_question_request_rejects_unknown_or_sensitive_fields() {
        let valid = serde_json::json!({
            "context": { "sourceId": "source", "concepts": [], "tags": [], "keywords": [] },
            "candidates": [{ "candidateId": "entry:1", "questionText": "문제", "subject": "수학", "hasExplanation": false }]
        });
        assert!(serde_json::from_value::<ai::SimilarQuestionRankingRequest>(valid).is_ok());

        let invalid = serde_json::json!({
            "context": { "sourceId": "source", "concepts": [], "tags": [], "keywords": [], "memo": "사용자 메모" },
            "candidates": [{ "candidateId": "entry:1", "questionText": "문제", "subject": "수학", "hasExplanation": false }]
        });
        assert!(serde_json::from_value::<ai::SimilarQuestionRankingRequest>(invalid).is_err());
    }

    #[test]
    fn rejects_non_array_exam_session_and_generated_exam_shapes() {
        let session_error = "모의고사 세션 저장 형식이 올바르지 않습니다. 배열이어야 합니다.";
        let generated_error = "생성 모의고사 저장 형식이 올바르지 않습니다. 배열이어야 합니다.";
        assert_eq!(
            validate_array_json(serde_json::json!([]), session_error).unwrap(),
            serde_json::json!([])
        );
        assert_eq!(
            validate_array_json(serde_json::json!([]), generated_error).unwrap(),
            serde_json::json!([])
        );
        assert_eq!(
            validate_array_json(serde_json::json!({}), session_error).unwrap_err(),
            session_error
        );
        assert_eq!(
            validate_array_json(serde_json::json!({}), generated_error).unwrap_err(),
            generated_error
        );
    }

    #[test]
    fn rejects_non_array_save_payload_without_changing_existing_file() {
        let dir = tempfile::tempdir().expect("tempdir");
        let path = dir.path().join("exam-sessions.json");
        fs::write(&path, br#"[{"id":"existing"}]"#).expect("write existing payload");

        let error = save_array_json_file(
            &path,
            &serde_json::json!({}),
            "모의고사 세션 저장 형식이 올바르지 않습니다. 배열이어야 합니다.",
        )
        .expect_err("object payload must be rejected");

        assert!(error.contains("배열이어야 합니다"));
        assert_eq!(
            fs::read(&path).expect("read existing payload"),
            br#"[{"id":"existing"}]"#
        );
    }

    #[test]
    fn rejects_non_array_load_payload_and_accepts_empty_array() {
        let dir = tempfile::tempdir().expect("tempdir");
        let path = dir.path().join("generated-exams.json");
        fs::write(&path, b"{}").expect("write malformed shape");
        let error = load_array_json_file(
            &path,
            "생성 모의고사 저장 형식이 올바르지 않습니다. 배열이어야 합니다.",
        )
        .expect_err("object payload must be rejected");
        assert!(error.contains("배열이어야 합니다"));

        fs::write(&path, b"[]").expect("write empty array");
        assert_eq!(
            load_array_json_file(&path, "shape error").unwrap(),
            serde_json::json!([])
        );
    }

    #[test]
    fn validates_image_filenames() {
        assert!(validate_image_filename("abc.png").is_ok());
        assert!(validate_image_filename("abc.JPG").is_ok());
        assert!(validate_image_filename("../abc.png").is_err());
        assert!(validate_image_filename("nested/abc.png").is_err());
        assert!(validate_image_filename("nested\\abc.png").is_err());
        assert!(validate_image_filename("abc.txt").is_err());
        assert!(validate_image_filename("").is_err());
    }

    #[test]
    fn validates_image_headers() {
        assert!(validate_image_header_bytes(
            &[0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a],
            "png"
        )
        .is_ok());
        assert!(validate_image_header_bytes(&[0xff, 0xd8, 0xff], "jpg").is_ok());
        assert!(validate_image_header_bytes(b"not an image", "png").is_err());
    }

    #[test]
    fn detects_image_extension_from_magic_bytes() {
        let png = [0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a];
        assert_eq!(extension_from_magic(&png), Some("png"));
        assert_eq!(extension_from_magic(&[0xff, 0xd8, 0xff]), Some("jpeg"));
        assert_eq!(extension_from_magic(b"GIF89a"), Some("gif"));
        assert!(extension_from_magic(b"not-an-image").is_none());
    }

    #[test]
    fn resolves_import_image_extension_from_filename_mime_or_magic() {
        let png = [0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a];
        assert_eq!(
            resolve_import_image_extension(Some("scan.png"), None, &png).unwrap(),
            "png"
        );
        assert_eq!(
            resolve_import_image_extension(None, Some("image/png"), &png).unwrap(),
            "png"
        );
        assert_eq!(
            resolve_import_image_extension(None, None, &png).unwrap(),
            "png"
        );
        assert!(resolve_import_image_extension(Some("scan.txt"), None, &png).is_err());
        assert!(resolve_import_image_extension(Some("scan.jpg"), None, &png).is_err());
        assert!(
            resolve_import_image_extension(None, Some("image/png"), &[0xff, 0xd8, 0xff]).is_err()
        );
    }

    #[test]
    fn rejects_unsafe_import_filename_hints() {
        assert!(validate_import_filename_hint("../scan.png").is_err());
        assert!(validate_import_filename_hint("nested/scan.png").is_err());
        assert!(validate_import_filename_hint("scan.png").is_ok());
    }

    #[test]
    fn saves_import_image_bytes_atomically() {
        let dir = tempfile::tempdir().expect("tempdir");
        let png = base64::Engine::decode(&base64::engine::general_purpose::STANDARD, "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGNgAAIAAAUAAXpeqz8AAAAASUVORK5CYII=").unwrap();

        let filename =
            save_import_image_bytes_to_dir(dir.path(), &png, Some("import.png"), Some("image/png"))
                .expect("save import image");

        assert!(filename.ends_with(".png"));
        let saved = fs::read(dir.path().join(&filename)).expect("read saved image");
        assert_eq!(saved, png);
    }

    #[test]
    fn rejects_oversized_import_image_bytes() {
        let dir = tempfile::tempdir().expect("tempdir");
        let oversized = vec![0u8; (MAX_IMPORT_IMAGE_BYTES + 1) as usize];

        let oversize_err =
            save_import_image_bytes_to_dir(dir.path(), &oversized, Some("big.png"), None)
                .expect_err("oversized image");
        assert!(oversize_err.contains("25MB"));

        let empty_err = save_import_image_bytes_to_dir(dir.path(), &[], Some("empty.png"), None)
            .expect_err("empty image");
        assert!(empty_err.contains("비어"));
    }

    #[test]
    fn maps_vision_mime_types_and_rejects_gif() {
        assert_eq!(ai::vision_image_mime("page.png").unwrap(), "image/png");
        assert_eq!(ai::vision_image_mime("page.JPG").unwrap(), "image/jpeg");
        assert_eq!(ai::vision_image_mime("page.webp").unwrap(), "image/webp");
        assert!(ai::vision_image_mime("page.gif").is_err());
    }

    #[test]
    fn builds_gemini_inline_data_part() {
        let part = ai::gemini_inline_data_part("image/png", b"png");
        assert_eq!(part["inline_data"]["mime_type"], "image/png");
        assert_eq!(part["inline_data"]["data"], "cG5n");
    }

    #[test]
    fn collects_figure_images() {
        let mut entry = sample_entry();
        entry.extra.insert(
            "sourcePageImages".into(),
            serde_json::json!(["source-page.png"]),
        );
        entry.extra.insert(
            "learningBlocks".into(),
            serde_json::json!([{ "images": ["block.png"] }]),
        );
        entry.extra.insert(
            "supplementalResources".into(),
            serde_json::json!([{ "images": ["supplemental.png"] }]),
        );
        entry.figures = vec![SheetFigureItem {
            id: "figure-1".into(),
            question_number: "1".into(),
            title: "그림".into(),
            caption: "검사용 그림".into(),
            image: Some("figure.png".into()),
            source: "original".into(),
            needs_review: None,
            extra: serde_json::Map::new(),
        }];
        entry.figures[0].extra.insert(
            "original".into(),
            serde_json::json!({ "sourcePageImage": "figure-source.png" }),
        );

        let filenames = notebook_store::collect_entry_image_filenames(&entry);
        assert!(filenames.contains("figure.png"));
        assert!(filenames.contains("source-page.png"));
        assert!(filenames.contains("block.png"));
        assert!(filenames.contains("supplemental.png"));
        assert!(filenames.contains("figure-source.png"));
    }

    #[test]
    fn active_exam_context_defaults_share_flags_to_false() {
        let ctx = ActiveExamContext::from_value(&serde_json::json!({}));
        assert!(!ctx.share_user_response);
        assert!(!ctx.share_scratch_note);
        assert!(!ctx.share_question_images);
        assert!(!ctx.share_source_page_images);
        assert!(ctx.context_updated_at.is_none());
    }

    #[test]
    fn active_exam_context_deserializes_share_fields_tolerantly() {
        let value = serde_json::json!({
            "sessionId": "s1",
            "shareUserResponse": true,
            "shareQuestionImages": true,
            "unknownField": 123,
            "contextUpdatedAt": "2026-01-01T00:00:00Z"
        });
        let ctx = ActiveExamContext::from_value(&value);
        assert!(ctx.share_user_response);
        assert!(!ctx.share_scratch_note);
        assert!(ctx.share_question_images);
        assert!(!ctx.share_source_page_images);
        assert_eq!(
            ctx.context_updated_at.as_deref(),
            Some("2026-01-01T00:00:00Z")
        );
    }

    #[test]
    fn writes_entries_atomically() {
        let dir = tempfile::tempdir().expect("tempdir");
        let path = dir.path().join("entries.json");
        let entries = vec![sample_entry()];
        let store = notebook_store::NotebookStore::new(path.clone(), dir.path().join("images"));

        store.save_entries(&entries).expect("write entries");

        let saved: serde_json::Value =
            serde_json::from_slice(&fs::read(path).expect("read entries")).expect("valid JSON");
        assert_eq!(
            saved["schemaVersion"],
            notebook_store::ENTRIES_SCHEMA_VERSION
        );
        assert_eq!(saved["entries"][0]["subject"], "수학");
        assert_eq!(saved["entries"][0]["entryKind"], "wrong_answer");
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_fs::init())
        .setup(|app| {
            #[cfg(desktop)]
            {
                app.handle().plugin(tauri_plugin_process::init())?;
                app.handle()
                    .plugin(tauri_plugin_updater::Builder::new().build())?;
            }
            let handle = app.handle().clone();
            if let Err(error) = ensure_data_schema_manifest(&handle) {
                eprintln!("data schema validation deferred: {error}");
            }
            let store = Arc::new(notebook_store::NotebookStore::new(
                data_file(&handle).map_err(std::io::Error::other)?,
                images_dir(&handle).map_err(std::io::Error::other)?,
            ));
            if let Err(error) = notebook_db::migrate(&store) {
                eprintln!("SQLite storage initialization failed: {error}");
            }
            let bridge = Arc::new(mcp_bridge::McpBridgeManager::new(
                Arc::clone(&store),
                app_dir(&handle).map_err(std::io::Error::other)?,
            ));
            if let Err(error) = bridge.clear_shared_contexts() {
                eprintln!("MCP shared context cleanup deferred: {error}");
            }
            // A saved enabled flag is honored only in the desktop process. The
            // bridge still binds exclusively to 127.0.0.1 and requires keyring auth.
            let should_start = load_settings_raw(&handle)
                .ok()
                .and_then(|raw| serde_json::from_str::<serde_json::Value>(&raw).ok())
                .and_then(|settings| {
                    settings
                        .get("mcpBridge")
                        .and_then(|value| value.get("enabled"))
                        .and_then(|value| value.as_bool())
                })
                .unwrap_or(false);
            if should_start {
                let bridge_to_start = Arc::clone(&bridge);
                let saved_port = load_settings_raw(&handle)
                    .ok()
                    .and_then(|raw| serde_json::from_str::<serde_json::Value>(&raw).ok())
                    .and_then(|settings| {
                        settings
                            .get("mcpBridge")
                            .and_then(|value| value.get("port"))
                            .and_then(|value| value.as_u64())
                    })
                    .and_then(|value| u16::try_from(value).ok())
                    .unwrap_or(mcp_bridge::DEFAULT_MCP_PORT);
                tauri::async_runtime::spawn(async move {
                    let _ = bridge_to_start.set_enabled(true, saved_port).await;
                });
            }
            app.manage(store);
            app.manage(bridge);
            app.manage(Arc::new(
                question_search_index::QuestionSearchIndex::default(),
            ));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            load_entries,
            list_notebook_entries,
            browse_notebook_entries,
            preview_notebook_entry,
            list_library_metadata,
            list_form_candidates,
            read_notebook_entry,
            read_notebook_protection,
            browse_learning_cards,
            browse_learning_candidates,
            browse_learning_graph,
            browse_notebook_questions,
            read_entry_for_edit,
            save_scoped_entry,
            save_scoped_entries,
            remove_scoped_notebook_entry,
            read_entry_exam_sessions,
            read_exam_history,
            read_exam_result,
            submit_scoped_exam,
            load_notebook_entry,
            patch_notebook_entries,
            question_search_index::build_question_search_index,
            question_search_index::query_question_search_index,
            load_entries_snapshot,
            save_entries_if_revision,
            save_entries,
            load_exam_sessions,
            load_exam_corrections,
            append_exam_corrections,
            save_exam_sessions,
            save_exam_session,
            submit_exam_transaction,
            load_generated_exams,
            save_generated_exams,
            save_scoped_generated_exam,
            browse_exam_builder_sources,
            load_gpt_solution_roundtrip_drafts,
            save_gpt_solution_roundtrip_drafts,
            load_review_sessions,
            save_review_sessions,
            load_pending_deletions,
            save_pending_deletions,
            load_knowledge_graph,
            save_knowledge_graph,
            load_library_folders,
            save_library_folders,
            load_import_workspace_draft,
            save_import_workspace_draft,
            clear_import_workspace_draft,
            load_settings,
            save_settings,
            ai::get_ai_provider_status,
            ai::save_ai_provider_config,
            ai::save_ai_provider_key,
            ai::clear_ai_provider_key,
            ai::generate_import_with_ai,
            ai::request_study_ai,
            ai::cancel_study_ai,
            ai::load_ai_study_store,
            ai::save_ai_study_store,
            ai::read_ai_study_record,
            ai::mutate_ai_study_record,
            ai::test_ai_provider_connection,
            ai::rank_similar_questions_with_ai,
            images::save_import_image_bytes,
            import_assets::create_import_asset_session,
            import_assets::stage_import_asset_bytes,
            import_assets::read_import_asset_preview,
            original_documents::store_original_document,
            original_documents::read_original_document,
            import_assets::commit_import_asset_session,
            import_assets::commit_import_asset_session_entry,
            import_assets::commit_import_asset_session_entries,
            import_assets::append_scoped_notebook_entries,
            import_assets::discard_import_asset_session,
            import_assets::validate_import_asset_session,
            import_assets::cleanup_stale_import_asset_sessions,
            images::save_image_from_dialog,
            images::save_images_from_dialog,
            images::get_image_file_path,
            images::read_image_thumbnail,
            images::delete_image,
            backup::create_backup_zip,
            backup::create_auto_backup,
            backup::create_pre_update_backup,
            backup::restore_backup_zip,
            integrity::run_integrity_check,
            integrity::cleanup_orphan_images,
            integrity::preview_orphan_images,
            get_mcp_bridge_status,
            set_mcp_bridge_enabled,
            test_mcp_bridge,
            create_mcp_bridge_pairing,
            rotate_mcp_bridge_credential,
            disconnect_mcp_bridge_clients,
            sync_active_context,
            sync_active_exam_context,
            sync_active_export_context,
            clear_mcp_shared_contexts,
            get_mcp_shared_context_status,
            report_frontend_ready,
            set_webview_idle,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
