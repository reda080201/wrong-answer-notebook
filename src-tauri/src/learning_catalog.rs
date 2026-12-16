use crate::{notebook_catalog, notebook_db, notebook_store::NotebookStore};
use rusqlite::{functions::FunctionFlags, params, params_from_iter, Connection};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

fn err(error: impl std::fmt::Display) -> String {
    error.to_string()
}

#[derive(Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub(crate) struct LearningQuery {
    subject: Option<String>,
    groups: Vec<Vec<Term>>,
    domain: String,
    unit: String,
    #[serde(rename = "type")]
    kind: String,
    importance: String,
    review_status: String,
    linked_only: bool,
    thinkers: Vec<String>,
    life_ethics_kinds: Vec<String>,
    target: Option<(String, String)>,
    offset: usize,
}

#[derive(Deserialize)]
struct Term {
    field: Option<String>,
    value: String,
}

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct LearningPage {
    items: Vec<Value>,
    counts: std::collections::BTreeMap<String, usize>,
    units: Vec<String>,
    thinkers: Vec<String>,
    total: usize,
    offset: usize,
    protected: bool,
}

const SIZE: usize = 30;
const SOURCE: &str = " FROM records r JOIN json_each(r.payload,'$.learningBlocks') b
    WHERE r.document='entries.json' AND b.type='object'";
const BODY: &str = "coalesce(b.value,'') || ' ' || coalesce(json_extract(r.summary,'$.title'),'') || ' ' || r.subject";
const THINKERS: &str = "json_each(json_extract(b.value,'$.subjectMetadata')) m, json_each(CASE WHEN m.type='array' THEN m.value ELSE '[]' END) t";

fn domain(subject: &str) -> &str {
    match subject.trim() {
        "수학" | "공통수학" | "수학Ⅰ" | "수학Ⅱ" | "미적분" | "확률과 통계" | "확통" | "기하" => {
            "math"
        }
        "언어와 매체" | "언매" => "language_media",
        "사회문화" | "사회·문화" | "사회ㆍ문화" | "사회 문화" | "사문" => {
            "social_culture"
        }
        "생활과 윤리" | "생윤" => "life_ethics",
        _ => "general",
    }
}

fn thinker(text: &str) -> String {
    let key: String = text
        .to_lowercase()
        .chars()
        .filter(|c| !c.is_whitespace() && !".·ㆍ_-".contains(*c))
        .collect();
    match key.as_str() {
        "밀" | "존스튜어트밀" | "js밀" => "존 스튜어트 밀".into(),
        _ => text.trim().into(),
    }
}

fn strings(
    conn: &Connection,
    query: &str,
    subject: &Option<String>,
) -> Result<Vec<String>, String> {
    let mut stmt = conn.prepare(query).map_err(err)?;
    let rows = stmt.query_map([subject], |row| row.get(0)).map_err(err)?;
    rows.collect::<Result<_, _>>().map_err(err)
}

pub(crate) fn cards(store: &NotebookStore, request: LearningQuery) -> Result<LearningPage, String> {
    if request.groups.iter().map(Vec::len).sum::<usize>() > 32 || request.thinkers.len() > 200 {
        return Err("검색 조건이 너무 많습니다.".into());
    }
    store.with_write_lock(|| {
        let root = store.root()?;
        let conn = notebook_db::open(root)?;
        if notebook_catalog::reading_protected(root, &conn)? {
            return Ok(LearningPage { protected: true, ..Default::default() });
        }
        let flags = FunctionFlags::SQLITE_UTF8 | FunctionFlags::SQLITE_DETERMINISTIC;
        conn.create_scalar_function("learning_domain", 1, flags, |c| Ok(domain(&c.get::<String>(0)?).to_owned())).map_err(err)?;
        conn.create_scalar_function("learning_thinker", 1, flags, |c| Ok(thinker(&c.get::<String>(0)?))).map_err(err)?;
        conn.create_scalar_function("learning_lower", 1, flags, |c| Ok(c.get::<String>(0)?.to_lowercase())).map_err(err)?;
        let counts = {
            let mut stmt = conn.prepare(&format!("SELECT json_extract(r.summary,'$.subject'),count(*){SOURCE} GROUP BY 1")).map_err(err)?;
            let rows = stmt.query_map([], |row| Ok((row.get(0)?, row.get(1)?))).map_err(err)?;
            rows.collect::<Result<_, _>>().map_err(err)?
        };
        let by_subject = format!("{SOURCE} AND (?1 IS NULL OR json_extract(r.summary,'$.subject')=?1)");
        let units = strings(&conn, &format!("SELECT DISTINCT trim(json_extract(b.value,'$.unit')){by_subject}
            AND trim(coalesce(json_extract(b.value,'$.unit'),''))<>'' ORDER BY 1"), &request.subject)?;
        let thinkers = strings(&conn, &format!("SELECT DISTINCT learning_thinker(t.value)
            FROM records r JOIN json_each(r.payload,'$.learningBlocks') b, {THINKERS}
            WHERE r.document='entries.json' AND (?1 IS NULL OR json_extract(r.summary,'$.subject')=?1)
            AND m.key IN ('thinkers','comparisonThinkers') AND m.type='array' AND t.type='text' ORDER BY 1"), &request.subject)?;
        let mut query = by_subject;
        let mut values = vec![request.subject];
        for (value, expression) in [
            (request.domain, "coalesce(json_extract(b.value,'$.subjectDomain'),learning_domain(r.subject))"),
            (request.unit, "json_extract(b.value,'$.unit')"), (request.kind, "json_extract(b.value,'$.type')"),
            (request.importance, "coalesce(json_extract(b.value,'$.importance'),'reference')"),
            (request.review_status, "coalesce(json_extract(b.value,'$.reviewStatus'),'draft')"),
        ] {
            if !value.is_empty() && value != "all" {
                values.push(Some(value));
                query.push_str(&format!(" AND {expression}=?{}", values.len()));
            }
        }
        if request.linked_only {
            query.push_str(" AND (coalesce(json_extract(b.value,'$.sourceQuestionNumber'),'')<>'' OR json_array_length(b.value,'$.sourceReferences')>0)");
        }
        if !request.thinkers.is_empty() {
            let first = values.len() + 1;
            values.extend(request.thinkers.into_iter().map(|name| Some(thinker(&name))));
            let list = (first..=values.len()).map(|i| format!("?{i}")).collect::<Vec<_>>().join(",");
            query.push_str(&format!(" AND EXISTS(SELECT 1 FROM {THINKERS}
                WHERE m.key IN ('thinkers','comparisonThinkers','thinkerAliases') AND m.type='array' AND t.type='text' AND learning_thinker(t.value) IN ({list}))"));
        }
        let mut kinds = Vec::new();
        if request.life_ethics_kinds.iter().any(|kind| kind == "passage_clue") {
            kinds.push("(json_array_length(b.value,'$.subjectMetadata.passageClues')>0 OR json_extract(b.value,'$.subjectMetadata.knowledgeType')='passage_pattern')");
        }
        if request.life_ethics_kinds.iter().any(|kind| kind == "incorrect_choice") {
            kinds.push("(json_array_length(b.value,'$.subjectMetadata.rejectedClaims')>0 OR EXISTS(SELECT 1 FROM json_each(b.value,'$.choiceExamples') c WHERE json_extract(c.value,'$.verdict')='incorrect'))");
        }
        if !kinds.is_empty() { query.push_str(&format!(" AND ({})", kinds.join(" OR "))); }
        let mut groups = Vec::new();
        for group in request.groups.into_iter().filter(|group| !group.is_empty()) {
            let mut terms = Vec::new();
            for term in group {
                let expression = match term.field.as_deref() {
                    Some("subject") => "r.subject",
                    Some("unit") => "coalesce(json_extract(b.value,'$.unit'),'') || ' ' || coalesce(json_extract(b.value,'$.subunit'),'')",
                    Some("source") => "coalesce(json_extract(r.summary,'$.title'),'')",
                    Some("tag") => "coalesce(json_extract(b.value,'$.keywords'),'')",
                    _ => BODY,
                };
                values.push(Some(term.value.to_lowercase()));
                terms.push(format!("instr(learning_lower({expression}),?{})>0",values.len()));
            }
            groups.push(format!("({})", terms.join(" AND ")));
        }
        if !groups.is_empty() { query.push_str(&format!(" AND ({})", groups.join(" OR "))); }
        let total: usize = conn.query_row(&format!("SELECT count(*){query}"), params_from_iter(&values), |row| row.get(0)).map_err(err)?;
        let order = " ORDER BY r.ordinal,CAST(b.key AS INTEGER)";
        let mut offset = request.offset.min(total.saturating_sub(1));
        if let Some((id, block)) = request.target {
            let first = values.len() + 1;
            let mut target_values = values.clone();
            target_values.extend([Some(id), Some(block)]);
            let position: Option<usize> = conn.query_row(&format!(
                "SELECT min(CASE WHEN id=?{first} AND block_id=?{} THEN position END) FROM
                (SELECT r.id,json_extract(b.value,'$.id') block_id,row_number() OVER ({order})-1 position{query})", first + 1
            ), params_from_iter(&target_values), |row| row.get(0)).map_err(err)?;
            if let Some(position) = position { offset = position / SIZE * SIZE; }
        }
        offset = offset / SIZE * SIZE;
        let mut stmt = conn.prepare(&format!("SELECT r.id,json_extract(r.summary,'$.title'),json_extract(r.summary,'$.subject'),
            json_extract(r.summary,'$.updatedAt'),json_extract(b.value,'$.id'),json_extract(b.value,'$.title'),
            json_extract(b.value,'$.unit'),json_extract(b.value,'$.type'),json_extract(b.value,'$.reviewStatus')
            {query}{order} LIMIT {SIZE} OFFSET {offset}")).map_err(err)?;
        let rows = stmt.query_map(params_from_iter(&values), |row| Ok(json!({
            "entryId":row.get::<_,String>(0)?, "sourceTitle":row.get::<_,String>(1)?, "subject":row.get::<_,String>(2)?,
            "updatedAt":row.get::<_,Option<String>>(3)?, "id":row.get::<_,Option<String>>(4)?,
            "title":row.get::<_,Option<String>>(5)?, "unit":row.get::<_,Option<String>>(6)?,
            "type":row.get::<_,Option<String>>(7)?, "reviewStatus":row.get::<_,Option<String>>(8)?
        }))).map_err(err)?;
        let items = rows.collect::<Result<_, _>>().map_err(err)?;
        Ok(LearningPage { items, counts, units, thinkers, total, offset, protected: false })
    })
}

pub(crate) fn candidates(
    store: &NotebookStore,
    subject: Option<String>,
    query: String,
    offset: usize,
) -> Result<Vec<Value>, String> {
    store.with_write_lock(|| {
        let root = store.root()?;
        let conn = notebook_db::open(root)?;
        if notebook_catalog::reading_protected(root, &conn)? {
            return Err("실전 시험을 마친 뒤 학습 후보를 열 수 있습니다.".into());
        }
        let mut stmt = conn
            .prepare(
                "SELECT summary FROM records WHERE document='entries.json'
            AND (?1 IS NULL OR json_extract(summary,'$.subject')=?1)
            AND json_array_length(payload,'$.answerKey')>0 AND instr(search_text,?2)>0
            ORDER BY ordinal LIMIT 31 OFFSET ?3",
            )
            .map_err(err)?;
        let rows = stmt
            .query_map(
                params![subject, query.trim().to_lowercase(), offset],
                |row| row.get::<_, String>(0),
            )
            .map_err(err)?;
        rows.map(|row| serde_json::from_str(&row.map_err(err)?).map_err(err))
            .collect()
    })
}

pub(crate) fn graph_rows(store: &NotebookStore, offset: usize) -> Result<Vec<Value>, String> {
    store.with_write_lock(|| {
        let root = store.root()?;
        let conn = notebook_db::open(root)?;
        if notebook_catalog::reading_protected(root, &conn)? { return Err("실전 시험을 마친 뒤 개념 관계를 열 수 있습니다.".into()); }
        let mut stmt = conn.prepare("SELECT id,title,subject,updated_at,kind,block FROM (
            SELECT r.ordinal,CAST(b.key AS INTEGER) position,r.id,json_extract(r.summary,'$.title') title,
                json_extract(r.summary,'$.subject') subject,json_extract(r.summary,'$.updatedAt') updated_at,r.entry_kind kind,
                json_object('title',json_extract(b.value,'$.title'),'relatedConcepts',json_extract(b.value,'$.relatedConcepts'),
                    'sourceQuestionNumber',json_extract(b.value,'$.sourceQuestionNumber'),'sourceReferences',json_extract(b.value,'$.sourceReferences')) block
            FROM records r JOIN json_each(r.payload,'$.learningBlocks') b WHERE r.document='entries.json' AND b.type='object'
            UNION ALL
            SELECT ordinal,-1,id,json_extract(summary,'$.title'),json_extract(summary,'$.subject'),json_extract(summary,'$.updatedAt'),entry_kind,NULL
            FROM records WHERE document='entries.json' AND entry_kind='concept'
        ) ORDER BY ordinal,position LIMIT 100 OFFSET ?1").map_err(err)?;
        let rows = stmt.query_map([offset], |row| Ok((
            row.get::<_, String>(0)?, row.get::<_, String>(1)?, row.get::<_, String>(2)?,
            row.get::<_, Option<String>>(3)?, row.get::<_, String>(4)?, row.get::<_, Option<String>>(5)?,
        ))).map_err(err)?;
        rows.map(|row| {
            let (id, title, subject, updated, kind, block) = row.map_err(err)?;
            let block = block.map(|raw| serde_json::from_str::<Value>(&raw)).transpose().map_err(err)?;
            Ok(json!({"id":id,"title":title,"subject":subject,"updatedAt":updated,"entryKind":kind,"block":block}))
        }).collect()
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pages_and_filters_cards_without_returning_bodies() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("entries.json");
        let blocks: Vec<_> = (0..35).map(|index| json!({
            "id":format!("b{index}"), "title":format!("개념 {index}"), "type":"concept",
            "content":"공리주의 원리", "unit":"윤리", "subjectDomain":"life_ethics",
            "subjectMetadata":{"subject":"life_ethics","thinkers":["J.S. 밀"],"knowledgeType":"passage_pattern"},
            "relatedConcepts":["행복"], "sourceReferences":[{"entryId":"sheet","questionNumber":"1"}]
        })).collect();
        let entries = json!([{
            "id":"sheet","title":"윤리 시험지","subject":"생활과 윤리","entryKind":"problem_sheet","question":"1. 본문",
            "updatedAt":"2026-01-01","createdAt":"2026-01-01","learningBlocks":blocks,
            "myAnswer":"","correctAnswer":"","mastered":false,
            "answerKey":[{"id":"answer","questionNumber":"1","answer":"①"}],
            "structuredQuestions":[{"questionNumber":"1","questionText":"본문 1","choices":["① 가"],"figureIds":["unused"]},
                {"questionNumber":"2","questionText":"본문 2","choices":["① 나"]}],
        }]);
        std::fs::write(&path, serde_json::to_vec(&entries).unwrap()).unwrap();
        let store = NotebookStore::new(path, dir.path().join("images"));
        notebook_db::migrate(&store).unwrap();
        let query = serde_json::from_value(json!({"subject":"생활과 윤리","domain":"life_ethics","thinkers":["밀"],
            "lifeEthicsKinds":["passage_clue"],"groups":[[{"value":"공리주의"}]],"target":["sheet","b32"]})).unwrap();
        let page = cards(&store, query).unwrap();
        assert_eq!(page.total, 35);
        assert_eq!(page.offset, 30);
        assert_eq!(page.items.len(), 5);
        assert_eq!(page.items[2]["id"], "b32");
        assert!(page.items[2].get("content").is_none());
        assert_eq!(page.thinkers, ["존 스튜어트 밀"]);
        assert_eq!(candidates(&store, None, "윤리".into(), 0).unwrap().len(), 1);
        assert_eq!(
            graph_rows(&store, 0).unwrap()[0]["block"]["relatedConcepts"][0],
            "행복"
        );
        let page = crate::scoped_notebook::builder_sources(&store, None, None, 0).unwrap();
        let projected = serde_json::to_value(page).unwrap();
        assert_eq!(projected["items"][0]["id"], "sheet");
        assert_eq!(
            projected["items"][0]["structuredQuestions"][1]["questionNumber"],
            "2"
        );
        assert!(projected["items"][0]["structuredQuestions"][0]
            .get("figureIds")
            .is_none());
        assert!(projected["items"][0].get("learningBlocks").is_none());
    }
}
