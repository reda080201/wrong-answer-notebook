CREATE VIRTUAL TABLE IF NOT EXISTS question_catalog_pairs USING fts5(
    tokens, content='', contentless_delete=1, detail=none
);
CREATE TABLE IF NOT EXISTS question_catalog_pair_dirty (question_id INTEGER PRIMARY KEY);
CREATE TABLE IF NOT EXISTS question_catalog_pair_ready (id INTEGER PRIMARY KEY);

CREATE TRIGGER IF NOT EXISTS question_catalog_pair_add AFTER INSERT ON question_catalog_rows BEGIN
    INSERT OR IGNORE INTO question_catalog_pair_dirty VALUES(new.id);
END;
CREATE TRIGGER IF NOT EXISTS question_catalog_pair_remove AFTER DELETE ON question_catalog_rows BEGIN
    INSERT OR IGNORE INTO question_catalog_pair_dirty VALUES(old.id);
END;

INSERT OR IGNORE INTO question_catalog_pair_dirty
    SELECT id FROM question_catalog_rows WHERE NOT EXISTS(SELECT 1 FROM question_catalog_pair_ready);
INSERT OR IGNORE INTO question_catalog_pair_ready VALUES(1);
