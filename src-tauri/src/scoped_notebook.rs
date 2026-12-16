use crate::{
    exam_submission, notebook_catalog, notebook_db, notebook_store::NotebookStore, WrongAnswerEntry,
};
use notebook_catalog::Document;
use rusqlite::OptionalExtension;
use serde::Serialize;
use serde_json::Value;

#[derive(Serialize)]
pub(crate) struct BuilderPage {
    items: Vec<Value>,
    revision: String,
}

pub(crate) fn builder_sources(
    store: &NotebookStore,
    subject: Option<String>,
    ids: Option<Vec<String>>,
    offset: usize,
) -> Result<BuilderPage, String> {
    store.with_write_lock(|| {
        let root = store.root()?;
        let conn = notebook_db::open(root)?;
        if notebook_catalog::reading_protected(root, &conn)? {
            return Err("실전 시험을 마친 뒤 모의고사를 구성해 주세요.".into());
        }
        let ids = ids.filter(|ids| !ids.is_empty()).map(|ids| serde_json::to_string(&ids)).transpose().map_err(error)?;
        let mut stmt = conn.prepare("SELECT json_object(
            'id',id,'entryKind',entry_kind,'subject',json_extract(summary,'$.subject'),
            'title',json_extract(payload,'$.title'),'question',json_extract(payload,'$.question'),
            'updatedAt',json_extract(summary,'$.updatedAt'),'createdAt',json_extract(payload,'$.createdAt'),
            'tags',json_extract(payload,'$.tags'),'concepts',json_extract(payload,'$.concepts'),
            'difficulty',json_extract(payload,'$.difficulty'),'difficultyScore',json_extract(payload,'$.difficultyScore'),
            'difficult',json_extract(payload,'$.difficult'),'sheetGroup',json_extract(payload,'$.sheetGroup'),
            'questionMeta',json_extract(payload,'$.questionMeta'),'importAudit',json_extract(payload,'$.importAudit'),
            'answerKey',json_extract(payload,'$.answerKey'),'figures',json_extract(payload,'$.figures'),
            'structuredQuestions',json((SELECT json_group_array(json_object(
                'questionNumber',json_extract(q.value,'$.questionNumber'),'questionText',json_extract(q.value,'$.questionText'),
                'choices',json_extract(q.value,'$.choices')))
                FROM json_each(payload,'$.structuredQuestions') q WHERE q.type='object')))
            FROM records WHERE document='entries.json' AND entry_kind='problem_sheet'
            AND (?1 IS NULL OR json_extract(summary,'$.subject')=?1)
            AND (?2 IS NULL OR id IN (SELECT value FROM json_each(?2)))
            ORDER BY ordinal LIMIT 6 OFFSET ?3").map_err(error)?;
        let rows = stmt.query_map(rusqlite::params![subject, ids, offset], |row| row.get::<_, String>(0)).map_err(error)?;
        let items = rows.map(|row| serde_json::from_str(&row.map_err(error)?).map_err(error)).collect::<Result<_, _>>()?;
        Ok(BuilderPage { items, revision: notebook_db::revision(&conn, Document::Entries)? })
    })
}

fn error(error: impl std::fmt::Display) -> String {
    error.to_string()
}

#[derive(Serialize)]
pub(crate) struct EntryForEdit {
    entry: WrongAnswerEntry,
    ordinal: usize,
    revision: String,
}

pub(crate) fn edit_snapshot(store: &NotebookStore, id: &str) -> Result<EntryForEdit, String> {
    store.with_write_lock(|| {
        let root = store.root()?;
        let conn = notebook_db::open(root)?;
        if notebook_catalog::reading_protected(root, &conn)? {
            return Err("실전 시험이 진행 중에는 편집할 수 없습니다.".into());
        }
        let (ordinal, payload): (usize, String) = conn
            .query_row(
                "SELECT ordinal,payload FROM records WHERE document='entries.json' AND id=?1",
                [id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .map_err(error)?;
        Ok(EntryForEdit {
            entry: serde_json::from_str(&payload).map_err(error)?,
            ordinal,
            revision: notebook_db::revision(&conn, Document::Entries)?,
        })
    })
}

#[cfg(test)]
pub(crate) fn sessions(store: &NotebookStore, entry_id: &str) -> Result<Vec<Value>, String> {
    read_sessions(store, entry_id, false)
}

pub(crate) fn read_sessions(
    store: &NotebookStore,
    entry_id: &str,
    active_only: bool,
) -> Result<Vec<Value>, String> {
    store.with_write_lock(|| {
        let root = store.root()?;
        let conn = notebook_db::open(root)?;
        exam_submission::ensure_no_pending_exam_submission_journal(&root.join(exam_submission::EXAM_SUBMISSION_JOURNAL_FILE))?;
        let foreign_real: bool = conn.query_row(
            "SELECT EXISTS(SELECT 1 FROM records WHERE document='exam-sessions.json'
             AND json_extract(summary,'$.status')='in_progress' AND json_extract(payload,'$.mode')='real'
             AND coalesce(json_extract(summary,'$.entryId'),'')<>?1)",
            [entry_id], |row| row.get(0),
        ).map_err(error)?;
        if foreign_real { return Err("다른 실전 시험을 먼저 제출해 주세요.".into()); }
        let mut query = conn.prepare(
            "SELECT payload FROM records
             WHERE document='exam-sessions.json' AND json_extract(summary,'$.entryId')=?1
             AND (NOT ?2 OR json_extract(summary,'$.status')='in_progress') ORDER BY ordinal"
        ).map_err(error)?;
        let rows = query.query_map(rusqlite::params![entry_id, active_only], |row| row.get::<_, String>(0)).map_err(error)?;
        rows.map(|row| serde_json::from_str(&row.map_err(error)?).map_err(error)).collect()
    })
}

#[derive(Serialize)]
pub(crate) struct HistoryPage {
    pub total: usize,
    pub items: Vec<Value>,
}

pub(crate) fn exam_history(
    store: &NotebookStore,
    id: &str,
    offset: usize,
) -> Result<HistoryPage, String> {
    store.with_write_lock(|| {
        let root = store.root()?;
        let conn = notebook_db::open(root)?;
        if notebook_catalog::reading_protected(root, &conn)? { return Ok(HistoryPage { total: 0, items: vec![] }); }
        let condition = "FROM records WHERE document='exam-sessions.json'
            AND json_extract(summary,'$.entryId')=?1 AND json_extract(summary,'$.status')='submitted'";
        let total: usize = conn.query_row(&format!("SELECT count(*) {condition}"), [id], |row| row.get(0)).map_err(error)?;
        let mut query = conn.prepare(&format!("SELECT id,updated,total_questions,percent_correct,correct_count FROM (
            SELECT id,coalesce(json_extract(payload,'$.submittedAt'),json_extract(summary,'$.updatedAt')) AS updated,
                   json_extract(summary,'$.questionCount') AS total_questions,json_extract(payload,'$.score.percentCorrect') AS percent_correct,
                   json_extract(payload,'$.score.correctCount') AS correct_count
            {condition} ORDER BY updated DESC,ordinal DESC LIMIT 20 OFFSET ?2)")).map_err(error)?;
        let rows = query.query_map(rusqlite::params![id,offset.min(total)], |row| {
            Ok((row.get::<_,String>(0)?,row.get::<_,Option<String>>(1)?,row.get::<_,Option<u32>>(2)?,row.get::<_,Option<f64>>(3)?,row.get::<_,Option<u32>>(4)?))
        }).map_err(error)?;
        let items = rows.map(|row| {
            let (id, updated, total, percent, correct) = row.map_err(error)?;
            Ok(serde_json::json!({"id":id,"updatedAt":updated,"totalQuestions":total,"correctCount":correct,"percentCorrect":percent}))
        }).collect::<Result<_,String>>()?;
        Ok(HistoryPage { total, items })
    })
}

pub(crate) fn exam_result(
    store: &NotebookStore,
    entry_id: &str,
    session_id: &str,
) -> Result<Value, String> {
    store.with_write_lock(|| {
        let root = store.root()?;
        let conn = notebook_db::open(root)?;
        if notebook_catalog::reading_protected(root, &conn)? { return Err("실전 시험을 마친 뒤 지난 결과를 확인할 수 있습니다.".into()); }
        let payload: String = conn.query_row("SELECT payload FROM records WHERE document='exam-sessions.json'
            AND id=?1 AND json_extract(summary,'$.entryId')=?2 AND json_extract(summary,'$.status')='submitted'",
            rusqlite::params![session_id,entry_id], |row| row.get(0)).map_err(error)?;
        serde_json::from_str(&payload).map_err(error)
    })
}

pub(crate) fn save_generated(store: &NotebookStore, exam: Value) -> Result<(), String> {
    let id = exam["id"]
        .as_str()
        .filter(|id| !id.trim().is_empty())
        .ok_or("모의고사 ID가 없습니다.")?;
    store.with_write_lock(|| {
        let root = store.root()?;
        let mut conn = notebook_db::open(root)?;
        if notebook_catalog::reading_protected(root, &conn)? {
            return Err("실전 시험을 마친 뒤 모의고사를 저장하세요.".into());
        }
        let tx = conn.transaction().map_err(error)?;
        let ordinal: usize = tx
            .query_row(
                "SELECT coalesce(min(CASE WHEN id=?1 THEN ordinal END),max(ordinal)+1,0)
             FROM records WHERE document='generated-exams.json'",
                [id],
                |row| row.get(0),
            )
            .map_err(error)?;
        let bytes = serde_json::to_vec(&[&exam]).map_err(error)?;
        notebook_catalog::insert_document_at(&tx, Document::Generated, &bytes, ordinal, false)?;
        notebook_db::bump(&tx, Document::Generated)?;
        tx.commit().map_err(error)
    })
}

pub(crate) fn submit(
    store: &NotebookStore,
    input: exam_submission::ExamSubmissionTransactionInput,
    expected: Option<String>,
) -> Result<exam_submission::ExamSubmissionTransactionResult, String> {
    store.with_write_lock(|| {
        let root = store.root()?;
        exam_submission::ensure_no_pending_exam_submission_journal(&root.join(exam_submission::EXAM_SUBMISSION_JOURNAL_FILE))?;
        let submitted = input.submitted_session;
        let id = submitted["id"].as_str().ok_or("시험 기록 ID가 없습니다.")?;
        let source = submitted["entryId"].as_str().filter(|id| !id.is_empty()).ok_or("원본 시험지 연결이 없습니다.")?;
        if submitted["status"] != "submitted" { return Err("시험이 제출 상태가 아닙니다.".into()); }
        let mut conn = notebook_db::open(root)?;
        let tx = conn.transaction().map_err(error)?;
        if let Some(exam_id) = source.strip_prefix("generated:") {
            let saved: bool = tx.query_row(
                "SELECT EXISTS(SELECT 1 FROM records WHERE document='generated-exams.json' AND id=?1)",
                [exam_id], |row| row.get(0),
            ).map_err(error)?;
            if !saved { return Err("저장된 모의고사를 찾을 수 없습니다.".into()); }
        }
        let existing: Option<String> = tx.query_row(
            "SELECT payload FROM records WHERE document='exam-sessions.json' AND id=?1",
            [id], |row| row.get(0),
        ).optional().map_err(error)?;
        let existing: Value = existing.map(|body| serde_json::from_str(&body)).transpose().map_err(error)?.unwrap_or(Value::Null);
        let mode = |value: &Value| value["mode"].as_str() == Some("real");
        if !existing.is_null() && (existing["entryId"] != source || mode(&existing) != mode(&submitted)) {
            return Err("시험 기록의 원본 또는 모드가 변경되었습니다.".into());
        }
        if existing["status"] == "submitted" {
            return Ok(exam_submission::ExamSubmissionTransactionResult {
                entries: Vec::new(), sessions: serde_json::json!([existing]), added_entry_ids: Vec::new(),
                revision: notebook_db::revision(&tx, Document::Entries)?,
            });
        }
        if existing["updatedAt"].as_str() != expected.as_deref() {
            return Err("다른 창에서 시험 기록을 수정했습니다. 시험을 다시 열어 주세요.".into());
        }
        let mut known = std::collections::HashSet::new();
        {
            let mut stmt = tx.prepare("SELECT json_extract(payload,'$.generatedFromQuestionNumber') FROM records
                WHERE document='entries.json' AND json_extract(payload,'$.generatedFromExamSessionId')=?1").map_err(error)?;
            for number in stmt.query_map([id], |row| row.get::<_, Option<String>>(0)).map_err(error)? {
                if let Some(number) = number.map_err(error)? { known.insert(crate::notebook_store::normalize_question_number(&number)); }
            }
        }
        let mut derived = Vec::new();
        for entry in input.derived_entries {
            if entry.extra.get("generatedFromExamSessionId").and_then(Value::as_str) != Some(id) { return Err("오답의 출처가 제출한 시험과 일치하지 않습니다.".into()); }
            let number = entry.extra.get("generatedFromQuestionNumber").and_then(Value::as_str).ok_or("오답에 문항 번호가 없습니다.")?;
            if known.insert(crate::notebook_store::normalize_question_number(number)) { derived.push(entry); }
        }
        let revision = if derived.is_empty() {
            notebook_db::revision(&tx, Document::Entries)?
        } else {
            notebook_catalog::append_entries(&tx, &derived)?;
            notebook_db::bump(&tx, Document::Entries)?
        };
        notebook_db::write_session(&tx, &submitted, existing["updatedAt"].as_str())?;
        tx.commit().map_err(error)?;
        Ok(exam_submission::ExamSubmissionTransactionResult {
            added_entry_ids: derived.iter().map(|entry| entry.id.clone()).collect(),
            entries: derived, sessions: serde_json::json!([submitted]), revision,
        })
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn scoped_generated_save_updates_one_exam_and_supports_submission() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let store = NotebookStore::new(root.join("entries.json"), root.join("images"));
        notebook_db::migrate(&store).unwrap();
        let exam = |id: &str, title: &str| json!({"id":id,"title":title,"questions":[]});
        save_generated(&store, exam("a", "original")).unwrap();
        save_generated(&store, exam("b", "other")).unwrap();
        save_generated(&store, exam("a", "updated")).unwrap();
        let conn = notebook_db::open(root).unwrap();
        let stored: Vec<String> = conn.prepare("SELECT json_extract(summary,'$.title') FROM records WHERE document='generated-exams.json' ORDER BY ordinal")
            .unwrap().query_map([], |row| row.get(0)).unwrap().collect::<Result<_, _>>().unwrap();
        assert_eq!(stored, ["updated", "other"]);
        let session = |entry| json!({"entryId":entry,"id":"scoped", "status":"submitted","mode":"practice","startedAt":"a","updatedAt":"b","questions":[],"responses":[]});
        let input = |entry| exam_submission::ExamSubmissionTransactionInput {
            submitted_session: session(entry),
            derived_entries: vec![],
        };
        assert!(submit(&store, input("generated:missing"), None).is_err());
        assert!(submit(&store, input("generated:a"), None).is_ok());
        assert_eq!(
            exam_result(&store, "generated:a", "scoped").unwrap(),
            session("generated:a")
        );
    }

    #[test]
    fn scoped_edit_and_submission_preserve_other_records() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let path = root.join("entries.json");
        let store = NotebookStore::new(path.clone(), root.join("images"));
        let entry = |id| {
            json!({
                "id":id, "title":"원본", "subject":"수학", "question":"1. 문제", "myAnswer":"",
                "correctAnswer":"", "createdAt":"a", "updatedAt":"b", "mastered":false, "entryKind":"problem_sheet"
            })
        };
        std::fs::write(
            path,
            serde_json::to_vec(&json!([entry("one"), entry("other")])).unwrap(),
        )
        .unwrap();
        notebook_db::migrate(&store).unwrap();
        let snapshot = edit_snapshot(&store, "one").unwrap();
        let mut edited = snapshot.entry;
        edited.title = "수정".into();
        let patch =
            || serde_json::from_value(json!({"ordinal":snapshot.ordinal,"entry":edited})).unwrap();
        notebook_db::patch_entries_with_guard(&store, &snapshot.revision, vec![patch()], true)
            .unwrap();
        assert!(notebook_db::patch_entries_with_guard(
            &store,
            &snapshot.revision,
            vec![patch()],
            true
        )
        .is_err());
        let archived = json!({"entryId":"other","id":"old","status":"in_progress","mode":"practice","startedAt":"a","updatedAt":"b","questions":[],"responses":[]});
        notebook_db::save_session(root, &archived, None).unwrap();
        let mut derived = entry("derived");
        derived["entryKind"] = json!("wrong_answer");
        derived["generatedFromExamSessionId"] = json!("attempt");
        derived["generatedFromQuestionNumber"] = json!("1");
        let submitted = json!({"entryId":"one","id":"attempt","status":"submitted","mode":"practice","startedAt":"a","updatedAt":"b","submittedAt":"c","questions":[],"responses":[]});
        let input = || exam_submission::ExamSubmissionTransactionInput {
            submitted_session: submitted.clone(),
            derived_entries: vec![serde_json::from_value(derived.clone()).unwrap()],
        };
        assert_eq!(
            submit(&store, input(), None).unwrap().added_entry_ids,
            ["derived"]
        );
        assert!(submit(&store, input(), None)
            .unwrap()
            .added_entry_ids
            .is_empty());
        assert_eq!(
            sessions(&store, "one").unwrap().as_slice(),
            std::slice::from_ref(&submitted)
        );
        assert_eq!(sessions(&store, "other").unwrap(), vec![archived]);
        assert!(read_sessions(&store, "one", true).unwrap().is_empty());
        let history = exam_history(&store, "one", 0).unwrap();
        assert_eq!(history.total, 1);
        assert_eq!(history.items[0]["id"], "attempt");
        assert_eq!(history.items[0]["updatedAt"], "c");
        assert!(history.items[0].get("questions").is_none());
        assert!(exam_history(&store, "one", 20).unwrap().items.is_empty());
        assert_eq!(exam_result(&store, "one", "attempt").unwrap(), submitted);
        assert!(exam_result(&store, "other", "attempt").is_err());
        let (entries, _) = store.entries_snapshot().unwrap();
        assert_eq!(
            entries
                .iter()
                .map(|entry| entry.id.as_str())
                .collect::<Vec<_>>(),
            ["one", "other", "derived"]
        );
    }
}
