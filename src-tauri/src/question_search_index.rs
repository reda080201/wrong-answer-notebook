use rusqlite::{params, Connection};
use serde::Deserialize;
use std::{
    collections::HashSet,
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc, Mutex,
    },
};

#[derive(Default)]
pub(crate) struct QuestionSearchIndex {
    sequence: AtomicU64,
    current: Mutex<Option<(String, Connection)>>,
}

#[derive(Deserialize)]
pub(crate) struct IndexedField {
    id: String,
    field: String,
    text: String,
    initials: String,
}

#[derive(Deserialize)]
pub(crate) struct Term {
    field: Option<String>,
    value: String,
}

#[tauri::command]
pub(crate) async fn build_question_search_index(
    index: tauri::State<'_, Arc<QuestionSearchIndex>>,
    generation: String,
    fields: Vec<IndexedField>,
) -> Result<(), String> {
    let index = Arc::clone(index.inner());
    let request = index.sequence.fetch_add(1, Ordering::Relaxed) + 1;
    tokio::task::spawn_blocking(move || index.build(request, generation, fields))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub(crate) async fn query_question_search_index(
    index: tauri::State<'_, Arc<QuestionSearchIndex>>,
    generation: String,
    groups: Vec<Vec<Term>>,
) -> Result<Option<Vec<String>>, String> {
    let index = Arc::clone(index.inner());
    tokio::task::spawn_blocking(move || index.search(&generation, groups))
        .await
        .map_err(|error| error.to_string())?
}

impl QuestionSearchIndex {
    fn build(
        &self,
        request: u64,
        generation: String,
        fields: Vec<IndexedField>,
    ) -> Result<(), String> {
        // An empty filename lets SQLite create and clean up a temporary database.
        let mut conn = Connection::open("").map_err(|e| e.to_string())?;
        conn.execute_batch(
            "PRAGMA cache_size = -2048;
              PRAGMA temp_store = FILE;
              CREATE VIRTUAL TABLE searchable USING fts5(
                id UNINDEXED, field UNINDEXED, text, initials, tokenize='trigram'
            );",
        )
        .map_err(|e| e.to_string())?;
        let tx = conn.transaction().map_err(|e| e.to_string())?;
        {
            let mut stmt = tx
                .prepare("INSERT INTO searchable VALUES(?1,?2,?3,?4)")
                .map_err(|e| e.to_string())?;
            for field in fields {
                stmt.execute(params![field.id, field.field, field.text, field.initials])
                    .map_err(|e| e.to_string())?;
            }
        }
        tx.commit().map_err(|e| e.to_string())?;
        let mut current = self.current.lock().map_err(|e| e.to_string())?;
        if self.sequence.load(Ordering::Relaxed) == request {
            *current = Some((generation, conn));
        }
        Ok(())
    }

    fn search(
        &self,
        generation: &str,
        groups: Vec<Vec<Term>>,
    ) -> Result<Option<Vec<String>>, String> {
        let guard = self.current.lock().map_err(|e| e.to_string())?;
        let Some((_, conn)) = guard.as_ref().filter(|(key, _)| key == generation) else {
            return Ok(None);
        };
        let mut result = HashSet::new();
        for group in groups {
            let mut intersection: Option<HashSet<String>> = None;
            for term in group {
                let (sql, phrase) = if term.value.chars().count() >= 3 && !term.value.contains('\0')
                {
                    (
                        "SELECT id FROM searchable WHERE searchable MATCH ?3
                         AND (?1 IS NULL OR field=?1)
                         AND (instr(text,?2)>0 OR (?1 IS NULL AND instr(initials,?2)>0))",
                        Some(format!("\"{}\"", term.value.replace('"', "\"\""))),
                    )
                } else {
                    (
                        "SELECT id FROM searchable WHERE ?3 IS NULL AND (?1 IS NULL OR field=?1)
                         AND (instr(text,?2)>0 OR (?1 IS NULL AND instr(initials,?2)>0))",
                        None,
                    )
                };
                let mut stmt = conn.prepare_cached(sql).map_err(|e| e.to_string())?;
                let matches = stmt
                    .query_map(params![term.field, term.value, phrase], |row| row.get(0))
                    .map_err(|e| e.to_string())?
                    .collect::<Result<HashSet<String>, _>>()
                    .map_err(|e| e.to_string())?;
                match &mut intersection {
                    Some(ids) => ids.retain(|id| matches.contains(id)),
                    None => intersection = Some(matches),
                }
                if intersection.as_ref().is_some_and(HashSet::is_empty) {
                    break;
                }
            }
            result.extend(intersection.unwrap_or_default());
        }
        Ok(Some(result.into_iter().collect()))
    }
}
