CREATE VIRTUAL TABLE `document_text` USING fts5(body, content='document_pages', content_rowid='id', tokenize='unicode61 remove_diacritics 2');
--> statement-breakpoint
CREATE TRIGGER document_pages_insert AFTER INSERT ON document_pages
BEGIN
	INSERT INTO document_text (rowid, body) VALUES (new.id, new.body);
END;
--> statement-breakpoint
CREATE TRIGGER document_pages_delete AFTER DELETE ON document_pages
BEGIN
	INSERT INTO document_text (document_text, rowid, body) VALUES ('delete', old.id, old.body);
END;
--> statement-breakpoint
CREATE TRIGGER document_pages_no_update BEFORE UPDATE ON document_pages
BEGIN
	SELECT RAISE(ABORT, 'document_pages is replaced, never updated');
END;
