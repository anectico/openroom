import { database } from './db/index.ts';
import { enqueue } from './jobs.ts';
import { objectBytes } from './storage.ts';
import { runWorker } from './worker.ts';

const maxBytes = 100 * 1024 ** 2;
const maxCharacters = 5_000_000;
const batch = 20;
const sqlite = () => database().sqlite;

const waiting = `FROM objects o WHERE o.text_indexed_at IS NULL AND EXISTS (
	SELECT 1 FROM files f JOIN file_versions v ON v.file_id = f.id AND v.version = f.current_version
	WHERE v.object_key = o.key AND f.kind = 'pdf')`;

type Page = { page: number; body: string };

async function pagesOf(key: string, size: number) {
	if (size > maxBytes) return [];
	const bytes = await objectBytes(key);
	try {
		return await runWorker<Page[]>('text-worker.ts', { bytes, maxCharacters }, 120_000);
	} catch {
		return [];
	}
}

function save(key: string, pages: Page[]) {
	sqlite()
		.transaction(() => {
			const marked = sqlite()
				.prepare('UPDATE objects SET text_indexed_at = ? WHERE key = ? AND text_indexed_at IS NULL')
				.run(Date.now(), key);
			if (!marked.changes) return;
			const insert = sqlite().prepare('INSERT INTO document_pages (object_key, page, body) VALUES (?, ?, ?)');
			for (const { page, body } of pages) insert.run(key, page, body);
		})
		.immediate();
}

export async function indexDocuments() {
	const rows = sqlite().prepare(`SELECT o.key, o.size ${waiting} LIMIT ?`).all(batch) as {
		key: string;
		size: number;
	}[];
	let saved = 0;
	for (const { key, size } of rows) {
		try {
			save(key, await pagesOf(key, size));
			saved++;
		} catch (error) {
			console.warn(
				`could not read ${key} for search: ${error instanceof Error ? error.message : 'unknown error'}`,
			);
		}
	}
	if (saved && rows.length === batch) enqueue('documents.index');
}

export function documentsWaiting() {
	return (sqlite().prepare(`SELECT count(*) AS n ${waiting}`).get() as { n: number }).n;
}

export function matchExpression(query: string) {
	const parts: string[] = [];
	for (const [, phrase, rest] of query.normalize('NFKC').matchAll(/"([^"]*)"|([^"]+)/g)) {
		const words = (phrase ?? rest).match(/[\p{L}\p{N}\p{M}]+/gu) ?? [];
		if (phrase !== undefined && words.length) parts.push(`"${words.join(' ')}"`);
		else for (const word of words) parts.push(`"${word}"`);
	}
	if (!parts.length) return null;
	const open = /[\p{L}\p{N}\p{M}]$/u.test(query);
	return parts.join(' ') + (open ? '*' : '');
}

export type DocumentMatch = {
	roomId: string;
	roomName: string;
	fileId: string;
	title: string;
	page: number;
	excerpt: string;
};

export function searchDocuments(query: string, roomId: string | null, limit: number) {
	const expression = matchExpression(query);
	if (!expression) return [];
	return sqlite()
		.prepare(
			`SELECT r.id AS roomId, r.name AS roomName, f.id AS fileId, f.title, p.page,
				snippet(document_text, 0, '', '', '…', 24) AS excerpt
			FROM document_text
			JOIN document_pages p ON p.id = document_text.rowid
			JOIN file_versions v ON v.object_key = p.object_key
			JOIN files f ON f.id = v.file_id AND f.current_version = v.version
			JOIN rooms r ON r.id = f.room_id
			WHERE document_text MATCH ? AND (? IS NULL OR r.id = ?)
			ORDER BY document_text.rank, f.id, p.page LIMIT ?`,
		)
		.all(expression, roomId, roomId, limit) as DocumentMatch[];
}
