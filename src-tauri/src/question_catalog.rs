//! Rebuildable question search data in the canonical SQLite database.
use crate::notebook_catalog::{self, Document};
use crate::notebook_store::{normalize_question_number, parse_question_blocks, NotebookStore};
use crate::{notebook_db, WrongAnswerEntry};
use rusqlite::functions::FunctionFlags;
use rusqlite::{params, params_from_iter, OptionalExtension, Transaction};
use serde::{Deserialize, Serialize};
use serde_json::Value;

fn error(err: impl std::fmt::Display) -> String {
    err.to_string()
}

#[derive(Deserialize)]
pub(crate) struct Term {
    field: Option<String>,
    value: String,
}

#[derive(Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub(crate) struct Filters {
    include_facets: bool,
    sample: bool,
    subject: Option<String>,
    review_mode: Option<String>,
    source_type: Option<String>,
    unit: Option<String>,
    subunit: Option<String>,
    concept: Option<String>,
    tag: Option<String>,
    year: Option<String>,
    min_difficulty: Option<u32>,
    min_importance: Option<u32>,
    min_quality: Option<u32>,
    answer_type: Option<String>,
    answer_state: Option<String>,
    explanation_state: Option<String>,
    has_images: Option<String>,
    wrong_only: bool,
    review_due_only: bool,
    sort: Option<String>,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct QuestionRow {
    entry_id: String,
    entry_kind: String,
    title: String,
    subject: String,
    number: String,
    excerpt: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct QuestionPage {
    items: Vec<QuestionRow>,
    total: usize,
    counts: std::collections::BTreeMap<String, usize>,
    facets: std::collections::BTreeMap<String, Vec<String>>,
    revision: String,
    protected: bool,
}

fn initials(text: &str) -> String {
    const ONSETS: [char; 19] = [
        'ㄱ', 'ㄲ', 'ㄴ', 'ㄷ', 'ㄸ', 'ㄹ', 'ㅁ', 'ㅂ', 'ㅃ', 'ㅅ', 'ㅆ', 'ㅇ', 'ㅈ', 'ㅉ', 'ㅊ',
        'ㅋ', 'ㅌ', 'ㅍ', 'ㅎ',
    ];
    text.chars()
        .map(|character| {
            let code = character as u32;
            if (0xac00..=0xd7a3).contains(&code) {
                ONSETS[((code - 0xac00) / 588) as usize]
            } else {
                character
            }
        })
        .collect()
}

fn strings(value: &Value) -> impl Iterator<Item = &str> {
    value
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
}

fn index_entry(tx: &Transaction<'_>, record: i64, entry: WrongAnswerEntry) -> Result<(), String> {
    let structured = entry
        .extra
        .get("structuredQuestions")
        .and_then(Value::as_array);
    let blocks = match entry.entry_kind.as_str() {
        "wrong_answer" if !entry.question.trim().is_empty() => vec![(
            entry
                .extra
                .get("generatedFromQuestionNumber")
                .and_then(Value::as_str)
                .or_else(|| {
                    entry
                        .extra
                        .get("questionMeta")
                        .and_then(Value::as_array)
                        .and_then(|items| items.first())
                        .and_then(|item| item["questionNumber"].as_str())
                })
                .or_else(|| {
                    entry
                        .answer_key
                        .first()
                        .and_then(|item| item["questionNumber"].as_str())
                })
                .unwrap_or("1")
                .to_owned(),
            entry.question.clone(),
            Vec::new(),
        )],
        "problem_sheet" => match structured.filter(|items| !items.is_empty()) {
            Some(items) => items
                .iter()
                .filter_map(|item| {
                    Some((
                        item.get("questionNumber")?.as_str()?.to_owned(),
                        item["questionText"].as_str().unwrap_or_default().to_owned(),
                        strings(&item["choices"]).map(str::to_owned).collect(),
                    ))
                })
                .collect(),
            None => parse_question_blocks(&entry.question),
        },
        _ => Vec::new(),
    };
    let mut insert = tx.prepare_cached(
        "INSERT INTO question_catalog_rows(record_id,position,number,title,body,subject,unit,source,tag,metadata,initials)
         VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11)"
    ).map_err(error)?;
    let problem_source = entry.extra.get("problemSource").unwrap_or(&Value::Null);
    let source = ["sourceLabel", "examName", "seriesName"]
        .iter()
        .filter_map(|key| problem_source[*key].as_str())
        .collect::<Vec<_>>()
        .join(" ");
    for (position, (number, body, choices)) in blocks.into_iter().enumerate() {
        let number = normalize_question_number(&number);
        let meta = entry
            .extra
            .get("questionMeta")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .find(|meta| {
                meta["questionNumber"]
                    .as_str()
                    .is_some_and(|value| normalize_question_number(value) == number)
            })
            .unwrap_or(&Value::Null);
        let specific = &meta["classification"];
        let field = |key: &str| &specific[key];
        let subject = field("subject").as_str().unwrap_or(&entry.subject);
        let unit = ["unit", "subunit"]
            .iter()
            .filter_map(|key| field(key).as_str())
            .collect::<Vec<_>>()
            .join(" ");
        let tags = strings(field("tags"))
            .chain(entry.tags.iter().map(String::as_str))
            .collect::<Vec<_>>()
            .join("\n");
        let concepts = strings(field("concepts")).collect::<Vec<_>>().join("\n");
        let default_answer_type = if choices.is_empty() {
            "unknown"
        } else {
            "multiple_choice"
        };
        let body = std::iter::once(body)
            .chain(choices)
            .collect::<Vec<_>>()
            .join("\n");
        let onsets = [
            entry.title.as_str(),
            &body,
            subject,
            &unit,
            &source,
            &tags,
            &concepts,
        ]
        .map(initials)
        .join("\n")
        .to_lowercase();
        insert
            .execute(params![
                record,
                position,
                number,
                entry.title,
                body,
                subject,
                unit,
                source,
                tags,
                concepts,
                onsets
            ])
            .map_err(error)?;
        let answer = entry
            .answer_key
            .iter()
            .find(|answer| {
                answer["questionNumber"]
                    .as_str()
                    .is_some_and(|value| normalize_question_number(value) == number)
            })
            .unwrap_or(&Value::Null);
        let text = |value: &Value| value.as_str().is_some_and(|value| !value.trim().is_empty());
        let wrong = meta["needsReview"] == true
            || meta["mistakeAnalysis"]["causes"]
                .as_array()
                .is_some_and(|items| !items.is_empty())
            || entry
                .extra
                .get("reviewAttempts")
                .and_then(Value::as_array)
                .is_some_and(|items| {
                    items.iter().any(|attempt| {
                        attempt["correct"] == false
                            && attempt["questionNumber"]
                                .as_str()
                                .is_some_and(|value| normalize_question_number(value) == number)
                    })
                });
        let facts = serde_json::json!({
            "sourceType":field("sourceType").as_str().or_else(|| problem_source["type"].as_str()).unwrap_or("unknown"),
            "unit":field("unit"), "subunit":field("subunit"), "concepts":field("concepts"),
            "tags":field("tags"), "year":problem_source["examYear"],
            "difficulty":meta["difficultyScore"], "quality":meta["rating"]["qualityScore"],
            "importance":meta["rating"]["importanceScore"].as_f64().or_else(|| if meta["important"] == true { Some(100.0) } else { None }),
            "answerType":field("answerType").as_str().unwrap_or(default_answer_type),
            "answer":text(&answer["answer"]) || (entry.entry_kind == "wrong_answer" && !entry.correct_answer.trim().is_empty()),
            "explanation":text(&answer["explanation"]) || text(&answer["strategy"])
                || strings(&answer["steps"]).any(|step| !step.trim().is_empty())
                || (entry.entry_kind == "wrong_answer" && entry.explanation_parts.iter().any(|part| !part.text.trim().is_empty())),
            "images":!entry.question_images.is_empty() || !entry.figures.is_empty()
                || entry.extra.get("sourcePageImages").and_then(Value::as_array).is_some_and(|pages| !pages.is_empty()),
            "wrong":wrong, "due":meta["review"]["dueAt"],
            "important":meta["important"] == true,
            "needsReview":meta["needsReview"] == true,
            "archived":meta["review"]["phase"] == "archived",
            "noteDue":entry.review.as_ref().and_then(|review| review["dueAt"].as_str()),
            "noteArchived":entry.review.as_ref().is_some_and(|review| review["phase"] == "archived")
                || (entry.mastered && entry.review.as_ref().is_none_or(|review| review["phase"].is_null() && review["dueAt"].is_null())),
            "noteMastered":entry.mastered,
            "difficult":entry.difficult || matches!(entry.difficulty.as_str(), "high" | "medium")
                || meta["difficultyScore"].as_i64().or_else(|| answer["difficultyScore"].as_i64()).unwrap_or(0) >= 61
                || meta["important"] == true || answer["needsReview"] == true,
        });
        tx.execute(
            "INSERT INTO question_catalog_facts VALUES (?1,?2)",
            params![tx.last_insert_rowid(), facts.to_string()],
        )
        .map_err(error)?;
    }
    Ok(())
}

fn sync_index(tx: &Transaction<'_>) -> Result<(), String> {
    let needs_facts: bool = tx
        .query_row(
            "SELECT NOT EXISTS(SELECT 1 FROM sqlite_master WHERE name='question_catalog_facts')",
            [],
            |row| row.get(0),
        )
        .map_err(error)?;
    tx.execute_batch(include_str!("question_catalog.sql"))
        .map_err(error)?;
    if needs_facts {
        tx.execute_batch("INSERT OR IGNORE INTO question_catalog_dirty SELECT record_id FROM question_catalog_sources;
                          DELETE FROM question_catalog_sources WHERE EXISTS(SELECT 1 FROM question_catalog_dirty);").map_err(error)?;
    }
    let dirty: bool = tx
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM question_catalog_dirty)",
            [],
            |row| row.get(0),
        )
        .map_err(error)?;
    if dirty {
        tx.execute_batch(
            "DELETE FROM question_catalog_rows WHERE record_id IN (SELECT record_id FROM question_catalog_dirty);
             DELETE FROM question_catalog_dirty;",
        )
        .map_err(error)?;
    }
    let mut statement = tx
        .prepare(
            "SELECT r.rowid,r.payload FROM records r
         WHERE r.document='entries.json' AND r.entry_kind IN ('problem_sheet','wrong_answer')
         AND NOT EXISTS(SELECT 1 FROM question_catalog_sources s WHERE s.record_id=r.rowid)",
        )
        .map_err(error)?;
    let mut pending = statement.query([]).map_err(error)?;
    while let Some(row) = pending.next().map_err(error)? {
        let record: i64 = row.get(0).map_err(error)?;
        let payload: String = row.get(1).map_err(error)?;
        index_entry(tx, record, serde_json::from_str(&payload).map_err(error)?)?;
        tx.execute("INSERT INTO question_catalog_sources VALUES (?1)", [record])
            .map_err(error)?;
    }
    Ok(())
}

pub(crate) fn page(
    store: &NotebookStore,
    groups: Vec<Vec<Term>>,
    subject: Option<String>,
    offset: usize,
    limit: usize,
) -> Result<QuestionPage, String> {
    page_filtered(store, groups, subject, offset, limit, Filters::default())
}

pub(crate) fn page_filtered(
    store: &NotebookStore,
    groups: Vec<Vec<Term>>,
    subject: Option<String>,
    offset: usize,
    limit: usize,
    filters: Filters,
) -> Result<QuestionPage, String> {
    if groups.iter().map(Vec::len).sum::<usize>() > 32 {
        return Err("검색어는 32개까지 입력할 수 있습니다.".into());
    }
    store.with_write_lock(|| {
        let root = store.root()?;
        let mut conn = notebook_db::open(root)?;
        conn.create_scalar_function("unicode_lower", 1, FunctionFlags::SQLITE_UTF8 | FunctionFlags::SQLITE_DETERMINISTIC, |context| {
            Ok(context.get::<String>(0)?.to_lowercase())
        }).map_err(error)?;
        let revision = notebook_db::revision(&conn, Document::Entries)?;
        if notebook_catalog::reading_protected(&root, &conn)? {
            return Ok(QuestionPage { items: Vec::new(), total: 0, counts: Default::default(), facets: Default::default(), revision, protected: true });
        }
        let tx = conn.transaction().map_err(error)?;
        sync_index(&tx)?;
        let counts = {
            let mut stmt = tx.prepare("SELECT subject,count(*) FROM question_catalog_rows GROUP BY subject").map_err(error)?;
            let rows = stmt.query_map([], |row| Ok((row.get(0)?, row.get(1)?))).map_err(error)?;
            rows.collect::<Result<_, _>>().map_err(error)?
        };
        let mut facets = std::collections::BTreeMap::new();
        if filters.include_facets {
            for (name, query) in [
                ("units", "SELECT DISTINCT json_extract(data,'$.unit') AS value FROM question_catalog_facts"),
                ("subunits", "SELECT DISTINCT json_extract(data,'$.subunit') AS value FROM question_catalog_facts"),
                ("years", "SELECT DISTINCT CAST(json_extract(data,'$.year') AS TEXT) AS value FROM question_catalog_facts"),
                ("concepts", "SELECT DISTINCT j.value AS value FROM question_catalog_facts f,json_each(f.data,'$.concepts') j"),
                ("tags", "SELECT DISTINCT j.value AS value FROM question_catalog_facts f,json_each(f.data,'$.tags') j"),
            ] {
                let mut stmt = tx.prepare(&format!("SELECT value FROM ({query}) WHERE value IS NOT NULL AND value<>'' ORDER BY value LIMIT 200")).map_err(error)?;
                let rows = stmt.query_map([], |row| row.get(0)).map_err(error)?;
                facets.insert(name.to_string(), rows.collect::<Result<_, _>>().map_err(error)?);
            }
        }
        let mut arguments: Vec<Value> = vec![subject.map_or(Value::Null, Value::String)];
        let mut search = String::from(" FROM question_catalog_rows q JOIN records r ON r.rowid=q.record_id
            JOIN question_catalog_facts f ON f.question_id=q.id WHERE (?1 IS NULL OR q.subject=?1)");
        if let Some(subject) = filters.subject.filter(|subject| subject != "all") {
            arguments.push(Value::String(subject));
            search.push_str(&format!(" AND q.subject=?{}", arguments.len()));
        }
        for (field, value) in [("sourceType",filters.source_type),("unit",filters.unit),("subunit",filters.subunit),("year",filters.year),("answerType",filters.answer_type)] {
            if let Some(value) = value.filter(|value| !value.is_empty() && value != "all") {
                arguments.push(Value::String(value));
                search.push_str(&format!(" AND CAST(json_extract(f.data,'$.{field}') AS TEXT)=?{}", arguments.len()));
            }
        }
        for (field, value) in [("concepts",filters.concept),("tags",filters.tag)] {
            if let Some(value) = value.filter(|value| !value.is_empty() && value != "all") {
                arguments.push(Value::String(value));
                search.push_str(&format!(" AND EXISTS(SELECT 1 FROM json_each(f.data,'$.{field}') WHERE value=?{})", arguments.len()));
            }
        }
        for (field, value) in [("difficulty",filters.min_difficulty),("importance",filters.min_importance),("quality",filters.min_quality)] {
            if let Some(value) = value {
                arguments.push(Value::String(value.to_string()));
                search.push_str(&format!(" AND coalesce(json_extract(f.data,'$.{field}'),0)>=CAST(?{} AS REAL)", arguments.len()));
            }
        }
        for (field, value) in [("answer",filters.answer_state),("explanation",filters.explanation_state),("images",filters.has_images)] {
            if let Some(flag) = match value.as_deref() { Some("has") => Some(1), Some("missing") => Some(0), _ => None } {
                search.push_str(&format!(" AND json_extract(f.data,'$.{field}')={flag}"));
            }
        }
        if filters.wrong_only { search.push_str(" AND json_extract(f.data,'$.wrong')=1"); }
        if filters.review_due_only { search.push_str(" AND julianday(json_extract(f.data,'$.due')) <= julianday('now')"); }
        match filters.review_mode.as_deref() {
            Some("today") => search.push_str(
                " AND ((r.entry_kind='problem_sheet' AND (json_extract(f.data,'$.important')=1 OR json_extract(f.data,'$.needsReview')=1
                 OR (json_extract(f.data,'$.archived')=0 AND json_extract(f.data,'$.due') IS NOT NULL
                 AND coalesce(date(json_extract(f.data,'$.due'),'localtime')<=date('now','localtime'),1))))
                 OR (r.entry_kind='wrong_answer' AND json_extract(f.data,'$.noteArchived')=0
                 AND coalesce(date(json_extract(f.data,'$.noteDue'),'localtime')<=date('now','localtime'),1)))"
            ),
            Some("important") => search.push_str(" AND r.entry_kind='problem_sheet' AND json_extract(f.data,'$.important')=1"),
            Some("difficult") => search.push_str(" AND json_extract(f.data,'$.difficult')=1 AND (r.entry_kind='problem_sheet' OR json_extract(f.data,'$.noteMastered')=0)"),
            Some("random") => search.push_str(" AND (r.entry_kind='problem_sheet' OR json_extract(f.data,'$.noteMastered')=0)"),
            _ => {}
        }
        let mut alternatives = Vec::new();
        for group in groups.into_iter().filter(|group| !group.is_empty()) {
            let mut clauses = Vec::new();
            for term in group {
                let columns: &[&str] = match term.field.as_deref() {
                    Some("subject") => &["subject"],
                    Some("unit") => &["unit"],
                    Some("source") => &["source"],
                    Some("tag") => &["tag"],
                    _ => &["title","body","subject","unit","source","tag","metadata","initials"],
                };
                let value = term.value.to_lowercase();
                let position = arguments.len() + 1;
                arguments.push(Value::String(value.clone()));
                let checks = columns.iter().map(|column| format!("instr(unicode_lower(q.{column}),?{position})>0")).collect::<Vec<_>>().join(" OR ");
                let mut clause = format!("({checks})");
                if value.chars().count() >= 3 && !value.contains('\0') {
                    let phrase = format!("\"{}\"", value.replace('"', "\"\""));
                    arguments.push(Value::String(phrase));
                    clause.push_str(&format!(" AND q.id IN (SELECT rowid FROM question_catalog_fts WHERE question_catalog_fts MATCH ?{})", arguments.len()));
                }
                clauses.push(clause);
            }
            alternatives.push(format!("({})", clauses.join(" AND ")));
        }
        if !alternatives.is_empty() { search.push_str(&format!(" AND ({})", alternatives.join(" OR "))); }
        let values = arguments.iter().map(|value| value.as_str());
        let total = tx.query_row(&format!("SELECT count(*){search}"), params_from_iter(values.clone()), |row| row.get(0)).map_err(error)?;
        let order = if filters.sample { "random()," } else { match filters.sort.as_deref() {
            Some("difficulty") => "json_extract(f.data,'$.difficulty') DESC,",
            Some("importance") => "json_extract(f.data,'$.importance') DESC,",
            Some("quality") => "json_extract(f.data,'$.quality') DESC,",
            Some("review_due") => "json_extract(f.data,'$.due') ASC NULLS LAST,",
            _ => "",
        }};
        let mut result = tx.prepare(&format!("SELECT r.id,r.entry_kind,q.title,q.subject,q.number,substr(q.body,1,240){search}
             ORDER BY {order} json_extract(r.summary,'$.updatedAt') DESC,r.ordinal,q.position LIMIT {} OFFSET {}", limit.clamp(1,100), offset.min(total))).map_err(error)?;
        let items = result.query_map(params_from_iter(values), |row| Ok(QuestionRow {
            entry_id: row.get(0)?, entry_kind: row.get(1)?, title: row.get(2)?, subject: row.get(3)?,
            number: row.get(4)?, excerpt: row.get(5)?,
        })).map_err(error)?.collect::<Result<Vec<_>,_>>().map_err(error)?;
        drop(result);
        tx.commit().map_err(error)?;
        Ok(QuestionPage { items, total, counts, facets, revision, protected: false })
    })
}

pub(crate) fn entry(store: &NotebookStore, id: &str) -> Result<Option<WrongAnswerEntry>, String> {
    store.with_write_lock(|| {
        let root = store.root()?;
        let conn = notebook_db::open(root)?;
        if notebook_catalog::reading_protected(&root, &conn)? {
            return Err("실전 시험 진행 중에는 시험 보호 확인을 거쳐야 자료를 열 수 있습니다.".into());
        }
        let payload: Option<String> = conn.query_row(
            "SELECT payload FROM records WHERE document='entries.json' AND id=?1 ORDER BY ordinal LIMIT 1",
            [id], |row| row.get(0),
        ).optional().map_err(error)?;
        payload.map(|data| serde_json::from_str(&data).map_err(error)).transpose()
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn catalog_survives_reopen_and_refreshes_only_edited_sources() {
        let dir = tempfile::tempdir().unwrap();
        let entries = dir.path().join("entries.json");
        let items: Vec<_> = (0..34).map(|index| json!({
            "id": format!("sheet-{index}"), "title": "대수 시험", "subject": "수학",
            "entryKind": "problem_sheet", "question": "1. 이차방정식\n① A\n② B",
            "myAnswer": "", "correctAnswer": "", "createdAt": "2026-01-01", "updatedAt": "2026-01-01",
            "mastered": false
        })).collect();
        std::fs::write(&entries, serde_json::to_vec(&items).unwrap()).unwrap();
        let store = NotebookStore::new(entries, dir.path().join("images"));
        notebook_db::migrate(&store).unwrap();
        let search = || {
            vec![vec![Term {
                field: None,
                value: "ㅇㅊㅂㅈㅅ".into(),
            }]]
        };
        let first = page(&store, search(), Some("수학".into()), 0, 30).unwrap();
        assert_eq!((first.total, first.items.len()), (34, 30));
        let with_answers = Filters {
            answer_state: Some("has".into()),
            ..Default::default()
        };
        assert_eq!(
            page_filtered(&store, search(), None, 0, 30, with_answers)
                .unwrap()
                .total,
            0
        );
        let missing = Filters {
            answer_state: Some("missing".into()),
            include_facets: true,
            ..Default::default()
        };
        assert_eq!(
            page_filtered(&store, search(), None, 0, 30, missing)
                .unwrap()
                .total,
            34
        );
        let next = page(&store, search(), None, 30, 30).unwrap();
        assert_eq!((next.total, next.items.len()), (34, 4));
        assert_eq!(next.items[0].entry_id, "sheet-30");
        assert_eq!(entry(&store, "sheet-30").unwrap().unwrap().id, "sheet-30");

        let conn = notebook_db::open(dir.path()).unwrap();
        conn.execute("UPDATE records SET payload=json_set(payload,'$.question','1. 삼각함수') WHERE id='sheet-0'", []).unwrap();
        assert_eq!(
            conn.query_row("SELECT count(*) FROM question_catalog_sources", [], |r| r
                .get::<_, i64>(
                0
            ))
            .unwrap(),
            33
        );
        assert_eq!(page(&store, search(), None, 0, 30).unwrap().total, 33);
        assert_eq!(
            page(
                &store,
                vec![vec![Term {
                    field: None,
                    value: "삼각함수".into()
                }]],
                None,
                0,
                30
            )
            .unwrap()
            .total,
            1
        );
        conn.execute("DELETE FROM records WHERE id='sheet-0'", [])
            .unwrap();
        assert_eq!(page(&store, Vec::new(), None, 0, 100).unwrap().total, 33);

        conn.execute("INSERT INTO records(document,ordinal,id,subject,entry_kind,summary,payload,search_text)
            VALUES('exam-sessions.json',0,'real','수학','','{\"status\":\"in_progress\"}','{\"mode\":\"real\"}','')", []).unwrap();
        assert!(page(&store, Vec::new(), None, 0, 30).unwrap().protected);
        assert!(entry(&store, "sheet-30").is_err());
    }
}
