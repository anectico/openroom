import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { type App, Investor, type Json, pdf, startApp, until } from './harness.ts';

let app: App;
let room: Json;
let deck: Json;
let secret: Json;
let bytes: Buffer;
const off = { verifyEmail: false };

before(async () => {
	app = await startApp();
	assert.ok(app.started, app.log());
	room = await app.room('Diligence');
	bytes = await pdf('Deck');
	deck = await app.upload(room.id, 'deck.pdf', bytes);
	secret = await app.upload(room.id, 'secret.pdf', await pdf('Secret'));
});
after(() => app?.remove());

const events = (kind: string, linkId: string) =>
	app.db('SELECT file_id FROM events WHERE kind = ? AND link_id = ?', kind, linkId);

async function entered(link: Json, email = 'alex@fund.test') {
	const investor = new Investor(link.url);
	const result = await investor.enter(email);
	assert.equal(result.type, 'redirect');
	assert.equal((await investor.fetch(`/v/${link.id}`)).status, 200);
	return investor;
}

test('an unknown address shows nothing', async () => {
	assert.equal((await fetch(`${app.origin}/r/${'x'.repeat(43)}`)).status, 404);
});

test('a room needs a session', async () => {
	const link = await app.link(room.id, { open: true, settings: off });
	const stranger = new Investor(link.url);
	for (const path of ['', `/view/${deck.id}`, `/files/${deck.id}`, '/questions', '/requests'])
		assert.notEqual((await stranger.fetch(`/v/${link.id}${path}`)).status, 200, path);
});

test('allow and block lists match emails, domains and subdomains only', async () => {
	const link = await app.link(room.id, {
		allow: ['alex@fund.test', 'partners.test'],
		blocks: ['bad@partners.test', 'blocked.partners.test'],
		settings: off,
	});
	const outcome = async (email: string) => (await new Investor(link.url).enter(email)).type;
	assert.equal(await outcome('alex@fund.test'), 'redirect');
	assert.equal(await outcome('ALEX@FUND.TEST'), 'redirect');
	assert.equal(await outcome('any@partners.test'), 'redirect');
	assert.equal(await outcome('any@eu.partners.test'), 'redirect');
	assert.equal(await outcome('sam@fund.test'), 'failure');
	assert.equal(await outcome('any@notpartners.test'), 'failure');
	assert.equal(await outcome('any@partners.test.evil.test'), 'failure');
	assert.equal(await outcome('bad@partners.test'), 'failure');
	assert.equal(await outcome('any@blocked.partners.test'), 'failure');
});

test('a password is checked before anything else', async () => {
	const link = await app.link(room.id, { open: true, password: 'correct horse', settings: off });
	const investor = new Investor(link.url);
	await investor.open();
	assert.equal((await investor.step('password', { password: 'wrong horse' })).type, 'failure');
	await investor.step('email', { email: 'alex@fund.test' });
	assert.notEqual((await investor.fetch(`/v/${link.id}`)).status, 200);
	await investor.step('password', { password: 'correct horse' });
	assert.equal((await investor.step('email', { email: 'alex@fund.test' })).type, 'redirect');
});

test('verification needs the emailed code and sends none to strangers', async () => {
	const link = await app.link(room.id, { allow: ['vera@fund.test'], settings: { verifyEmail: true } });
	const stranger = new Investor(link.url);
	assert.equal((await stranger.enter('nobody@fund.test')).type, 'success');
	const investor = new Investor(link.url);
	await investor.enter('vera@fund.test');
	assert.notEqual((await investor.fetch(`/v/${link.id}`)).status, 200);
	const mail = await until(() => app.mails.find((m) => m.to === 'vera@fund.test'));
	const code = /\b\d{6}\b/.exec(mail.text.split('\n\n').slice(1).join('\n'))?.[0] ?? '';
	assert.match(code, /^\d{6}$/);
	assert.equal((await stranger.step('code', { code })).type, 'failure');
	const wrong = code === '000000' ? '111111' : '000000';
	assert.equal((await investor.step('code', { code: wrong })).type, 'failure');
	assert.equal((await investor.step('code', { code })).type, 'redirect');
	assert.equal((await investor.fetch(`/v/${link.id}`)).status, 200);
	assert.ok(!app.mails.some((m) => m.to === 'nobody@fund.test'));
});

test('open sessions end on revocation, expiry, a block or removal from the allow list', async () => {
	const changes: ((link: Json) => Promise<unknown> | unknown)[] = [
		(link) => app.api('POST', `/links/${link.id}/revoke`, { confirm: true }),
		(link) => app.db('UPDATE links SET expires_at = ? WHERE id = ?', Date.now() - 1, link.id),
		(link) => app.api('PATCH', `/links/${link.id}`, { blocks: ['fund.test'] }),
		(link) => app.api('PATCH', `/links/${link.id}`, { allow: ['other@fund.test'] }),
	];
	for (const change of changes) {
		const link = await app.link(room.id, { allow: ['alex@fund.test'], settings: off });
		const investor = await entered(link);
		assert.equal((await investor.fetch(`/v/${link.id}/files/${deck.id}`)).status, 200);
		await change(link);
		assert.notEqual((await investor.fetch(`/v/${link.id}`)).status, 200);
		assert.notEqual((await investor.fetch(`/v/${link.id}/files/${deck.id}`)).status, 200);
	}
});

test('a session on one link opens no other link', async () => {
	const one = await app.link(room.id, { open: true, settings: off });
	const two = await app.link(room.id, { open: true, settings: off });
	const investor = await entered(one);
	assert.notEqual((await investor.fetch(`/v/${two.id}/files/${deck.id}`)).status, 200);
});

test('the NDA gates the room, and a new version gates open sessions', async () => {
	const own = await app.room('With NDA');
	const file = await app.upload(own.id, 'a.pdf', bytes);
	const publish = (bodyMarkdown: string) => app.api('POST', `/rooms/${own.id}/nda`, { bodyMarkdown });
	await publish('The first version of this agreement.');
	const link = await app.link(own.id, { open: true, settings: { ...off, requireNda: true } });
	const version = () =>
		app.db<{ v: string }>('SELECT current_nda_version_id AS v FROM rooms WHERE id = ?', own.id)[0].v;
	const investor = new Investor(link.url);
	assert.notEqual((await investor.enter('alex@fund.test')).type, 'redirect');
	assert.notEqual((await investor.fetch(`/v/${link.id}/files/${file.id}`)).status, 200);
	assert.equal((await investor.step('nda', { name: 'Alex', version: version() })).type, 'failure');
	assert.equal(
		(await investor.step('nda', { name: 'Alex', accept: 'on', version: version() })).type,
		'redirect',
	);
	assert.equal((await investor.fetch(`/v/${link.id}/files/${file.id}`)).status, 200);
	await publish('The second version of this agreement.');
	assert.notEqual((await investor.fetch(`/v/${link.id}/files/${file.id}`)).status, 200);
});

test('a group hides documents from pages, files, activity and zips', async () => {
	const group = await app.api('POST', `/rooms/${room.id}/groups`, { name: 'Teaser', defaultAccess: 'none' });
	await app.api('PUT', `/groups/${group.id}/access`, { fileId: deck.id, access: 'view' });
	const link = await app.link(room.id, {
		open: true,
		groupId: group.id,
		settings: { ...off, downloads: 'per_file' },
	});
	const investor = await entered(link);
	assert.ok(!(await (await investor.fetch(`/v/${link.id}`)).text()).includes('secret'));
	assert.equal((await investor.fetch(`/v/${link.id}/files/${deck.id}`)).status, 200);
	for (const path of [`view/${secret.id}`, `files/${secret.id}`, `files/${secret.id}?download=1`])
		assert.equal((await investor.fetch(`/v/${link.id}/${path}`)).status, 404, path);
	await investor.fetch(`/v/${link.id}/beacon`, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ fileId: secret.id, version: 1, pages: { 1: 4000 } }),
	});
	assert.equal(app.db('SELECT 1 FROM page_reads WHERE file_id = ?', secret.id).length, 0);
});

test('download settings hold, and every read of a document is recorded', async () => {
	const none = await app.link(room.id, { open: true, settings: { ...off, downloads: 'none' } });
	const investor = await entered(none);
	assert.equal((await investor.fetch(`/v/${none.id}/files/${deck.id}?download=1`)).status, 403);
	assert.notEqual((await investor.fetch(`/v/${none.id}/zip`, { method: 'POST' })).status, 200);
	assert.equal(events('download', none.id).length, 0);
	assert.equal(events('file_open', none.id).length, 0);
	assert.equal((await investor.fetch(`/v/${none.id}/files/${deck.id}`)).status, 200);
	await investor.fetch(`/v/${none.id}/files/${deck.id}`, { headers: { range: 'bytes=0-99' } });
	assert.deepEqual(events('file_open', none.id), [{ file_id: deck.id }]);
	const each = await app.link(room.id, { open: true, settings: { ...off, downloads: 'per_file' } });
	const second = await entered(each);
	assert.equal((await second.fetch(`/v/${each.id}/files/${deck.id}?download=1`)).status, 200);
	assert.equal(events('download', each.id).length, 1);
});

test('a preview leaves no activity and stops with the member’s access', async () => {
	const link = await app.link(room.id, { open: true, settings: off });
	const preview = await app.api('POST', `/links/${link.id}/preview`, {});
	const member = new Investor(preview.url);
	await member.open();
	assert.equal((await member.fetch(`/v/${link.id}/files/${deck.id}`)).status, 200);
	assert.equal(app.db('SELECT 1 FROM events WHERE link_id = ?', link.id).length, 0);
	app.db("UPDATE user SET role = 'observer' WHERE email = 'owner@example.test'");
	assert.notEqual((await member.fetch(`/v/${link.id}/files/${deck.id}`)).status, 200);
	app.db("UPDATE user SET role = 'owner' WHERE email = 'owner@example.test'");
});

test('a link can replace the room’s entry questions', async () => {
	const own = await app.room('Questions');
	const ask = (label: string) => ({ customFields: [{ label, required: true }] });
	await app.api('PATCH', `/rooms/${own.id}/link-defaults`, { settings: { ...off, ...ask('Fund') } });
	const inherited = await app.link(own.id, { open: true });
	const without = await app.link(own.id, { open: true, settings: { customFields: [] } });
	assert.notEqual((await new Investor(inherited.url).enter('a@fund.test')).type, 'redirect');
	assert.equal((await new Investor(without.url).enter('a@fund.test')).type, 'redirect');
	const restored = await app.api('PATCH', `/links/${without.id}`, { resetSettings: ['customFields'] });
	assert.equal(restored.settings.customFields[0].label, 'Fund');
});

test('roles are read on every request and changes are audited', async () => {
	await app.api('POST', '/members/invites', { email: 'obs@example.test', role: 'admin', sendEmail: false });
	const key = app.keyFor('obs@example.test');
	const created = await app.request('POST', '/rooms', { name: 'By admin' }, key);
	assert.equal(created.status, 200);
	const audit = app.db('SELECT operation FROM audit_log WHERE target_id = ?', created.body.id);
	assert.deepEqual(audit, [{ operation: 'create_room' }]);
	app.db("UPDATE user SET role = 'observer' WHERE email = 'obs@example.test'");
	assert.equal((await app.request('POST', '/rooms', { name: 'No' }, key)).status, 403);
	assert.equal((await app.request('GET', `/rooms/${room.id}/links`, undefined, key)).status, 403);
	app.db("UPDATE user SET removed_at = 1 WHERE email = 'obs@example.test'");
	assert.equal((await app.request('GET', '/rooms', undefined, key)).status, 401);
	assert.throws(() => app.db('DELETE FROM audit_log'));
});

test('admin pages and the API refuse strangers', async () => {
	assert.equal((await fetch(`${app.origin}/admin`, { redirect: 'manual' })).status, 303);
	assert.equal(
		(await fetch(`${app.origin}/admin/rooms/${room.id}/files/${deck.id}`)).url.includes('login'),
		true,
	);
	assert.equal((await fetch(`${app.origin}/api/v1/rooms`)).status, 401);
	assert.equal(
		(
			await fetch(`${app.origin}/mcp`, {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: '{}',
			})
		).status,
		401,
	);
});

test('outgoing requests refuse private addresses', async () => {
	for (const url of ['https://127.0.0.1/x', 'https://10.0.0.1/x', 'https://[::1]/x', 'http://example.com/x'])
		assert.notEqual((await app.request('POST', '/webhooks', { url, format: 'generic' })).status, 200, url);
});
