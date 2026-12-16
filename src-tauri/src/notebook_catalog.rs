use crate::notebook_store::{
    entry_search_text, parse_versioned_entries_value, NotebookStore, SearchQuery,
};
use crate::{exam_submission, validate_persistent_store_value, WrongAnswerEntry};
use rusqlite::{params, Connection, OptionalExtension, Transaction};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{fs, path::Path, time::Duration};

pub(crate) const SCHEMA: &str = "
    CREATE TABLE IF NOT EXISTS imported_documents (
        name TEXT PRIMARY KEY, revision TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS records (
        document TEXT NOT NULL, ordinal INTEGER NOT NULL, id TEXT NOT NULL,
        subject TEXT NOT NULL, entry_kind TEXT NOT NULL,
        summary TEXT NOT NULL, payload TEXT NOT NULL, search_text TEXT NOT NULL,
        UNIQUE(document, ordinal)
    );
    CREATE INDEX IF NOT EXISTS records_id ON records(document, id, ordinal);
    CREATE INDEX IF NOT EXISTS records_filter ON records(document, entry_kind, subject, ordinal);
    CREATE INDEX IF NOT EXISTS catalog_entry_order ON records(entry_kind, json_extract(summary, '$.updatedAt') DESC, ordinal)
        WHERE document='entries.json';
    CREATE VIRTUAL TABLE IF NOT EXISTS record_search
        USING fts5(search_text, content='records', content_rowid='rowid', tokenize='trigram');
    CREATE TRIGGER IF NOT EXISTS record_insert AFTER INSERT ON records BEGIN
        INSERT INTO record_search(rowid, search_text) VALUES(new.rowid, new.search_text);
    END;
    CREATE TRIGGER IF NOT EXISTS record_delete AFTER DELETE ON records BEGIN
        INSERT INTO record_search(record_search, rowid, search_text)
            VALUES('delete', old.rowid, old.search_text);
    END;
    CREATE TRIGGER IF NOT EXISTS record_update AFTER UPDATE OF search_text ON records
        WHEN old.search_text <> new.search_text BEGIN
        INSERT INTO record_search(record_search, rowid, search_text)
            VALUES('delete', old.rowid, old.search_text);
        INSERT INTO record_search(rowid, search_text) VALUES(new.rowid, new.search_text);
    END;
";

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum Document {
    Entries,
    Sessions,
    Generated,
}

impl Document {
    pub(crate) fn filename(self) -> &'static str {
        match self {
            Self::Entries => "entries.json",
            Self::Sessions => "exam-sessions.json",
            Self::Generated => "generated-exams.json",
        }
    }

    pub(crate) fn for_filename(name: &str) -> Option<Self> {
        match name {
            "entries.json" => Some(Self::Entries),
            "exam-sessions.json" => Some(Self::Sessions),
            "generated-exams.json" => Some(Self::Generated),
            _ => None,
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CatalogPage {
    total: usize,
    items: Vec<Value>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct EntryPage {
    items: Vec<Value>,
    total: usize,
    counts: std::collections::BTreeMap<String, usize>,
    revision: String,
}

pub(crate) fn entry_page(
    store: &NotebookStore,
    kind: &str,
    subject: Option<&str>,
    offset: usize,
    limit: usize,
) -> Result<EntryPage, String> {
    use crate::notebook_db;
    store.with_write_lock(|| {
        let root = store.root()?;
        exam_submission::ensure_no_pending_exam_submission_journal(
            &root.join(exam_submission::EXAM_SUBMISSION_JOURNAL_FILE),
        )?;
        let conn = notebook_db::open(root)?;
        let revision = notebook_db::revision(&conn, Document::Entries)?;
        let mut count_query = conn
            .prepare(
                "SELECT json_extract(summary,'$.subject'),count(*) FROM records
             WHERE document='entries.json' AND entry_kind=?1 GROUP BY 1",
            )
            .map_err(err)?;
        let counts = count_query
            .query_map([kind], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, usize>(1)?))
            })
            .map_err(err)?
            .collect::<Result<std::collections::BTreeMap<_, _>, _>>()
            .map_err(err)?;
        let total = subject.map_or_else(
            || counts.values().sum(),
            |value| *counts.get(value).unwrap_or(&0),
        );
        let mut stmt = conn
            .prepare(
                "SELECT summary FROM records WHERE document='entries.json' AND entry_kind=?1
             AND (?2 IS NULL OR json_extract(summary,'$.subject')=?2)
             ORDER BY json_extract(summary,'$.updatedAt') DESC, ordinal LIMIT ?3 OFFSET ?4",
            )
            .map_err(err)?;
        let rows = stmt
            .query_map(params![kind, subject, limit.clamp(1, 100), offset], |row| {
                row.get::<_, String>(0)
            })
            .map_err(err)?;
        let items = rows
            .map(|row| serde_json::from_str(&row.map_err(err)?).map_err(err))
            .collect::<Result<_, _>>()?;
        Ok(EntryPage {
            items,
            total,
            counts,
            revision,
        })
    })
}

#[derive(Serialize)]
pub(crate) struct EntryPreview {
    id: String,
    title: String,
    question: Option<String>,
}

pub(crate) fn reading_protected(root: &Path, conn: &Connection) -> Result<bool, String> {
    exam_submission::ensure_no_pending_exam_submission_journal(
        &root.join(exam_submission::EXAM_SUBMISSION_JOURNAL_FILE),
    )?;
    conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM records WHERE document='exam-sessions.json'
         AND json_extract(summary,'$.status')='in_progress' AND json_extract(payload,'$.mode')='real')",
        [], |row| row.get(0),
    ).map_err(err)
}

pub(crate) fn entry_preview(
    store: &NotebookStore,
    id: &str,
) -> Result<Option<EntryPreview>, String> {
    store.with_write_lock(|| {
        let root = store.root()?;
        let conn = crate::notebook_db::open(root)?;
        // Source provenance for generated real exams is resolved by the full
        // workspace. Until then, show metadata only while any real exam runs.
        let protected = reading_protected(&root, &conn)?;
        conn.query_row(
            "SELECT id, json_extract(summary,'$.title'),
                    CASE WHEN ?2 THEN NULL ELSE json_extract(payload,'$.question') END
             FROM records WHERE document='entries.json' AND id=?1 ORDER BY ordinal LIMIT 1",
            params![id, protected],
            |row| {
                Ok(EntryPreview {
                    id: row.get(0)?,
                    title: row.get(1)?,
                    question: row.get(2)?,
                })
            },
        )
        .optional()
        .map_err(err)
    })
}

fn err(error: impl std::fmt::Display) -> String {
    error.to_string()
}

pub(crate) fn insert_document(
    tx: &Transaction<'_>,
    document: Document,
    raw: &[u8],
) -> Result<(), String> {
    insert_document_at(tx, document, raw, 0, true)
}

pub(crate) fn append_entries(
    tx: &Transaction<'_>,
    entries: &[WrongAnswerEntry],
) -> Result<(), String> {
    let start: usize = tx
        .query_row(
            "SELECT coalesce(max(ordinal)+1,0) FROM records WHERE document='entries.json'",
            [],
            |row| row.get(0),
        )
        .map_err(err)?;
    insert_document_at(
        tx,
        Document::Entries,
        &serde_json::to_vec(entries).map_err(err)?,
        start,
        false,
    )
}

pub(crate) fn insert_document_at(
    tx: &Transaction<'_>,
    document: Document,
    raw: &[u8],
    start: usize,
    replace: bool,
) -> Result<(), String> {
    let name = document.filename();
    let (values, entries) = match document {
        Document::Entries => {
            let value = if raw.iter().all(u8::is_ascii_whitespace) {
                json!([])
            } else {
                serde_json::from_slice(raw).map_err(err)?
            };
            let entries = parse_versioned_entries_value(value)?;
            let values = entries
                .iter()
                .map(serde_json::to_value)
                .collect::<Result<Vec<_>, _>>()
                .map_err(err)?;
            (values, Some(entries))
        }
        _ => {
            let value: Value = serde_json::from_slice(raw).map_err(err)?;
            validate_persistent_store_value(name, &value)?;
            let Value::Array(items) = value else {
                unreachable!("validated array")
            };
            (items, None)
        }
    };
    let mut insert = tx.prepare(
        "INSERT INTO records(document, ordinal, id, subject, entry_kind, summary, payload, search_text)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
         ON CONFLICT(document, ordinal) DO UPDATE SET
           id=excluded.id, subject=excluded.subject, entry_kind=excluded.entry_kind,
           summary=excluded.summary, payload=excluded.payload, search_text=excluded.search_text
         WHERE records.payload <> excluded.payload",
    ).map_err(err)?;
    for (ordinal, item) in values.iter().enumerate() {
        let id = item["id"].as_str().unwrap_or_default();
        let title = item["title"]
            .as_str()
            .filter(|title| !title.trim().is_empty())
            .unwrap_or("제목 없음");
        let subject = item["subject"].as_str().unwrap_or_default();
        let entry_kind = item["entryKind"].as_str().unwrap_or_default();
        let question_count = item["structuredQuestions"]
            .as_array()
            .or_else(|| item["questions"].as_array())
            .map_or(0, Vec::len);
        let search_text = entries.as_ref().map_or_else(
            || title.to_lowercase(),
            |records| entry_search_text(&records[ordinal]).to_lowercase(),
        );
        let summary = json!({
            "id": id, "title": title, "subject": subject, "entryKind": entry_kind,
            "questionCount": question_count, "updatedAt": item["updatedAt"],
            "status": item["status"], "entryId": item["entryId"],
        });
        insert
            .execute(params![
                name,
                start + ordinal,
                id,
                subject.to_lowercase(),
                entry_kind,
                summary.to_string(),
                item.to_string(),
                search_text
            ])
            .map_err(err)?;
    }
    if replace {
        tx.execute(
            "DELETE FROM records WHERE document=?1 AND ordinal>=?2",
            params![name, start + values.len()],
        )
        .map_err(err)?;
    }
    Ok(())
}

fn with_catalog<T>(
    store: &NotebookStore,
    document: Document,
    query: impl FnOnce(&Connection, &str) -> Result<T, String>,
) -> Result<T, String> {
    store.with_write_lock(|| {
        let root = store
            .entries_path()
            .parent()
            .ok_or_else(|| "노트 폴더가 없습니다.".to_owned())?;
        if crate::notebook_db::active(root) {
            return query(&crate::notebook_db::open(root)?, document.filename());
        }
        exam_submission::ensure_no_pending_exam_submission_journal(
            &root.join(exam_submission::EXAM_SUBMISSION_JOURNAL_FILE),
        )?;
        let name = document.filename();
        let source = match document {
            Document::Entries => store.entries_path().to_path_buf(),
            _ => root.join(name),
        };
        let (raw, revision) = read_source(&source)?;
        // This database is disposable. JSON remains the source for backup and recovery.
        let mut conn = Connection::open(root.join("notebook-catalog-v1.sqlite3")).map_err(err)?;
        conn.busy_timeout(Duration::from_secs(3)).map_err(err)?;
        conn.pragma_update(None, "secure_delete", true)
            .map_err(err)?;
        conn.execute_batch(SCHEMA).map_err(err)?;
        let imported: Option<String> = conn
            .query_row(
                "SELECT revision FROM imported_documents WHERE name=?1",
                [name],
                |row| row.get(0),
            )
            .optional()
            .map_err(err)?;
        if imported.as_deref() != Some(&revision) {
            let tx = conn.transaction().map_err(err)?;
            insert_document(&tx, document, &raw)?;
            tx.execute(
                "INSERT INTO imported_documents(name, revision) VALUES(?1, ?2)
                        ON CONFLICT(name) DO UPDATE SET revision=excluded.revision",
                params![name, revision],
            )
            .map_err(err)?;
            tx.commit().map_err(err)?;
        }
        query(&conn, name)
    })
}

fn read_source(path: &Path) -> Result<(Vec<u8>, String), String> {
    match fs::read(path) {
        Ok(bytes) => {
            let revision = format!("{:x}", Sha256::digest(&bytes));
            Ok((bytes, revision))
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            Ok((b"[]".to_vec(), String::new()))
        }
        Err(error) => Err(err(error)),
    }
}

pub(crate) fn list(
    store: &NotebookStore,
    document: Document,
    kind: Option<&str>,
    offset: usize,
    limit: usize,
) -> Result<CatalogPage, String> {
    with_catalog(store, document, |conn, name| {
        let total = conn
            .query_row(
                "SELECT count(*) FROM records WHERE document=?1 AND (?2 IS NULL OR entry_kind=?2)",
                params![name, kind],
                |row| row.get(0),
            )
            .map_err(err)?;
        let mut stmt = conn
            .prepare(
                "SELECT summary FROM records WHERE document=?1 AND (?2 IS NULL OR entry_kind=?2)
             ORDER BY ordinal LIMIT ?3 OFFSET ?4",
            )
            .map_err(err)?;
        let rows = stmt
            .query_map(params![name, kind, limit.clamp(1, 100), offset], |row| {
                row.get::<_, String>(0)
            })
            .map_err(err)?;
        let items = rows
            .map(|row| serde_json::from_str(&row.map_err(err)?).map_err(err))
            .collect::<Result<_, _>>()?;
        Ok(CatalogPage { items, total })
    })
}

pub(crate) fn detail<T: serde::de::DeserializeOwned>(
    store: &NotebookStore,
    document: Document,
    id: &str,
) -> Result<Option<T>, String> {
    with_catalog(store, document, |conn, name| {
        let raw: Option<String> = conn
            .query_row(
                "SELECT payload FROM records WHERE document=?1 AND id=?2 ORDER BY ordinal LIMIT 1",
                params![name, id],
                |row| row.get(0),
            )
            .optional()
            .map_err(err)?;
        raw.map(|text| serde_json::from_str(&text).map_err(err))
            .transpose()
    })
}

pub(crate) fn search_entries(
    store: &NotebookStore,
    query: &SearchQuery<'_>,
) -> Result<Vec<WrongAnswerEntry>, String> {
    with_catalog(store, Document::Entries, |conn, name| {
        let needle = query.query.trim().to_lowercase();
        let subject = query
            .subject
            .map(|s| s.trim().to_lowercase())
            .filter(|s| !s.is_empty());
        let kind = query.entry_kind.map(str::trim).filter(|s| !s.is_empty());
        // FTS5 only indexes substrings of three or more characters. The exact
        // substring check keeps punctuation, math and short Korean searches consistent.
        let use_fts = needle.chars().count() >= 3 && !needle.contains('\0');
        let prefix = if use_fts {
            " AND rowid IN (SELECT rowid FROM record_search WHERE record_search MATCH ?6)"
        } else {
            " AND ?6 IS NULL"
        };
        let phrase = use_fts.then(|| format!("\"{}\"", needle.replace('"', "\"\"")));
        let sql = format!(
            "SELECT payload FROM records WHERE document=?1
             AND (?2 IS NULL OR subject=?2) AND (?3 IS NULL OR entry_kind=?3)
             AND (?4='' OR instr(search_text, ?4)>0){prefix} ORDER BY ordinal LIMIT ?5"
        );
        let mut stmt = conn.prepare(&sql).map_err(err)?;
        let rows = stmt
            .query_map(
                params![
                    name,
                    subject,
                    kind,
                    needle,
                    query.limit.clamp(1, 50),
                    phrase
                ],
                |row| row.get::<_, String>(0),
            )
            .map_err(err)?;
        rows.map(|row| serde_json::from_str(&row.map_err(err)?).map_err(err))
            .collect()
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn canonical_browse_pages_by_subject_and_hides_real_exam_material() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        let store = NotebookStore::new(root.join("entries.json"), root.join("images"));
        let mut newer = entry("new", "새 수학");
        newer["updatedAt"] = json!("2026-12-14T00:00:00Z");
        let mut other = entry("other", "국어");
        other["subject"] = json!("국어");
        let mut older = entry("old", "이전 수학");
        older["updatedAt"] = json!("2026-12-13T00:00:00Z");
        fs::write(
            root.join("entries.json"),
            json!([older, other, newer]).to_string(),
        )
        .unwrap();
        crate::notebook_db::migrate(&store).unwrap();
        let first = entry_page(&store, "problem_sheet", Some("수학"), 0, 1).unwrap();
        let second = entry_page(&store, "problem_sheet", Some("수학"), 1, 1).unwrap();
        assert_eq!(first.counts["국어"], 1);
        assert_eq!(first.total, 2);
        assert_eq!(first.items[0]["id"], "new");
        assert_eq!(second.items[0]["id"], "old");
        assert_eq!(first.revision, second.revision);
        assert!(entry_preview(&store, "new")
            .unwrap()
            .unwrap()
            .question
            .is_some());
        crate::notebook_db::write_value(
            root,
            Document::Sessions,
            &json!([{
                "id":"real", "mode":"real","status":"in_progress", "startedAt":"a", "updatedAt":"b",
                "questions":[], "responses":[]
            }]),
        )
        .unwrap();
        let preview = entry_preview(&store, "new").unwrap().unwrap();
        assert_eq!(preview.title, "새 수학");
        assert!(preview.question.is_none());
    }

    fn entry(id: &str, title: &str) -> Value {
        json!({
            "id": id, "title": title, "subject": "수학", "entryKind": "problem_sheet",
            "question": "1. 함수와 극한", "myAnswer": "", "correctAnswer": "②",
            "createdAt": "a", "updatedAt": "a", "mastered": false,
            "questionImages": ["figure.png"], "customData": {"keep": true}
        })
    }

    #[test]
    fn reads_pages_details_and_search_then_tracks_restored_entries() {
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path().join("entries.json");
        let store = NotebookStore::new(path.clone(), temp.path().join("images"));
        let backup =
            serde_json::to_vec_pretty(&json!([entry("one", "삼각함수"), entry("two", "다항식")]))
                .unwrap();
        crate::write_bytes_atomic(&path, &backup).unwrap();
        let page = list(&store, Document::Entries, Some("problem_sheet"), 1, 1).unwrap();
        assert_eq!(page.total, 2);
        assert_eq!(page.items[0]["id"], "two");
        assert!(!page.items[0].as_object().unwrap().contains_key("question"));
        let detail: Value = super::detail(&store, Document::Entries, "one")
            .unwrap()
            .unwrap();
        assert_eq!(detail["questionImages"], json!(["figure.png"]));
        assert_eq!(detail["customData"], json!({"keep": true}));
        for keyword in ["삼각함", "극한", "함수와 극한", "삼각함수\" OR test"] {
            let results = search_entries(
                &store,
                &SearchQuery {
                    query: keyword,
                    subject: Some("수학"),
                    entry_kind: Some("problem_sheet"),
                    limit: 50,
                },
            )
            .unwrap();
            assert_eq!(
                results.len(),
                if keyword.contains('"') {
                    0
                } else if keyword == "삼각함" {
                    1
                } else {
                    2
                }
            );
        }
        assert_eq!(fs::read(&path).unwrap(), backup);

        let changed = parse_versioned_entries_value(json!([entry("new", "확률분포")])).unwrap();
        store.save_entries(&changed).unwrap();
        assert!(super::detail::<Value>(&store, Document::Entries, "one")
            .unwrap()
            .is_none());
        crate::write_bytes_atomic(&path, &backup).unwrap();
        assert!(super::detail::<Value>(&store, Document::Entries, "new")
            .unwrap()
            .is_none());
        assert_eq!(
            list(&store, Document::Entries, None, 0, 10).unwrap().total,
            2
        );
        assert_eq!(fs::read(&path).unwrap(), backup);
    }

    #[test]
    fn failed_import_preserves_current_source_and_committed_catalog() {
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path().join("entries.json");
        let store = NotebookStore::new(path.clone(), temp.path().join("images"));
        let original = serde_json::to_vec(&json!([entry("one", "삼각함수")])).unwrap();
        fs::write(&path, &original).unwrap();
        assert_eq!(
            list(&store, Document::Entries, None, 0, 10).unwrap().total,
            1
        );
        fs::write(&path, br#"{"schemaVersion":999,"entries":[]}"#).unwrap();
        assert!(list(&store, Document::Entries, None, 0, 10).is_err());
        let conn = Connection::open(temp.path().join("notebook-catalog-v1.sqlite3")).unwrap();
        let rows: usize = conn
            .query_row("SELECT count(*) FROM records", [], |row| row.get(0))
            .unwrap();
        assert_eq!(rows, 1);
        assert_eq!(
            fs::read(&path).unwrap(),
            br#"{"schemaVersion":999,"entries":[]}"#
        );
        fs::write(&path, &original).unwrap();
        assert_eq!(
            list(&store, Document::Entries, None, 0, 10).unwrap().total,
            1
        );
    }

    #[test]
    fn migrates_exam_collections_without_rewriting_legacy_payloads() {
        let temp = tempfile::tempdir().unwrap();
        let store =
            NotebookStore::new(temp.path().join("entries.json"), temp.path().join("images"));
        for (document, record) in [
            (
                Document::Sessions,
                json!({"id":"s","status":"submitted","startedAt":"a","updatedAt":"b","questions":[{"custom":"snapshot"}],"responses":[{"response":"②"}]}),
            ),
            (
                Document::Generated,
                json!({"id":"g","title":"모의고사","questions":[{"custom":"snapshot"}],"legacy":"keep"}),
            ),
        ] {
            let source = temp.path().join(document.filename());
            let bytes = serde_json::to_vec_pretty(&json!([record])).unwrap();
            fs::write(&source, &bytes).unwrap();
            let page = list(&store, document, None, 0, 30).unwrap();
            assert_eq!(page.total, 1);
            assert_eq!(page.items[0]["questionCount"], 1);
            assert!(!page.items[0].as_object().unwrap().contains_key("questions"));
            let id = record["id"].as_str().unwrap();
            assert_eq!(
                super::detail::<Value>(&store, document, id).unwrap(),
                Some(record)
            );
            assert_eq!(fs::read(source).unwrap(), bytes);
        }
    }
}
