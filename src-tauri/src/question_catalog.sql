CREATE TABLE IF NOT EXISTS question_catalog_sources (
    record_id INTEGER PRIMARY KEY
);
CREATE TABLE IF NOT EXISTS question_catalog_dirty (
    record_id INTEGER PRIMARY KEY
);
CREATE TABLE IF NOT EXISTS question_catalog_rows (
    id INTEGER PRIMARY KEY,
    record_id INTEGER NOT NULL,
    position INTEGER NOT NULL,
    number TEXT NOT NULL,
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    subject TEXT NOT NULL,
    unit TEXT NOT NULL,
    source TEXT NOT NULL,
    tag TEXT NOT NULL,
    metadata TEXT NOT NULL,
    initials TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS question_catalog_record ON question_catalog_rows(record_id, position);
CREATE INDEX IF NOT EXISTS question_catalog_subject ON question_catalog_rows(subject);
CREATE TABLE IF NOT EXISTS question_catalog_facts (
    question_id INTEGER PRIMARY KEY,
    data TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS question_catalog_aggregates (
    name TEXT PRIMARY KEY,
    data TEXT NOT NULL
);
CREATE TRIGGER IF NOT EXISTS question_catalog_aggregates_add AFTER INSERT ON question_catalog_rows BEGIN
    DELETE FROM question_catalog_aggregates;
END;
CREATE TRIGGER IF NOT EXISTS question_catalog_aggregates_remove AFTER DELETE ON question_catalog_rows BEGIN
    DELETE FROM question_catalog_aggregates;
END;
CREATE VIRTUAL TABLE IF NOT EXISTS question_catalog_fts USING fts5(
    title, body, subject, unit, source, tag, metadata, initials,
    content='question_catalog_rows', content_rowid='id', tokenize='trigram'
);
CREATE TRIGGER IF NOT EXISTS question_catalog_add AFTER INSERT ON question_catalog_rows BEGIN
    INSERT INTO question_catalog_fts(rowid,title,body,subject,unit,source,tag,metadata,initials)
    VALUES(new.id,new.title,new.body,new.subject,new.unit,new.source,new.tag,new.metadata,new.initials);
END;
CREATE TRIGGER IF NOT EXISTS question_catalog_remove AFTER DELETE ON question_catalog_rows BEGIN
    INSERT INTO question_catalog_fts(question_catalog_fts,rowid,title,body,subject,unit,source,tag,metadata,initials)
    VALUES('delete',old.id,old.title,old.body,old.subject,old.unit,old.source,old.tag,old.metadata,old.initials);
END;
CREATE TRIGGER IF NOT EXISTS question_catalog_facts_remove AFTER DELETE ON question_catalog_rows BEGIN
    DELETE FROM question_catalog_facts WHERE question_id=old.id;
END;
CREATE TRIGGER IF NOT EXISTS question_catalog_record_delete BEFORE DELETE ON records
WHEN old.document='entries.json' BEGIN
    INSERT OR IGNORE INTO question_catalog_dirty SELECT old.rowid
        WHERE EXISTS(SELECT 1 FROM question_catalog_sources WHERE record_id=old.rowid);
    DELETE FROM question_catalog_sources WHERE record_id=old.rowid;
END;
CREATE TRIGGER IF NOT EXISTS question_catalog_record_update BEFORE UPDATE OF payload ON records
WHEN old.document='entries.json' AND old.payload <> new.payload BEGIN
    INSERT OR IGNORE INTO question_catalog_dirty SELECT old.rowid
        WHERE EXISTS(SELECT 1 FROM question_catalog_sources WHERE record_id=old.rowid);
    DELETE FROM question_catalog_sources WHERE record_id=old.rowid;
END;
