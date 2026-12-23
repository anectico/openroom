import assert from 'node:assert/strict';
import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { inflateRawSync } from 'node:zlib';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { type App, Investor, type Json, pdf, startApp, until } from './harness.ts';

let app: App;
let room: Json;
let file: Json;
let original: Buffer;
const settings = { verifyEmail: false, watermark: true };

before(async () => {
	app = await startApp();
	assert.ok(app.started, app.log());
	room = await app.room('Stamped');
	original = await pdf('Plan');
	file = await app.upload(room.id, 'plan.pdf', original);
	await until(() => app.db('SELECT 1 FROM file_versions WHERE pages = 3').length > 0);
});

after(() => app.remove());

async function pagesText(bytes: ArrayBuffer | Buffer) {
	const task = getDocument({ data: new Uint8Array(bytes), verbosity: 0 });
	const doc = await task.promise;
	const pages: string[] = [];
	for (let n = 1; n <= doc.numPages; n++) {
		const content = await (await doc.getPage(n)).getTextContent();
		pages.push(content.items.map((i) => ('str' in i ? i.str : '')).join(' '));
	}
	await task.destroy();
	return pages;
}

async function reader(link: Json, email: string) {
	const investor = new Investor(link.url);
	await investor.enter(email);
	return investor;
}

test('every page an investor views or downloads carries their email', async () => {
	const link = await app.link(room.id, { open: true, settings: { ...settings, downloads: 'per_file' } });
	const path = `/v/${link.id}/files/${file.id}`;
	const ada = await reader(link, 'ada@fund.test');
	const bob = await reader(link, 'bob@fund.test');
	for (const url of [path, `${path}?download=1`]) {
		const pages = await pagesText(await (await ada.fetch(url)).arrayBuffer());
		assert.equal(pages.length, 3);
		for (const [i, text] of pages.entries()) {
			assert.match(text, new RegExp(`Plan ${i + 1}`));
			assert.match(text, /ada@fund\.test/);
		}
	}
	const other = (await pagesText(await (await bob.fetch(path)).arrayBuffer())).join(' ');
	assert.match(other, /bob@fund\.test/);
	assert.doesNotMatch(other, /ada@fund\.test/);
});

test('ranges of a stamped copy stay consistent after the copy is rebuilt', async () => {
	const link = await app.link(room.id, { open: true, settings });
	const path = `/v/${link.id}/files/${file.id}`;
	const investor = await reader(link, 'range@fund.test');
	const whole = Buffer.from(await (await investor.fetch(path)).arrayBuffer());
	assert.notDeepEqual(whole, original);
	rmSync(join(app.dataDir, 'stamped'), { recursive: true });
	const part = await investor.fetch(path, { headers: { range: 'bytes=100-899' } });
	assert.equal(part.status, 206);
	assert.equal(part.headers.get('content-range'), `bytes 100-899/${whole.length}`);
	assert.deepEqual(Buffer.from(await part.arrayBuffer()), whole.subarray(100, 900));
});

test('a ZIP is stamped for the investor who asked and never shared', async () => {
	const link = await app.link(room.id, { open: true, settings: { ...settings, downloads: 'zip' } });
	const zipFor = async (email: string) => {
		const investor = await reader(link, email);
		const started = (await (
			await investor.fetch(`/v/${link.id}/zip`, { method: 'POST', headers: { accept: 'application/json' } })
		).json()) as Json;
		const url = `/v/${link.id}/zip/${started.id}`;
		await until(async () => ((await (await investor.fetch(url)).json()) as Json).status === 'ready');
		const bytes = Buffer.from(await (await investor.fetch(`${url}?download=1`)).arrayBuffer());
		return { investor, url, bytes };
	};
	const ada = await zipFor('ada-zip@fund.test');
	const bob = await zipFor('bob-zip@fund.test');
	for (const [zip, email] of [
		[ada, /ada-zip@fund\.test/],
		[bob, /bob-zip@fund\.test/],
	] as const) {
		const data = 30 + zip.bytes.readUInt16LE(26) + zip.bytes.readUInt16LE(28);
		for (const text of await pagesText(inflateRawSync(zip.bytes.subarray(data)))) assert.match(text, email);
	}
	await app.api('PATCH', `/links/${link.id}`, { settings: { watermark: false } });
	assert.equal((await ada.investor.fetch(`${ada.url}?download=1`)).status, 410);
});

test('without a watermark, or when a PDF cannot be stamped, the original is served', async () => {
	const plain = await app.link(room.id, { open: true, settings: { ...settings, watermark: false } });
	const unmarked = await (await reader(plain, 'c@fund.test')).fetch(`/v/${plain.id}/files/${file.id}`);
	assert.deepEqual(Buffer.from(await unmarked.arrayBuffer()), original);

	const broken = Buffer.from('%PDF-1.7\nnot really a document\n%%EOF');
	const odd = await app.upload(room.id, 'odd.pdf', broken);
	const link = await app.link(room.id, { open: true, settings });
	const response = await (await reader(link, 'd@fund.test')).fetch(`/v/${link.id}/files/${odd.id}`);
	assert.equal(response.status, 200);
	assert.deepEqual(Buffer.from(await response.arrayBuffer()), broken);
});

test('stamped copies need access and are deleted when the investor is erased', async () => {
	const link = await app.link(room.id, { open: true, settings });
	const path = `/v/${link.id}/files/${file.id}`;
	const investor = await reader(link, 'gone@fund.test');
	assert.equal((await investor.fetch(path)).status, 200);
	const [session] = app.db(
		'SELECT s.id, s.viewer_id FROM viewer_sessions s JOIN viewers v ON v.id = s.viewer_id WHERE v.email = ?',
		'gone@fund.test',
	);
	const folder = join(app.dataDir, 'stamped', session.id);
	assert.ok(existsSync(folder));
	await app.api('DELETE', `/viewers/${session.viewer_id}`, { confirm: true });
	assert.notEqual((await investor.fetch(path)).status, 200);
	assert.equal(existsSync(folder), false);
});
