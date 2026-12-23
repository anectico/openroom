import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { PDFDocument, rgb } from '@cantoo/pdf-lib';
import { csvCell } from './csv.ts';
import { database } from './db/index.ts';
import { exportTtlMs } from './exports.ts';
import { newId } from './ids.ts';
import { indexTypeface } from './index-fonts.ts';
import { roomTree } from './rooms.ts';
import { localPath, requireDiskSpace } from './storage.ts';

const kindLabel: Record<string, string> = {
	pdf: 'PDF',
	image: 'Image',
	video: 'Video',
	download: 'Download only',
};

function rows(roomId: string) {
	const tree = roomTree(roomId);
	const byId = new Map(tree.map((n) => [n.id, n]));
	return tree.map((n) => {
		const path: string[] = [];
		for (
			let p = n.parentId ? byId.get(n.parentId) : undefined;
			p;
			p = p.parentId ? byId.get(p.parentId) : undefined
		)
			path.unshift(p.name);
		return {
			number: n.number,
			depth: n.depth,
			type: n.type === 'folder' ? 'Folder' : kindLabel[n.kind ?? 'download'],
			title: n.name,
			folder: path.join(' / '),
			version: n.version,
			size: n.size,
		};
	});
}

export function indexCsv(roomId: string) {
	const lines = [['number', 'type', 'title', 'folder', 'version', 'size_bytes']];
	for (const r of rows(roomId))
		lines.push([r.number, r.type, r.title, r.folder, r.version ?? '', r.size ?? ''].map(String));
	return `${lines.map((l) => l.map(csvCell).join(',')).join('\n')}\n`;
}

export async function indexPdf(roomId: string, roomName: string) {
	const doc = await PDFDocument.create();
	const regular = await indexTypeface(doc, false);
	const bold = await indexTypeface(doc, true);
	const width = 595;
	const height = 842;
	const margin = 50;
	let page = doc.addPage([width, height]);
	let y = height - margin;
	const line = async (text: string, size: number, draw = regular, x = margin, color = rgb(0.1, 0.1, 0.1)) => {
		if (y < margin + size) {
			page = doc.addPage([width, height]);
			y = height - margin;
		}
		await draw(page, text, { x, y, size, color, maxWidth: width - x - margin });
		y -= size + 6;
	};
	await line(`${roomName}: index`, 18, bold);
	await line(
		`Made ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC`,
		9,
		regular,
		margin,
		rgb(0.45, 0.45, 0.45),
	);
	y -= 8;
	for (const r of rows(roomId)) {
		const indent = margin + Math.min(r.depth, 20) * 14;
		await line(
			`${r.number}  ${r.title}${r.type === 'Folder' ? '' : `  (${r.type})`}`,
			11,
			r.type === 'Folder' ? bold : regular,
			indent,
		);
	}
	return Buffer.from(await doc.save());
}

export async function createIndexExport(
	roomId: string,
	roomName: string,
	format: 'csv' | 'pdf',
	userId: string,
) {
	const id = newId('exp');
	const key = `exports/${id}.${format}`;
	const body = format === 'csv' ? Buffer.from(indexCsv(roomId)) : await indexPdf(roomId, roomName);
	requireDiskSpace(body.length);
	mkdirSync(dirname(localPath(key)), { recursive: true });
	writeFileSync(localPath(key), body);
	const now = Date.now();
	const safe = roomName.replace(/[^\w .-]+/g, '-').slice(0, 80) || 'room';
	database()
		.sqlite.prepare(
			`INSERT INTO exports (id, kind, room_id, requested_by_user, status, progress, size, object_key, file_name, created_at, expires_at)
			VALUES (?, 'index', ?, ?, 'ready', 100, ?, ?, ?, ?, ?)`,
		)
		.run(id, roomId, userId, body.length, key, `${safe} index.${format}`, now, now + exportTtlMs);
	return id;
}
