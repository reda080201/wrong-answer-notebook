//! Canonical desktop database. Legacy JSON is imported once and retained as
//! recovery input. Portable backups export the current database records.
use crate::notebook_catalog::{insert_document, Document, SCHEMA};
use crate::{exam_submission, notebook_store::NotebookStore};
use rusqlite::{params, Connection, OpenFlags, OptionalExtension, Transaction};
use serde::{de::DeserializeOwned, Serialize};
use serde_json::{json, Value};
use std::{fs, path::Path, time::Duration};

const FILE: &str = "notebook-v1.sqlite3";
const MARKER: &str = ".notebook-sqlite-v1";
const DOCUMENTS: [Document; 3] = [Document::Entries, Document::Sessions, Document::Generated];

fn error(e: impl std::fmt::Display) -> String {
    e.to_string()
}

pub(crate) fn active(root: &Path) -> bool {
    [FILE, MARKER].iter().any(|name| {
        !matches!(fs::symlink_metadata(root.join(name)), Err(e) if e.kind() == std::io::ErrorKind::NotFound)
    })
}

pub(crate) fn open(root: &Path) -> Result<Connection, String> {
    let connection =
        Connection::open_with_flags(root.join(FILE), OpenFlags::SQLITE_OPEN_READ_WRITE)
            .map_err(|e| format!("노트 SQLite 데이터베이스를 열지 못했습니다: {e}"))?;
    connection
        .busy_timeout(Duration::from_secs(5))
        .map_err(error)?;
    connection
        .pragma_update(None, "secure_delete", true)
        .map_err(error)?;
    let version: u32 = connection
        .pragma_query_value(None, "user_version", |row| row.get(0))
        .map_err(error)?;
    if version != 1 {
        return Err(format!("지원하지 않는 노트 SQLite 버전입니다: {version}"));
    }
    Ok(connection)
}

pub(crate) fn migrate(store: &NotebookStore) -> Result<(), String> {
    store.with_write_lock(|| migrate_locked(store))
}

fn migrate_locked(store: &NotebookStore) -> Result<(), String> {
    let root = store.root()?;
    if active(root) {
        open(root)?.execute_batch("CREATE INDEX IF NOT EXISTS catalog_entry_order
            ON records(entry_kind,json_extract(summary,'$.updatedAt') DESC,ordinal) WHERE document='entries.json';").map_err(error)?;
        return Ok(());
    }
    exam_submission::reconcile_locked(
        store,
        &root.join(Document::Sessions.filename()),
        &root.join(exam_submission::EXAM_SUBMISSION_JOURNAL_FILE),
    )?;
    let mut sources = Vec::with_capacity(DOCUMENTS.len());
    for document in DOCUMENTS {
        let bytes = match fs::read(root.join(document.filename())) {
            Ok(bytes) => bytes,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => b"[]".to_vec(),
            Err(e) => return Err(error(e)),
        };
        sources.push((document, bytes));
    }
    let temp = prepare_database(
        root,
        sources
            .iter()
            .map(|(document, bytes)| (*document, bytes.as_slice())),
        None,
    )?;
    temp.persist_noclobber(root.join(FILE)).map_err(error)?;
    crate::write_bytes_atomic(&root.join(MARKER), b"1")?;
    Ok(())
}

fn prepare_database<'a>(
    root: &Path,
    sources: impl IntoIterator<Item = (Document, &'a [u8])>,
    ai_study: Option<&[u8]>,
) -> Result<tempfile::TempPath, String> {
    let temp = tempfile::NamedTempFile::new_in(root)
        .map_err(error)?
        .into_temp_path();
    let mut connection = Connection::open(&temp).map_err(error)?;
    connection.execute_batch(SCHEMA).map_err(error)?;
    let tx = connection.transaction().map_err(error)?;
    for (document, bytes) in sources {
        replace(&tx, document, bytes)?;
    }
    if let Some(bytes) = ai_study {
        crate::ai_study_db::replace(&tx, bytes)?;
    }
    tx.pragma_update(None, "user_version", 1).map_err(error)?;
    tx.commit().map_err(error)?;
    let check: String = connection
        .query_row("PRAGMA integrity_check(1)", [], |r| r.get(0))
        .map_err(error)?;
    if check != "ok" {
        return Err(format!("SQLite 이전 무결성 검사 실패: {check}"));
    }
    drop(connection);
    Ok(temp)
}

#[cfg(test)]
pub(crate) fn restore(root: &Path, sources: [(Document, &[u8]); 3]) -> Result<(), String> {
    restore_with_ai(root, sources, None)
}

pub(crate) fn restore_with_ai(
    root: &Path,
    sources: [(Document, &[u8]); 3],
    ai_study: Option<&[u8]>,
) -> Result<(), String> {
    let path = root.join(FILE);
    match fs::metadata(&path) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            // A portable ZIP is sufficient to recover even when the database
            // is missing. The migration marker is kept to block stale JSON.
            let temp = prepare_database(root, sources, ai_study)?;
            temp.persist_noclobber(path).map_err(error)?;
            return Ok(());
        }
        Err(e) => return Err(error(e)),
        Ok(_) => {}
    }
    let mut connection = match open(root) {
        Ok(connection) => connection,
        Err(original_error) => {
            let probe = Connection::open_with_flags(&path, OpenFlags::SQLITE_OPEN_READ_ONLY)
                .and_then(|conn| {
                    conn.pragma_query_value::<u32, _>(None, "user_version", |row| row.get(0))
                });
            let damaged = matches!(probe, Err(rusqlite::Error::SqliteFailure(code, _))
                if matches!(code.code, rusqlite::ErrorCode::DatabaseCorrupt | rusqlite::ErrorCode::NotADatabase));
            if !damaged
                || ["-journal", "-wal", "-shm"]
                    .iter()
                    .any(|suffix| root.join(format!("{FILE}{suffix}")).exists())
            {
                return Err(original_error);
            }
            let temp = prepare_database(root, sources, ai_study)?;
            let archived = root.join(format!("notebook-damaged-{}.sqlite3", uuid::Uuid::new_v4()));
            fs::copy(&path, &archived).map_err(error)?;
            fs::OpenOptions::new()
                .read(true)
                .write(true)
                .open(&archived)
                .and_then(|file| file.sync_all())
                .map_err(error)?;
            temp.persist(path).map_err(error)?;
            return Ok(());
        }
    };
    let tx = connection.transaction().map_err(error)?;
    for (document, bytes) in sources {
        replace(&tx, document, bytes)?;
    }
    if let Some(bytes) = ai_study {
        crate::ai_study_db::replace(&tx, bytes)?;
    }
    tx.commit().map_err(error)
}

pub(crate) fn visit_records<T: DeserializeOwned>(
    connection: &Connection,
    document: Document,
    mut visit: impl FnMut(T) -> Result<(), String>,
) -> Result<(), String> {
    let mut stmt = connection
        .prepare("SELECT payload FROM records WHERE document=?1 ORDER BY ordinal")
        .map_err(error)?;
    let mut rows = stmt.query([document.filename()]).map_err(error)?;
    while let Some(row) = rows.next().map_err(error)? {
        let payload = row.get_ref(0).map_err(error)?.as_str().map_err(error)?;
        visit(serde_json::from_str(payload).map_err(error)?)?;
    }
    Ok(())
}

pub(crate) fn records<T: DeserializeOwned>(
    connection: &Connection,
    document: Document,
) -> Result<Vec<T>, String> {
    let mut result = Vec::new();
    visit_records(connection, document, |value| {
        result.push(value);
        Ok(())
    })?;
    Ok(result)
}

pub(crate) fn revision(connection: &Connection, document: Document) -> Result<String, String> {
    connection
        .query_row(
            "SELECT revision FROM imported_documents WHERE name=?1",
            [document.filename()],
            |row| row.get(0),
        )
        .map_err(error)
}

pub(crate) fn bump(connection: &Connection, document: Document) -> Result<String, String> {
    let revision = uuid::Uuid::new_v4().to_string();
    connection
        .execute(
            "INSERT INTO imported_documents(name,revision) VALUES(?1,?2)
         ON CONFLICT(name) DO UPDATE SET revision=excluded.revision",
            params![document.filename(), revision],
        )
        .map_err(error)?;
    Ok(revision)
}

pub(crate) fn replace(
    tx: &Transaction<'_>,
    document: Document,
    bytes: &[u8],
) -> Result<String, String> {
    insert_document(tx, document, bytes)?;
    bump(tx, document)
}

pub(crate) fn write(root: &Path, document: Document, bytes: &[u8]) -> Result<String, String> {
    let mut connection = open(root)?;
    let tx = connection.transaction().map_err(error)?;
    let revision = replace(&tx, document, bytes)?;
    tx.commit().map_err(error)?;
    Ok(revision)
}

pub(crate) fn write_value(
    root: &Path,
    document: Document,
    value: &impl Serialize,
) -> Result<String, String> {
    write(root, document, &serde_json::to_vec(value).map_err(error)?)
}

#[derive(serde::Deserialize)]
pub(crate) struct EntryPatch {
    pub(crate) ordinal: usize,
    pub(crate) entry: crate::WrongAnswerEntry,
}

pub(crate) fn patch_entries(
    store: &NotebookStore,
    expected: &str,
    patches: Vec<EntryPatch>,
) -> Result<Option<String>, String> {
    patch_entries_with_guard(store, expected, patches, false)
}

pub(crate) fn patch_entries_with_guard(
    store: &NotebookStore,
    expected: &str,
    patches: Vec<EntryPatch>,
    guarded: bool,
) -> Result<Option<String>, String> {
    store.with_write_lock(|| patch_entries_locked(store, expected, patches, guarded))
}

pub(crate) fn patch_entries_locked(
    store: &NotebookStore,
    expected: &str,
    patches: Vec<EntryPatch>,
    guarded: bool,
) -> Result<Option<String>, String> {
    if !active(store.root()?) {
        return Ok(None);
    }
    let mut connection = open(store.root()?)?;
    let tx = connection.transaction().map_err(error)?;
    if guarded && crate::notebook_catalog::reading_protected(store.root()?, &tx)? {
        return Err("실전 시험이 진행 중에는 자료 편집과 복습 기록 저장이 제한됩니다.".into());
    }
    if revision(&tx, Document::Entries)? != expected {
        return Err(
            "다른 실행 창에서 노트가 변경되었습니다. 최신 내용을 다시 불러온 뒤 저장해 주세요."
                .into(),
        );
    }
    for EntryPatch { ordinal, entry } in patches {
        let item = serde_json::to_value(&entry).map_err(error)?;
        let title = if entry.title.trim().is_empty() {
            "제목 없음"
        } else {
            &entry.title
        };
        let summary = json!({
            "id":entry.id, "title":title, "subject":entry.subject, "entryKind":entry.entry_kind,
            "questionCount":item["structuredQuestions"].as_array().map_or(0, Vec::len),
            "updatedAt":entry.updated_at, "status":null, "entryId":null,
        });
        let changed = tx.execute(
                "UPDATE records SET subject=?1, entry_kind=?2, summary=?3, payload=?4, search_text=?5
                 WHERE document=?6 AND ordinal=?7 AND id=?8",
                params![entry.subject.to_lowercase(), entry.entry_kind, summary.to_string(), item.to_string(),
                    crate::notebook_store::entry_search_text(&entry).to_lowercase(), Document::Entries.filename(), ordinal, entry.id],
            ).map_err(error)?;
        if changed != 1 {
            return Err("수정할 노트 위치가 변경됐습니다. 다시 불러와 주세요.".into());
        }
    }
    let next = bump(&tx, Document::Entries)?;
    tx.commit().map_err(error)?;
    Ok(Some(next))
}

pub(crate) fn remove_scoped(store: &NotebookStore, id: &str, expected: &str) -> Result<(), String> {
    store.with_write_lock(|| {
        let root = store.root()?;
        let mut conn = open(root)?;
        let tx = conn.transaction().map_err(error)?;
        if crate::notebook_catalog::reading_protected(root, &tx)? {
            return Err("실전 시험 중에는 자료를 삭제할 수 없습니다.".into());
        }
        if revision(&tx, Document::Entries)? != expected {
            return Err("노트가 변경되었습니다. 최신 내용을 다시 확인해 주세요.".into());
        }
        let removed = tx
            .execute(
                "DELETE FROM records WHERE document='entries.json' AND id=?1",
                [id],
            )
            .map_err(error)?;
        if removed != 1 {
            return Err("삭제할 노트를 식별할 수 없습니다.".into());
        }
        bump(&tx, Document::Entries)?;
        tx.commit().map_err(error)
    })
}

pub(crate) fn append_checked(
    store: &NotebookStore,
    entries: &[crate::WrongAnswerEntry],
) -> Result<String, String> {
    let root = store.root()?;
    let mut conn = open(root)?;
    let tx = conn.transaction().map_err(error)?;
    if crate::notebook_catalog::reading_protected(root, &tx)? {
        return Err("실전 시험 중에는 자료를 추가할 수 없습니다.".into());
    }
    let mut ids = std::collections::HashSet::new();
    for entry in entries {
        if entry.id.trim().is_empty() || !ids.insert(entry.id.as_str()) {
            return Err("중복되거나 비어 있는 노트 ID입니다.".into());
        }
        let present: bool = tx
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM records WHERE document='entries.json' AND id=?1)",
                [&entry.id],
                |row| row.get(0),
            )
            .map_err(error)?;
        if present {
            return Err("이미 저장된 노트 ID입니다.".into());
        }
    }
    crate::notebook_catalog::append_entries(&tx, entries)?;
    let revision = bump(&tx, Document::Entries)?;
    tx.commit().map_err(error)?;
    Ok(revision)
}

pub(crate) fn document_json(root: &Path, document: Document) -> Result<Value, String> {
    let items: Vec<Value> = records(&open(root)?, document)?;
    Ok(match document {
        Document::Entries => {
            json!({"schemaVersion":crate::notebook_store::ENTRIES_SCHEMA_VERSION,"entries":items})
        }
        _ => Value::Array(items),
    })
}

/// Reads the current representation of a managed data file. Other files and
/// profiles not yet migrated continue to use their ordinary disk contents.
pub(crate) fn read_file(path: &Path) -> Result<Option<Vec<u8>>, String> {
    if let Some(root) = path.parent().filter(|root| active(root)) {
        if path.file_name().and_then(|name| name.to_str()) == Some(crate::ai_study_db::FILE) {
            return serde_json::to_vec(&crate::ai_study_db::export(root)?)
                .map(Some)
                .map_err(error);
        }
    }
    if let (Some(root), Some(document)) = (
        path.parent(),
        path.file_name()
            .and_then(|name| name.to_str())
            .and_then(Document::for_filename),
    ) {
        if active(root) {
            return serde_json::to_vec(&document_json(root, document)?)
                .map(Some)
                .map_err(error);
        }
    }
    match fs::read(path) {
        Ok(bytes) => Ok(Some(bytes)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(error(e)),
    }
}

pub(crate) fn save_session(
    root: &Path,
    session: &Value,
    expected: Option<&str>,
) -> Result<(), String> {
    let mut connection = open(root)?;
    let tx = connection.transaction().map_err(error)?;
    write_session(&tx, session, expected)?;
    tx.commit().map_err(error)
}

pub(crate) fn write_session(
    tx: &Transaction<'_>,
    session: &Value,
    expected: Option<&str>,
) -> Result<(), String> {
    exam_submission::validate_sessions_value(&json!([session]))?;
    let id = session["id"].as_str().expect("validated session id");
    let name = Document::Sessions.filename();
    let count: usize = tx
        .query_row(
            "SELECT count(*) FROM records WHERE document=?1 AND id=?2",
            params![name, id],
            |row| row.get(0),
        )
        .map_err(error)?;
    let summary: Option<String> = tx
        .query_row(
            "SELECT summary FROM records WHERE document=?1 AND id=?2",
            params![name, id],
            |row| row.get(0),
        )
        .optional()
        .map_err(error)?;
    let current: Value = summary
        .map(|s| serde_json::from_str(&s))
        .transpose()
        .map_err(error)?
        .unwrap_or(Value::Null);
    if count > 1 || expected != current["updatedAt"].as_str() || current["status"] == "submitted" {
        return Err(
            "다른 창에서 시험 기록이 변경되었습니다. 최신 기록을 다시 불러와 주세요.".into(),
        );
    }
    let title = session["title"].as_str().unwrap_or("");
    let subject = session["subject"].as_str().unwrap_or("");
    let summary = json!({
        "id":id, "title":title, "subject":subject,
        "status":session["status"], "entryId":session["entryId"], "updatedAt":session["updatedAt"],
        "questionCount":session["questions"].as_array().map_or(0, Vec::len),
    });
    tx.execute(
        "DELETE FROM records WHERE document=?1 AND id=?2",
        params![name, id],
    )
    .map_err(error)?;
    tx.execute(
        "INSERT INTO records(document,ordinal,id,subject,entry_kind,summary,payload,search_text)
         VALUES(?1,(SELECT coalesce(max(ordinal)+1,0) FROM records WHERE document=?1),?2,?3,'',?4,?5,?6)",
        params![name, id, subject.to_lowercase(), summary.to_string(), session.to_string(), title.to_lowercase()],
    ).map_err(error)?;
    bump(tx, Document::Sessions)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(id: &str) -> Value {
        json!({"id":id,"title":"삼각함수","subject":"수학","question":"문제","myAnswer":"",
            "correctAnswer":"②","createdAt":"a","updatedAt":"b","mastered":false,
            "questionImages":["original.png"],"unknown":{"preserve":true}})
    }

    fn session(id: &str) -> Value {
        json!({"id":id,"status":"in_progress","startedAt":"a","updatedAt":"b",
            "questions":[{"questionNumber":"1","questionImages":["snapshot.png"]}],"responses":[]})
    }

    #[test]
    fn guarded_batch_rolls_back_when_one_ordinal_no_longer_matches() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let path = root.join("entries.json");
        fs::write(&path, json!([entry("one"), entry("two")]).to_string()).unwrap();
        let store = NotebookStore::new(path, root.join("images"));
        migrate(&store).unwrap();
        let (mut entries, revision) = store.entries_snapshot().unwrap();
        entries[0].memo = "새 메모".into();
        let patches = vec![
            EntryPatch {
                ordinal: 0,
                entry: entries[0].clone(),
            },
            EntryPatch {
                ordinal: 0,
                entry: entries[1].clone(),
            },
        ];
        assert!(patch_entries_with_guard(&store, &revision, patches, true).is_err());
        let (saved, after) = store.entries_snapshot().unwrap();
        assert_eq!(after, revision);
        assert!(saved[0].memo.is_empty());
    }

    #[test]
    fn migration_publishes_once_and_edits_only_current_records() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let entries_path = root.join("entries.json");
        let store = NotebookStore::new(entries_path.clone(), root.join("images"));
        let original = serde_json::to_vec(&json!([entry("one"), entry("two")])).unwrap();
        fs::write(&entries_path, &original).unwrap();
        fs::write(
            root.join("exam-sessions.json"),
            json!([session("s"), session("archive")]).to_string(),
        )
        .unwrap();
        migrate(&store).unwrap();
        let (mut entries, revision) = store.entries_snapshot().unwrap();
        assert_eq!(entries.len(), 2);
        assert_eq!(entries[0].extra["unknown"], json!({"preserve":true}));
        entries[0].memo = "저장한 메모".into();
        let updated = patch_entries(
            &store,
            &revision,
            vec![EntryPatch {
                ordinal: 0,
                entry: entries[0].clone(),
            }],
        )
        .unwrap()
        .unwrap();
        assert_ne!(updated, revision);
        assert!(patch_entries(&store, &revision, vec![]).is_err());
        assert_eq!(store.load_entries().unwrap()[0].memo, "저장한 메모");
        assert_eq!(fs::read(&entries_path).unwrap(), original);
        let mut active_session = session("s");
        active_session["updatedAt"] = json!("changed");
        active_session["responses"] = json!([{"questionNumber":"1","response":"③"}]);
        save_session(root, &active_session, Some("b")).unwrap();
        assert!(save_session(root, &session("s"), Some("b")).is_err());
        assert_eq!(
            document_json(root, Document::Sessions).unwrap(),
            json!([session("archive"), active_session])
        );
        assert!(store.is_referenced_image("snapshot.png").unwrap());
        assert!(store.is_referenced_image("original.png").unwrap());
        migrate(&store).unwrap();
        assert_eq!(store.load_entries().unwrap()[0].memo, "저장한 메모");
    }

    #[test]
    fn invalid_migration_preserves_legacy_and_missing_live_db_fails_closed() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let path = root.join("entries.json");
        let store = NotebookStore::new(path.clone(), root.join("images"));
        let original = json!([entry("one")]).to_string();
        fs::write(&path, &original).unwrap();
        let generated = root.join("generated-exams.json");
        fs::write(&generated, b"broken").unwrap();
        assert!(migrate(&store).is_err());
        assert!(!active(root));
        assert_eq!(fs::read_to_string(&path).unwrap(), original);
        fs::write(generated, b"[]").unwrap();
        migrate(&store).unwrap();
        fs::remove_file(root.join(FILE)).unwrap();
        assert!(active(root));
        assert!(migrate(&store).is_err());
        assert!(store.load_entries().is_err());
        assert_eq!(fs::read_to_string(&path).unwrap(), original);
        restore(
            root,
            [
                (Document::Entries, original.as_bytes()),
                (Document::Sessions, b"[]"),
                (Document::Generated, b"[]"),
            ],
        )
        .unwrap();
        fs::write(root.join(FILE), b"damaged-db").unwrap();
        restore(
            root,
            [
                (Document::Entries, original.as_bytes()),
                (Document::Sessions, b"[]"),
                (Document::Generated, b"[]"),
            ],
        )
        .unwrap();
        assert_eq!(store.load_entries().unwrap().len(), 1);
        let preserved = fs::read_dir(root)
            .unwrap()
            .filter_map(|entry| entry.ok())
            .find(|entry| {
                entry
                    .file_name()
                    .to_string_lossy()
                    .starts_with("notebook-damaged-")
            })
            .unwrap();
        assert_eq!(fs::read(preserved.path()).unwrap(), b"damaged-db");
    }
}
