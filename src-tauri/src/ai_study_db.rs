use std::{fs, path::Path};

use rusqlite::{params, Connection, OptionalExtension, Transaction};
use serde_json::{json, Value};

const MAX_STORE_BYTES: usize = 16 * 1024 * 1024;
pub(crate) const FILE: &str = "ai-study.json";

fn error(cause: impl std::fmt::Display) -> String {
    cause.to_string()
}

fn ensure_schema(conn: &Connection) -> Result<(), String> {
    conn.execute_batch("
        CREATE TABLE IF NOT EXISTS ai_conversations (
            id TEXT PRIMARY KEY, position INTEGER NOT NULL, payload TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS ai_messages (
            conversation_id TEXT NOT NULL, id TEXT NOT NULL, position INTEGER NOT NULL, payload TEXT NOT NULL,
            PRIMARY KEY(conversation_id,id)
        );
        CREATE INDEX IF NOT EXISTS ai_message_order ON ai_messages(conversation_id,position);
        CREATE TABLE IF NOT EXISTS ai_drafts (
            id TEXT PRIMARY KEY, position INTEGER NOT NULL, payload TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS ai_study_metadata (id INTEGER PRIMARY KEY CHECK(id=1), migrated INTEGER NOT NULL);
    ").map_err(error)
}

fn decode(bytes: &[u8]) -> Result<Value, String> {
    if bytes.len() > MAX_STORE_BYTES {
        return Err("AI 기록이 허용 용량을 넘습니다.".into());
    }
    let value = serde_json::from_slice(bytes).map_err(error)?;
    crate::ai::validate_ai_study_store(&value)?;
    Ok(value)
}

fn transaction(
    root: &Path,
    operation: impl FnOnce(&Transaction<'_>) -> Result<Value, String>,
) -> Result<Value, String> {
    let mut conn = crate::notebook_db::open(root)?;
    let tx = conn
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(error)?;
    ensure_schema(&tx)?;
    let migrated: bool = tx
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM ai_study_metadata WHERE id=1)",
            [],
            |row| row.get(0),
        )
        .map_err(error)?;
    if !migrated {
        match fs::metadata(root.join(FILE)) {
            Ok(meta) if meta.len() > MAX_STORE_BYTES as u64 => {
                return Err("AI 기록이 허용 용량을 넘습니다.".into())
            }
            Ok(_) => replace(&tx, &fs::read(root.join(FILE)).map_err(error)?)?,
            Err(cause) if cause.kind() == std::io::ErrorKind::NotFound => mark_migrated(&tx)?,
            Err(cause) => return Err(error(cause)),
        }
    }
    let result = operation(&tx)?;
    tx.commit().map_err(error)?;
    Ok(result)
}

fn mark_migrated(conn: &Connection) -> Result<(), String> {
    conn.execute("INSERT OR IGNORE INTO ai_study_metadata VALUES(1,1)", [])
        .map_err(error)?;
    Ok(())
}

pub(crate) fn replace(conn: &Connection, bytes: &[u8]) -> Result<(), String> {
    let value = decode(bytes)?;
    ensure_schema(conn)?;
    conn.execute_batch(
        "DELETE FROM ai_messages; DELETE FROM ai_conversations; DELETE FROM ai_drafts;",
    )
    .map_err(error)?;
    for (index, item) in value["conversations"]
        .as_array()
        .unwrap()
        .iter()
        .enumerate()
    {
        save_conversation(conn, item, -(index as i64))?;
    }
    if let Some(drafts) = value["drafts"].as_array() {
        for (index, item) in drafts.iter().enumerate() {
            save_draft(conn, item, -(index as i64))?;
        }
    }
    mark_migrated(conn)
}

fn id(value: &Value) -> Result<&str, String> {
    value["id"]
        .as_str()
        .filter(|id| !id.trim().is_empty())
        .ok_or_else(|| "AI 기록 ID가 잘못되었습니다.".into())
}

fn save_conversation(conn: &Connection, value: &Value, position: i64) -> Result<(), String> {
    let key = id(value)?;
    let mut header = value.clone();
    let Some(Value::Array(messages)) = header.as_object_mut().and_then(|o| o.remove("messages"))
    else {
        return Err("AI 메시지 목록이 필요합니다.".into());
    };
    conn.execute(
        "INSERT INTO ai_conversations VALUES(?1,?2,?3)
        ON CONFLICT(id) DO UPDATE SET position=excluded.position,payload=excluded.payload",
        params![key, position, header.to_string()],
    )
    .map_err(error)?;
    let mut seen = std::collections::HashSet::new();
    let mut stmt = conn.prepare("INSERT INTO ai_messages VALUES(?1,?2,?3,?4)
        ON CONFLICT(conversation_id,id) DO UPDATE SET position=excluded.position,payload=excluded.payload
        WHERE ai_messages.position<>excluded.position OR ai_messages.payload<>excluded.payload").map_err(error)?;
    for (position, message) in messages.iter().enumerate() {
        let message_id = id(message)?;
        if !seen.insert(message_id) {
            return Err("AI 메시지 ID가 중복되었습니다.".into());
        }
        if !message["text"].is_string()
            || !message["contextId"].is_string()
            || !matches!(message["role"].as_str(), Some("user" | "assistant"))
        {
            return Err("AI 메시지 형식이 잘못되었습니다.".into());
        }
        stmt.execute(params![key, message_id, position, message.to_string()])
            .map_err(error)?;
    }
    let old_ids = {
        let mut stmt = conn
            .prepare("SELECT id FROM ai_messages WHERE conversation_id=?1")
            .map_err(error)?;
        let rows = stmt
            .query_map([key], |row| row.get::<_, String>(0))
            .map_err(error)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(error)?
    };
    for old in old_ids {
        if !seen.contains(old.as_str()) {
            conn.execute(
                "DELETE FROM ai_messages WHERE conversation_id=?1 AND id=?2",
                params![key, old],
            )
            .map_err(error)?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{notebook_catalog::Document, notebook_store::NotebookStore};

    #[test]
    fn migration_pages_updates_and_atomic_backup_restore_preserve_ai_rows() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let store = NotebookStore::new(root.join("entries.json"), root.join("images"));
        crate::notebook_db::migrate(&store).unwrap();
        let messages: Vec<_> = (0..70).map(|index| json!({
            "id":format!("m{index}"),"text":format!("본문 {index}"),"contextId":"ctx","role":"user","status":"complete"
        })).collect();
        let first = json!({"id":"first","title":"옛 대화","updatedAt":"2026-01-01","contextId":"ctx","materials":[],"messages":messages});
        let draft = json!({"id":"conversation:first","materials":[]});
        let original =
            json!({"version":1,"conversations":[first.clone()],"drafts":[draft.clone()]});
        let bytes = serde_json::to_vec(&original).unwrap();
        fs::write(root.join(FILE), &bytes).unwrap();
        let list = read(root, "list", None, None, 0).unwrap();
        assert_eq!(list[0], json!({"id":"first","title":"옛 대화"}));
        let latest = read(root, "conversation", Some("first"), Some(32), 0).unwrap();
        assert_eq!(latest["total"], 70);
        assert_eq!(latest["record"]["messages"][0]["id"], "m38");
        let older = read(root, "conversation", Some("first"), Some(32), 32).unwrap();
        assert_eq!(older["record"]["messages"][0]["id"], "m6");
        assert_eq!(
            read(root, "draft", Some("conversation:first"), None, 0).unwrap(),
            draft
        );
        let mut edited = first.clone();
        edited["messages"][69]["text"] = json!("수정");
        mutate(
            root,
            Mutation::SaveConversation {
                record: edited,
                create: false,
                expected_updated_at: Some("2026-01-01".into()),
            },
        )
        .unwrap();
        assert!(mutate(
            root,
            Mutation::SaveConversation {
                record: first.clone(),
                create: false,
                expected_updated_at: Some("stale".into()),
            }
        )
        .is_err());
        let docs = [
            (Document::Entries, &b"[]"[..]),
            (Document::Sessions, &b"[]"[..]),
            (Document::Generated, &b"[]"[..]),
        ];
        crate::notebook_db::restore_with_ai(root, docs, None).unwrap();
        assert_eq!(
            export(root).unwrap()["conversations"][0]["messages"][69]["text"],
            "수정"
        );
        assert!(crate::notebook_db::restore_with_ai(root, docs, Some(b"{broken")).is_err());
        assert_eq!(
            export(root).unwrap()["conversations"][0]["messages"][69]["text"],
            "수정"
        );
        mutate(root, Mutation::DeleteConversation { id: "first".into() }).unwrap();
        assert_eq!(
            export(root).unwrap(),
            json!({"version":1,"conversations":[],"drafts":[]})
        );
        crate::notebook_db::restore_with_ai(root, docs, Some(&bytes)).unwrap();
        assert_eq!(export(root).unwrap(), original);
        assert_eq!(fs::read(root.join(FILE)).unwrap(), bytes);
    }
}

fn save_draft(conn: &Connection, value: &Value, position: i64) -> Result<(), String> {
    conn.execute(
        "INSERT INTO ai_drafts VALUES(?1,?2,?3)
        ON CONFLICT(id) DO UPDATE SET position=excluded.position,payload=excluded.payload",
        params![id(value)?, position, value.to_string()],
    )
    .map_err(error)?;
    Ok(())
}

fn values(
    conn: &Connection,
    query: &str,
    args: impl rusqlite::Params,
) -> Result<Vec<Value>, String> {
    let mut stmt = conn.prepare(query).map_err(error)?;
    let rows = stmt
        .query_map(args, |row| row.get::<_, String>(0))
        .map_err(error)?;
    rows.map(|row| serde_json::from_str(&row.map_err(error)?).map_err(error))
        .collect()
}

fn conversation(
    conn: &Connection,
    id: &str,
    limit: Option<usize>,
    offset: usize,
) -> Result<Value, String> {
    let Some(mut header) = values(
        conn,
        "SELECT payload FROM ai_conversations WHERE id=?1",
        [id],
    )?
    .pop() else {
        return Ok(Value::Null);
    };
    let messages = values(conn,
        "SELECT payload FROM (SELECT position,payload FROM ai_messages WHERE conversation_id=?1 ORDER BY position DESC LIMIT ?2 OFFSET ?3) ORDER BY position",
        params![id, limit.map_or(-1, |size| size.clamp(1, 128) as i64), offset])?;
    header["messages"] = Value::Array(messages);
    Ok(header)
}

pub(crate) fn export(root: &Path) -> Result<Value, String> {
    transaction(root, |conn| {
        let mut stmt = conn
            .prepare("SELECT id FROM ai_conversations ORDER BY position DESC")
            .map_err(error)?;
        let ids = stmt
            .query_map([], |row| row.get::<_, String>(0))
            .map_err(error)?;
        let conversations = ids
            .map(|id| conversation(conn, &id.map_err(error)?, None, 0))
            .collect::<Result<Vec<_>, _>>()?;
        let drafts = values(
            conn,
            "SELECT payload FROM ai_drafts ORDER BY position DESC",
            [],
        )?;
        Ok(json!({"version":1,"conversations":conversations,"drafts":drafts}))
    })
}

pub(crate) fn read(
    root: &Path,
    kind: &str,
    key: Option<&str>,
    limit: Option<usize>,
    offset: usize,
) -> Result<Value, String> {
    transaction(root, |conn| {
        match kind {
        "list" => Ok(json!(values(conn, "SELECT json_object('id',id,'title',json_extract(payload,'$.title')) FROM ai_conversations ORDER BY position DESC", [])?)),
        "conversation" => {
            let id = key.ok_or("대화 ID가 필요합니다.")?;
            let record = conversation(conn, id, limit, offset)?;
            let total: usize = conn.query_row("SELECT count(*) FROM ai_messages WHERE conversation_id=?1", [id], |row| row.get(0)).map_err(error)?;
            Ok(json!({"record":record,"total":total}))
        }
        "draft" => Ok(values(conn, "SELECT payload FROM ai_drafts WHERE id=?1", [key.ok_or("초안 ID가 필요합니다.")?])?.pop().unwrap_or(Value::Null)),
        _ => Err("지원하지 않는 AI 기록 조회입니다.".into()),
    }
    })
}

#[derive(serde::Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub(crate) enum Mutation {
    SaveConversation {
        record: Value,
        create: bool,
        #[serde(rename = "expectedUpdatedAt")]
        expected_updated_at: Option<String>,
    },
    DeleteConversation {
        id: String,
    },
    SaveDraft {
        record: Value,
    },
    DeleteDraft {
        id: String,
    },
    Replace {
        store: Value,
    },
}

pub(crate) fn mutate(root: &Path, mutation: Mutation) -> Result<(), String> {
    transaction(root, |conn| {
        match mutation {
            Mutation::SaveConversation { record, create, expected_updated_at } => {
                crate::ai::validate_ai_study_store(&json!({"version":1,"conversations":[&record]}))?;
                let key = id(&record)?;
                let exists: bool = conn.query_row("SELECT EXISTS(SELECT 1 FROM ai_conversations WHERE id=?1)", [key], |row| row.get(0)).map_err(error)?;
                if !exists && !create {
                    return Err("대화 기록이 변경되었습니다. 기록을 다시 불러오세요.".into());
                }
                let changed = if let Some(expected) = expected_updated_at {
                    let updated = conn.query_row("SELECT json_extract(payload,'$.updatedAt') FROM ai_conversations WHERE id=?1",
                        [key], |row| row.get::<_, Option<String>>(0)).optional().map_err(error)?.flatten();
                    updated.as_deref() != Some(expected.as_str())
                } else { false };
                if exists && (create || changed) {
                    if conversation(conn, key, None, 0)? == record { return Ok(Value::Null); }
                    return Err("다른 실행 창에서 대화가 변경되었습니다. 기록을 다시 불러오세요.".into());
                }
                let position = conn.query_row("SELECT coalesce(max(position),0)+1 FROM ai_conversations", [], |row| row.get(0)).map_err(error)?;
                save_conversation(conn, &record, position)?;
            }
            Mutation::DeleteConversation { id } => {
                conn.execute("DELETE FROM ai_messages WHERE conversation_id=?1", [&id]).map_err(error)?;
                conn.execute("DELETE FROM ai_conversations WHERE id=?1", [&id]).map_err(error)?;
                conn.execute("DELETE FROM ai_drafts WHERE id=?1", [format!("conversation:{id}")]).map_err(error)?;
            }
            Mutation::SaveDraft { record } => {
                crate::ai::validate_ai_study_store(&json!({"version":1,"conversations":[],"drafts":[&record]}))?;
                if let Some(parent) = id(&record)?.strip_prefix("conversation:") {
                    if conn.query_row("SELECT 1 FROM ai_conversations WHERE id=?1", [parent], |_| Ok(())).optional().map_err(error)?.is_none() {
                        return Err("삭제된 대화의 구성 초안은 저장할 수 없습니다.".into());
                    }
                }
                let position = conn.query_row("SELECT coalesce(max(position),0)+1 FROM ai_drafts", [], |row| row.get(0)).map_err(error)?;
                save_draft(conn, &record, position)?;
            }
            Mutation::DeleteDraft { id } => { conn.execute("DELETE FROM ai_drafts WHERE id=?1", [id]).map_err(error)?; }
            Mutation::Replace { store } => replace(conn, &serde_json::to_vec(&store).map_err(error)?)?,
        }
        let bytes: usize = conn.query_row("SELECT coalesce((SELECT sum(length(CAST(payload AS BLOB))) FROM ai_conversations),0)
            + coalesce((SELECT sum(length(CAST(payload AS BLOB))+1) FROM ai_messages),0)
            + coalesce((SELECT sum(length(CAST(payload AS BLOB))) FROM ai_drafts),0)", [], |row| row.get(0)).map_err(error)?;
        if bytes > MAX_STORE_BYTES { return Err("AI 기록이 16MiB를 넘습니다. 오래된 대화를 삭제하세요.".into()); }
        Ok(Value::Null)
    }).map(|_| ())
}
