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

#[cfg(test)]
pub(crate) fn entry_page(
    store: &NotebookStore,
    kind: &str,
    subject: Option<&str>,
    offset: usize,
    limit: usize,
) -> Result<EntryPage, String> {
    entry_page_with_options(
        store,
        kind,
        subject,
        offset,
        limit,
        &EntryBrowseOptions::default(),
    )
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub(crate) struct EntryBrowseOptions {
    search: String,
    status: String,
    sort: String,
    difficulty: String,
}

fn append_strings<'a>(parts: &mut Vec<&'a str>, value: &'a Value) {
    parts.extend(
        value
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(Value::as_str),
    );
}

fn catalog_search_text(value: &Value) -> String {
    let mut parts: Vec<_> = ["title", "question", "myAnswer", "correctAnswer"]
        .iter()
        .map(|key| value[*key].as_str().unwrap_or(""))
        .collect();
    let explanations: Vec<_> = value["explanationParts"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|part| part["text"].as_str())
        .collect();
    let explanation = if explanations.is_empty() {
        value["explanation"].as_str().unwrap_or("").to_string()
    } else {
        explanations.join(" ")
    };
    parts.push(&explanation);
    for answer in value["answerKey"].as_array().into_iter().flatten() {
        for key in ["questionNumber", "answer", "explanation"] {
            parts.push(answer[key].as_str().unwrap_or(""));
        }
        append_strings(&mut parts, &answer["importantPoints"]);
    }
    for block in value["learningBlocks"].as_array().into_iter().flatten() {
        parts.push(block["title"].as_str().unwrap_or(""));
        parts.push(block["content"].as_str().unwrap_or(""));
    }
    append_strings(&mut parts, &value["concepts"]);
    parts.push(value["memo"].as_str().unwrap_or(""));
    parts.push(value["subject"].as_str().unwrap_or(""));
    append_strings(&mut parts, &value["tags"]);
    parts.join(" ").to_lowercase()
}

// Derived data only. Compatibility writers invalidate rows without needing a
// Rust SQL function, and restoration rebuilds the index from canonical records.
fn refresh_entry_search_index(conn: &Connection) -> Result<(), String> {
    let tx = conn.unchecked_transaction().map_err(err)?;
    tx.execute_batch(
        "CREATE VIRTUAL TABLE IF NOT EXISTS catalog_entry_search_v1
             USING fts5(body, tokenize='trigram');
         CREATE TRIGGER IF NOT EXISTS catalog_search_v1_remove AFTER DELETE ON records
             WHEN old.document='entries.json' BEGIN
                 DELETE FROM catalog_entry_search_v1 WHERE rowid=old.rowid;
             END;
         CREATE TRIGGER IF NOT EXISTS catalog_search_v1_invalidate AFTER UPDATE OF payload,document ON records
             WHEN old.document='entries.json' OR new.document='entries.json' BEGIN
                 DELETE FROM catalog_entry_search_v1 WHERE rowid=old.rowid;
             END;",
    ).map_err(err)?;
    conn.create_scalar_function(
        "catalog_search_text",
        1,
        rusqlite::functions::FunctionFlags::SQLITE_DETERMINISTIC,
        |ctx| {
            let payload = ctx.get::<String>(0)?;
            let value: Value = serde_json::from_str(&payload)
                .map_err(|error| rusqlite::Error::UserFunctionError(Box::new(error)))?;
            Ok(catalog_search_text(&value))
        },
    )
    .map_err(err)?;

    tx.execute(
        "INSERT INTO catalog_entry_search_v1(rowid,body)
         SELECT r.rowid,catalog_search_text(r.payload) FROM records r
         LEFT JOIN catalog_entry_search_v1 f ON f.rowid=r.rowid
         WHERE r.document='entries.json' AND f.rowid IS NULL",
        [],
    )
    .map_err(err)?;
    tx.commit().map_err(err)
}

pub(crate) fn entry_page_with_options(
    store: &NotebookStore,
    kind: &str,
    subject: Option<&str>,
    offset: usize,
    limit: usize,
    options: &EntryBrowseOptions,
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
        let search = if options.search.trim().is_empty() {
            String::new()
        } else {
            options.search.to_lowercase()
        };
        const IMPORTANT: &str = "(SELECT count(*) FROM json_each(payload,'$.questionMeta') m
            WHERE m.type='object' AND nullif(trim(json_extract(m.value,'$.questionNumber')),'') IS NOT NULL
            AND (json_extract(m.value,'$.important')=1 OR
              (json_type(m.value,'$.important') IS NULL AND
               round(coalesce(json_extract(m.value,'$.rating.importanceScore'),
                              json_extract(m.value,'$.classification.importanceScore'),0))>=80)))";
        const QUESTION_COUNT: &str = "coalesce(nullif(json_array_length(payload,'$.structuredQuestions'),0), catalog_legacy_question_count(json_extract(payload,'$.question')))";
        const REVIEW_COUNT: &str = "((SELECT count(*) FROM (
            SELECT trim(json_extract(m.value,'$.questionNumber')) AS number
            FROM json_each(payload,'$.questionMeta') m
            WHERE m.type='object' AND nullif(trim(json_extract(m.value,'$.questionNumber')),'') IS NOT NULL
            AND (json_extract(m.value,'$.needsReview')=1 OR julianday(json_extract(m.value,'$.review.dueAt'))<=julianday('now'))
            UNION SELECT coalesce(nullif(trim(json_extract(a.value,'$.questionNumber')),''),'answer-' || a.key)
            FROM json_each(payload,'$.answerKey') a WHERE a.type='object' AND json_extract(a.value,'$.needsReview')=1
            UNION SELECT coalesce(nullif(trim(v.value),''),'missing-' || v.key)
            FROM json_each(payload,'$.importAudit.missingQuestionNumbers') v
        )) + CASE WHEN julianday(json_extract(payload,'$.review.dueAt'))<=julianday('now') THEN 1 ELSE 0 END)";
        conn.create_scalar_function("catalog_legacy_question_count", 1,
            rusqlite::functions::FunctionFlags::SQLITE_DETERMINISTIC, |ctx| {
                Ok(crate::notebook_store::parse_question_blocks(&ctx.get::<Option<String>>(0)?.unwrap_or_default()).len())
            }).map_err(err)?;
        const DUE: &str = "AND CASE entry_kind
            WHEN 'problem_sheet' THEN EXISTS(
                SELECT 1 FROM json_each(payload,'$.questionMeta') m
                WHERE m.type='object' AND catalog_has_question(json_extract(payload,'$.question'),CAST(json_extract(m.value,'$.questionNumber') AS TEXT))
                AND (json_extract(m.value,'$.needsReview')=1
                  OR json_extract(m.value,'$.important')=1
                  OR (json_type(m.value,'$.important') IS NULL AND
                      round(coalesce(json_extract(m.value,'$.rating.importanceScore'),
                                     json_extract(m.value,'$.classification.importanceScore'),0))>=80)
                  OR (coalesce(json_extract(m.value,'$.review.phase'),'')<>'archived'
                      AND json_extract(m.value,'$.review.dueAt') IS NOT NULL
                      AND (date(json_extract(m.value,'$.review.dueAt'),'localtime') IS NULL OR
                           date(json_extract(m.value,'$.review.dueAt'),'localtime') <= date('now','localtime'))))
            )
            WHEN 'wrong_answer' THEN coalesce(json_extract(payload,'$.review.phase'),'')<>'archived'
              AND NOT (json_extract(payload,'$.mastered')=1 AND json_extract(payload,'$.review.dueAt') IS NULL
                       AND json_extract(payload,'$.review.phase') IS NULL)
              AND (date(json_extract(payload,'$.review.dueAt'),'localtime') IS NULL OR
                   date(json_extract(payload,'$.review.dueAt'),'localtime') <= date('now','localtime'))
            ELSE 0 END";
        if options.status == "due" {
            conn.create_scalar_function("catalog_has_question", 2,
                rusqlite::functions::FunctionFlags::SQLITE_DETERMINISTIC, |ctx| {
                    let Some(number) = ctx.get::<Option<String>>(1)? else { return Ok(false); };
                    let number = crate::notebook_store::normalize_question_number(&number);
                    let text = ctx.get::<Option<String>>(0)?.unwrap_or_default();
                    Ok(!number.is_empty() && crate::notebook_store::parse_question_blocks(&text)
                        .iter().enumerate().any(|(index, (label, _, _))|
                            crate::notebook_store::normalize_question_number(label) == number
                            || (index + 1).to_string() == number))
                }).map_err(err)?;
        }
        let status_filter = match options.status.as_str() {
            "due" => DUE.to_string(),
            "pending" => "AND coalesce(json_extract(payload,'$.mastered'),0)=0".to_string(),
            "mastered" => "AND json_extract(payload,'$.mastered')=1".to_string(),
            "difficult" if kind == "problem_sheet" => format!("AND {IMPORTANT}>0"),
            "difficult" => "AND json_extract(payload,'$.difficult')=1".to_string(),
            _ => String::new(),
        };
        const SCORE: &str = "coalesce(min(100,max(1,round(
            entry_score_number(CAST(json_extract(payload,'$.difficultyScore') AS TEXT))))),
            CASE WHEN json_extract(payload,'$.difficult')=1 THEN 85
                 WHEN json_extract(payload,'$.difficulty')='high' THEN 80
                 WHEN json_extract(payload,'$.difficulty')='medium' THEN 55
                 WHEN json_extract(payload,'$.difficulty')='low' THEN 25 ELSE 0 END)";
        conn.create_scalar_function(
            "entry_score_number", 1, rusqlite::functions::FunctionFlags::SQLITE_DETERMINISTIC,
            |ctx| Ok(ctx.get::<Option<String>>(0)?.and_then(|score| {
                if score.is_empty() { return None; }
                let score = score.trim();
                let value = if score.is_empty() { 0.0 } else { score.parse::<f64>().ok()? };
                value.is_finite().then_some(value)
            })),
        ).map_err(err)?;
        let score_filter = match options.difficulty.as_str() {
            "easy" => format!("AND {SCORE} <= 30"),
            "normal" => format!("AND {SCORE} BETWEEN 31 AND 60"),
            "hard" => format!("AND {SCORE} BETWEEN 61 AND 85"),
            "very-hard" => format!("AND {SCORE} > 85"),
            _ => String::new(),
        };
        let protected = !search.is_empty() && reading_protected(root, &conn)?;
        let use_index = !search.is_empty() && !protected;
        let phrase = (use_index && search.chars().count() >= 3 && !search.contains('\0'))
            .then(|| format!("\"{}\"", search.replace('"', "\"\"")));
        let search_filter = if protected {
            "AND instr(lower(json_extract(summary,'$.title') || ' ' || json_extract(summary,'$.subject')),?3)>0"
        } else if use_index {
            refresh_entry_search_index(&conn)?;
            if phrase.is_some() {
                "AND records.rowid IN (SELECT rowid FROM catalog_entry_search_v1
                 WHERE catalog_entry_search_v1 MATCH ?4 AND instr(body,?3)>0)"
            } else {
                "AND records.rowid IN (SELECT rowid FROM catalog_entry_search_v1 WHERE instr(body,?3)>0)"
            }
        } else {
            ""
        };
        let where_clause = format!(
            "FROM records WHERE document='entries.json' AND entry_kind=?1
             AND (?2 IS NULL OR json_extract(summary,'$.subject')=?2)
             AND ?3 IS NOT NULL AND coalesce(length(?4),0)>=0
             {search_filter} {status_filter} {score_filter}"
        );
        let total = if search.is_empty() && status_filter.is_empty() && score_filter.is_empty() {
            subject.map_or_else(
                || counts.values().sum(),
                |value| *counts.get(value).unwrap_or(&0),
            )
        } else {
            conn.query_row(
                &format!("SELECT count(*) {where_clause}"),
                params![kind, subject, search, phrase],
                |row| row.get(0),
            )
            .map_err(err)?
        };
        let date = "json_extract(summary,'$.updatedAt')";
        let sort = match options.sort.as_str() {
            "date-asc" => format!("{date} ASC"),
            "title-asc" => "json_extract(summary,'$.title') COLLATE NOCASE ASC".into(),
            "title-desc" => "json_extract(summary,'$.title') COLLATE NOCASE DESC".into(),
            "question-count-desc" => format!("{QUESTION_COUNT} DESC"),
            "bookmark-count-desc" => format!("{IMPORTANT} DESC"),
            "review-need-count-desc" => format!("{REVIEW_COUNT} DESC"),
            "group-title-asc" => "coalesce(json_extract(payload,'$.sheetGroup.groupTitle'),json_extract(summary,'$.title')) COLLATE NOCASE ASC".into(),
            "part-order-asc" => "coalesce(json_extract(payload,'$.sheetGroup.partOrder'),9007199254740991) ASC,
                coalesce(json_extract(payload,'$.sheetGroup.questionRange'),'') COLLATE NOCASE ASC,
                json_extract(summary,'$.title') COLLATE NOCASE ASC".into(),
            "difficulty-score-asc" => format!("{SCORE} ASC, {date} DESC"),
            "difficulty-score-desc" => format!("{SCORE} DESC, {date} DESC"),
            _ => format!("{date} DESC"),
        };
        let mut stmt = conn
            .prepare(&format!(
                "SELECT summary {where_clause}
             ORDER BY {sort}, ordinal LIMIT ?5 OFFSET ?6"
            ))
            .map_err(err)?;
        let rows = stmt
            .query_map(
                params![kind, subject, search, phrase, limit.clamp(1, 100), offset],
                |row| row.get::<_, String>(0),
            )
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

#[derive(Serialize)]
pub(crate) struct LibraryMetadataPage {
    items: Vec<Value>,
    revision: String,
}

pub(crate) fn library_metadata(
    store: &NotebookStore,
    offset: usize,
) -> Result<LibraryMetadataPage, String> {
    store.with_write_lock(|| {
        let conn = crate::notebook_db::open(store.root()?)?;
        let revision = crate::notebook_db::revision(&conn, Document::Entries)?;
        conn.create_scalar_function("catalog_library_question_count", 1,
            rusqlite::functions::FunctionFlags::SQLITE_DETERMINISTIC, |ctx| {
                Ok(crate::notebook_store::parse_question_blocks(&ctx.get::<Option<String>>(0)?.unwrap_or_default()).len().max(1))
            }).map_err(err)?;
        let mut query = conn.prepare(
            "SELECT json_object(
                'id',id,'entryKind',entry_kind,'title',coalesce(json_extract(payload,'$.title'),''),
                'subject',json_extract(payload,'$.subject'),'folderId',json_extract(payload,'$.folderId'),
                'createdAt',json_extract(payload,'$.createdAt'),'updatedAt',json_extract(payload,'$.updatedAt'),
                'resourceClassification',json_extract(payload,'$.resourceClassification'),
                'problemSource',json_extract(payload,'$.problemSource'),
                'libraryFavorite',json_extract(payload,'$.libraryFavorite'),
                'tags',json_extract(payload,'$.tags'),
                'libraryQuestionCount',coalesce(json_array_length(payload,'$.structuredQuestions'),
                    json_array_length(payload,'$.answerKey'), CASE WHEN entry_kind='problem_sheet'
                    THEN catalog_library_question_count(json_extract(payload,'$.question')) ELSE 1 END)
             ) FROM records WHERE document='entries.json' ORDER BY ordinal LIMIT 100 OFFSET ?1",
        ).map_err(err)?;
        let rows = query.query_map([offset], |row| row.get::<_, String>(0)).map_err(err)?;
        let items = rows.map(|row| serde_json::from_str(&row.map_err(err)?).map_err(err)).collect::<Result<_,_>>()?;
        Ok(LibraryMetadataPage { items, revision })
    })
}

pub(crate) fn form_candidates(
    store: &NotebookStore,
    kind: &str,
    offset: usize,
) -> Result<Vec<Value>, String> {
    store.with_write_lock(|| {
        let root = store.root()?;
        let conn = crate::notebook_db::open(root)?;
        if reading_protected(root, &conn)? {
            return Err("실전 시험 중에는 자료를 추가하거나 편집할 수 없습니다.".into());
        }
        let mut query = conn.prepare(
            "SELECT json_object(
                'id',id, 'entryKind',entry_kind,
                'title',json_extract(payload,'$.title'), 'question',json_extract(payload,'$.question'),
                'answerKey',json((SELECT json_group_array(json_object('questionNumber',coalesce(CAST(json_extract(a.value,'$.questionNumber') AS TEXT),'')))
                                  FROM json_each(payload,'$.answerKey') a WHERE a.type='object')),
                'tags',json_extract(payload,'$.tags'),
                'sheetGroup',json_extract(payload,'$.sheetGroup')
             ) FROM records WHERE document='entries.json' AND entry_kind=?1 ORDER BY ordinal LIMIT 30 OFFSET ?2",
        ).map_err(err)?;
        let rows = query.query_map(params![kind, offset], |row| row.get::<_, String>(0)).map_err(err)?;
        rows.map(|row| serde_json::from_str(&row.map_err(err)?).map_err(err)).collect()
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
        let options = EntryBrowseOptions {
            search: "②".into(),
            status: "pending".into(),
            sort: "date-asc".into(),
            difficulty: "easy".into(),
        };
        let matches =
            entry_page_with_options(&store, "problem_sheet", None, 0, 1, &options).unwrap();
        assert_eq!(matches.total, 3);
        assert_eq!(matches.items.len(), 1);
        let matches =
            entry_page_with_options(&store, "problem_sheet", Some("수학"), 0, 1, &options).unwrap();
        assert_eq!(matches.total, 2);
        assert_eq!(matches.items[0]["id"], "old");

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
        let protected =
            entry_page_with_options(&store, "problem_sheet", None, 0, 30, &options).unwrap();
        assert_eq!(protected.total, 0);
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
    fn persistent_entry_search_survives_reopen_and_tracks_appends_edits_and_deletes() {
        let folder = tempfile::tempdir().unwrap();
        let root = folder.path();
        let path = root.join("entries.json");
        let store = NotebookStore::new(path.clone(), root.join("images"));
        let mut first = entry("first", "첫 문제");
        first["correctAnswer"] = json!("긴 정답 문구");
        fs::write(&path, json!([first]).to_string()).unwrap();
        crate::notebook_db::migrate(&store).unwrap();
        let query = |needle: &str| EntryBrowseOptions {
            search: needle.into(),
            ..Default::default()
        };
        assert_eq!(
            entry_page_with_options(&store, "problem_sheet", None, 0, 30, &query("정답 문구"))
                .unwrap()
                .total,
            1
        );
        let conn = crate::notebook_db::open(root).unwrap();
        let count = |db: &Connection| {
            db.query_row("SELECT count(*) FROM catalog_entry_search_v1", [], |row| {
                row.get::<_, usize>(0)
            })
            .unwrap()
        };
        assert_eq!(count(&conn), 1);
        let new: WrongAnswerEntry = serde_json::from_value(entry("two", "새 문제")).unwrap();
        store
            .commit_scoped_entries_add(None, vec![new.clone()])
            .unwrap();
        assert!(store.commit_scoped_entries_add(None, vec![new]).is_err());
        assert_eq!(
            entry_page_with_options(&store, "problem_sheet", None, 0, 30, &query("새"))
                .unwrap()
                .total,
            1
        );
        assert_eq!(count(&conn), 2);
        conn.execute("UPDATE records SET payload=json_set(payload,'$.correctAnswer','바뀐 답안') WHERE id='first'", []).unwrap();
        assert_eq!(count(&conn), 1);
        assert_eq!(
            entry_page_with_options(&store, "problem_sheet", None, 0, 30, &query("정답 문구"))
                .unwrap()
                .total,
            0
        );
        assert_eq!(
            entry_page_with_options(&store, "problem_sheet", None, 0, 30, &query("바뀐 답안"))
                .unwrap()
                .total,
            1
        );
        conn.execute("DELETE FROM records WHERE id='first'", [])
            .unwrap();
        assert_eq!(
            entry_page_with_options(&store, "problem_sheet", None, 0, 30, &query("바뀐 답안"))
                .unwrap()
                .total,
            0
        );
        assert_eq!(count(&conn), 1);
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
