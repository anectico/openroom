import {
	existsSync,
	mkdirSync,
	readdirSync,
	renameSync,
	rmdirSync,
	rmSync,
	statSync,
	utimesSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { Worker } from 'node:worker_threads';
import { database } from '../db/index.ts';
import { requireDiskSpace } from '../disk-space.ts';
import { newId } from '../ids.ts';
import { dataDir } from '../paths.ts';
import { sha256 } from '../secrets.ts';
import { objectBytes } from '../storage.ts';
import type { ViewerContext } from './access.ts';

const root = resolve(dataDir, 'stamped');
const workerFile = resolve('src/lib/server/stamp-worker.ts');
const maxSourceBytes = 50 * 1024 ** 2;
const maxCacheBytes = 2 * 1024 ** 3;
const keepMs = 24 * 60 * 60_000;
const timeoutMs = 60_000;

export type StampSource = { object_key: string; size: number; kind: string; pages: number | null };

const running = new Map<string, Promise<string | null>>();
const unusable = new Set<string>();
let queue: Promise<unknown> = Promise.resolve();

export function stampText(ctx: ViewerContext) {
	if (!ctx.settings.watermark) return null;
	const opened = new Date(ctx.session.created_at).toISOString().slice(0, 16).replace('T', ' ');
	return [ctx.preview ? 'Preview' : ctx.email, ctx.session.ip, `${opened} UTC`].filter(Boolean).join(' · ');
}

function runWorker(data: { bytes: Uint8Array; text: string; pages: number | null; path: string }) {
	return new Promise<void>((done, fail) => {
		const worker = new Worker(workerFile, {
			workerData: data,
			env: {},
			resourceLimits: { maxOldGenerationSizeMb: 512 },
		});
		const timer = setTimeout(() => {
			fail(new Error('Stamping took too long.'));
			void worker.terminate();
		}, timeoutMs);
		worker.once('message', () => done());
		worker.once('error', fail);
		worker.once('exit', () => {
			clearTimeout(timer);
			fail(new Error('Stamping stopped early.'));
		});
	});
}

async function build(source: StampSource, text: string, sessionId: string, path: string) {
	const temporary = `${path}.${newId('tmp')}.part`;
	try {
		requireDiskSpace(source.size * 2);
		const bytes = await objectBytes(source.object_key);
		mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
		try {
			await runWorker({ bytes, text, pages: source.pages, path: temporary });
		} catch (error) {
			unusable.add(source.object_key);
			console.warn(
				`could not stamp ${source.object_key}: ${error instanceof Error ? error.message : 'unknown error'}`,
			);
			return null;
		}
		if (!database().sqlite.prepare('SELECT 1 FROM viewer_sessions WHERE id = ?').get(sessionId)) return null;
		renameSync(temporary, path);
		trimCache(path);
		return path;
	} catch (error) {
		console.warn(`could not stamp a document: ${error instanceof Error ? error.message : 'unknown error'}`);
		return null;
	} finally {
		rmSync(temporary, { force: true });
	}
}

export async function stampedCopy(ctx: ViewerContext, source: StampSource) {
	const text = stampText(ctx);
	if (!text || source.kind !== 'pdf' || source.size > maxSourceBytes) return null;
	const path = join(root, ctx.session.id, `${sha256(`${source.object_key}\u0000${text}`)}.pdf`);
	if (existsSync(path)) {
		const now = new Date();
		utimesSync(path, now, now);
		return path;
	}
	if (unusable.has(source.object_key)) return null;
	const current = running.get(path);
	if (current) return current;
	const task = queue.then(() => build(source, text, ctx.session.id, path));
	queue = task;
	running.set(path, task);
	try {
		return await task;
	} finally {
		running.delete(path);
	}
}

function cached() {
	if (!existsSync(root)) return [];
	return readdirSync(root, { recursive: true, withFileTypes: true })
		.filter((entry) => entry.isFile())
		.map((entry) => {
			const path = join(entry.parentPath, entry.name);
			const { size, mtimeMs } = statSync(path);
			return { path, size, at: mtimeMs };
		})
		.sort((a, b) => b.at - a.at);
}

function trimCache(keep: string) {
	let total = 0;
	for (const file of cached()) {
		total += file.size;
		if (total > maxCacheBytes && file.path !== keep) rmSync(file.path, { force: true });
	}
}

export function cleanupStampedCopies(now = Date.now()) {
	for (const file of cached()) if (now - file.at > keepMs) rmSync(file.path, { force: true });
	if (!existsSync(root)) return;
	for (const name of readdirSync(root))
		if (!readdirSync(join(root, name)).length) rmdirSync(join(root, name));
}

export function forgetStampedCopies(sessionIds: Iterable<string>) {
	for (const id of sessionIds) rmSync(join(root, id), { recursive: true, force: true });
}
