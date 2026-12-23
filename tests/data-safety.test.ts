import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { rmSync } from 'node:fs';
import { after, test } from 'node:test';
import { type App, authenticatorCode, Investor, Member, pdf, startApp } from './harness.ts';

const directories = new Set<string>();
after(() => {
	for (const directory of directories) rmSync(directory, { recursive: true, force: true });
});

async function start(from?: App, env: Record<string, string> = {}) {
	const app = await startApp({
		dataDir: from?.dataDir,
		env: { OPENROOM_SECRET_KEY: from?.env.OPENROOM_SECRET_KEY ?? randomBytes(32).toString('hex'), ...env },
	});
	directories.add(app.dataDir);
	return app;
}

test('data survives a restart, and unsafe starts are refused', async () => {
	const first = await start();
	assert.ok(first.started, first.log());
	const room = await first.room('Kept');
	const bytes = await pdf('Kept');
	const file = await first.upload(room.id, 'kept.pdf', bytes);
	const link = await first.link(room.id, { open: true, settings: { verifyEmail: false } });
	await first.stop();

	const wrongKey = await start(first, { OPENROOM_SECRET_KEY: randomBytes(32).toString('hex') });
	assert.equal(wrongKey.started, false);
	await wrongKey.stop();

	const newKey = randomBytes(32).toString('hex');
	const rotated = await start(first, {
		OPENROOM_SECRET_KEY: newKey,
		OPENROOM_SECRET_KEY_PREVIOUS: first.env.OPENROOM_SECRET_KEY ?? '',
	});
	assert.ok(rotated.started, rotated.log());
	const again = await rotated.api('GET', `/links/${link.id}`);
	assert.equal(new URL(again.url).pathname, new URL(link.url).pathname);
	const investor = new Investor(again.url);
	await investor.enter('alex@fund.test');
	const read = await investor.fetch(`/v/${link.id}/files/${file.id}`);
	assert.equal(read.status, 200);
	rotated.db("INSERT INTO _migrations (tag, hash, applied_at) VALUES ('9999_future', 'x', 1)");
	await rotated.stop();

	const older = await start(rotated);
	assert.equal(older.started, false);
	await older.stop();
});

test('two-factor sign-in and connected apps keep working after the secret key is rotated', async () => {
	const env = { ADDRESS_HEADER: 'x-forwarded-for' };
	const password = 'a-long-test-password';
	const first = await start(undefined, env);
	const owner = new Member(first.origin);
	await owner.signIn('owner@example.test', password);
	const setup = await owner.auth('two-factor/enable', { password });
	const uri = setup.body.totpURI;
	assert.equal((await owner.auth('two-factor/verify-totp', { code: authenticatorCode(uri) })).status, 200);
	const connector = (await (
		await fetch(`${first.origin}/api/auth/oauth2/register`, {
			method: 'POST',
			headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.0.0.1' },
			body: JSON.stringify({
				client_name: 'Assistant',
				redirect_uris: ['https://assistant.example/callback'],
			}),
		})
	).json()) as { client_id: string; client_secret: string };
	await first.stop();

	const rotated = await start(first, {
		...env,
		OPENROOM_SECRET_KEY: randomBytes(32).toString('hex'),
		OPENROOM_SECRET_KEY_PREVIOUS: first.env.OPENROOM_SECRET_KEY ?? '',
	});
	assert.ok(rotated.started, rotated.log());
	await rotated.stop();

	const settled = await start(rotated, env);
	assert.ok(settled.started, settled.log());
	for (const [path, code] of [
		['two-factor/verify-totp', authenticatorCode(uri)],
		['two-factor/verify-backup-code', setup.body.backupCodes[0]],
	]) {
		const member = new Member(settled.origin);
		assert.equal((await member.signIn('owner@example.test', password)).body.twoFactorRedirect, true);
		assert.equal((await member.auth(path, { code })).status, 200);
		assert.equal(await member.signedIn(), true);
	}
	for (const [secret, error] of [
		[connector.client_secret, 'invalid_grant'],
		['wrong', 'invalid_client'],
	]) {
		const reply = await fetch(`${settled.origin}/api/auth/oauth2/token`, {
			method: 'POST',
			headers: {
				authorization: `Basic ${Buffer.from(`${connector.client_id}:${secret}`).toString('base64')}`,
				'x-forwarded-for': '10.0.0.1',
			},
			body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: 'unknown' }),
		});
		assert.equal(((await reply.json()) as { error: string }).error, error);
	}
	await settled.stop();
});

test('deleting one copy of a duplicated room keeps the other’s documents', async () => {
	const app = await start();
	const room = await app.room('Original');
	const bytes = await pdf('Shared');
	await app.upload(room.id, 'shared.pdf', bytes);
	const copy = await app.api('POST', `/rooms/${room.id}/duplicate`, { name: 'Copy' });
	await app.api('DELETE', `/rooms/${room.id}`, { confirm: true });
	assert.deepEqual(app.db('SELECT refcount, released_at FROM objects'), [{ refcount: 1, released_at: null }]);
	const tree = (await app.api('GET', `/rooms/${copy.id}`)).tree;
	const link = await app.link(copy.id, {
		open: true,
		settings: { verifyEmail: false, downloads: 'per_file' },
	});
	const investor = new Investor(link.url);
	await investor.enter('alex@fund.test');
	assert.equal((await investor.fetch(`/v/${link.id}/files/${tree[0].id}?download=1`)).status, 200);
	await app.stop();
});

test('erasing an investor removes their activity and ends their session', async () => {
	const app = await start();
	const room = await app.room();
	const file = await app.upload(room.id, 'a.pdf', await pdf());
	const link = await app.link(room.id, { open: true, settings: { verifyEmail: false } });
	const investor = new Investor(link.url);
	await investor.enter('=cmd@fund.test');
	await investor.fetch(`/v/${link.id}/files/${file.id}`);
	const [{ id }] = app.db('SELECT id FROM viewers');
	const refused = await app.request('DELETE', `/viewers/${id}`, {});
	assert.equal(refused.body.error.code, 'confirmation_required');
	await app.api('DELETE', `/viewers/${id}`, { confirm: true });
	assert.notEqual((await investor.fetch(`/v/${link.id}`)).status, 200);
	assert.equal(app.db('SELECT 1 FROM events WHERE viewer_id = ?', id).length, 0);
	assert.equal(app.db('SELECT 1 FROM viewers WHERE email IS NOT NULL').length, 0);
	await app.stop();
});
