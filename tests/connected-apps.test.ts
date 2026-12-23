import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { after, before, test } from 'node:test';
import { type App, authenticatorCode, type Json, Member, startApp } from './harness.ts';

let app: App;
const callback = 'https://assistant.example/callback';

before(async () => {
	app = await startApp({ env: { ADDRESS_HEADER: 'x-forwarded-for' } });
	assert.ok(app.started, app.log());
});

after(() => app.remove());

const ip = () => ({ 'x-forwarded-for': `10.${[...randomBytes(3)].join('.')}` });

async function join(email: string, role: string, password: string) {
	const invite = await app.api('POST', '/members/invites', { email, role, sendEmail: false });
	const token = new URL(invite.url).pathname.split('/').at(-1);
	const member = new Member(app.origin);
	await member.auth('reset-password', { newPassword: password, token });
	await member.signIn(email, password);
	return { id: invite.memberId as string, member };
}

async function register(body: Json = {}) {
	const response = await fetch(`${app.origin}/api/auth/oauth2/register`, {
		method: 'POST',
		headers: { 'content-type': 'application/json', ...ip() },
		body: JSON.stringify({
			client_name: 'Assistant',
			redirect_uris: [callback],
			token_endpoint_auth_method: 'none',
			...body,
		}),
	});
	return { status: response.status, body: (await response.json()) as Json };
}

function request(clientId: string, more: Record<string, string> = {}) {
	const verifier = randomBytes(32).toString('base64url');
	const query = new URLSearchParams({
		response_type: 'code',
		client_id: clientId,
		redirect_uri: callback,
		scope: 'openroom offline_access',
		state: 'kept',
		resource: `${app.origin}/mcp`,
		code_challenge: createHash('sha256').update(verifier).digest('base64url'),
		code_challenge_method: 'S256',
		...more,
	});
	return { verifier, path: `/api/auth/oauth2/authorize?${query}` };
}

async function goesTo(member: Member, path: string) {
	const response = await member.fetch(path, { headers: ip() });
	assert.equal(response.status, 200);
	return new URL(((await response.json()) as Json).url, app.origin);
}

async function token(fields: Record<string, string>, headers: Record<string, string> = {}) {
	const response = await fetch(`${app.origin}/api/auth/oauth2/token`, {
		method: 'POST',
		headers: { ...ip(), ...headers },
		body: new URLSearchParams(fields),
	});
	return { status: response.status, body: (await response.json()) as Json };
}

function exchange(clientId: string, code: string, verifier: string) {
	return token({
		grant_type: 'authorization_code',
		client_id: clientId,
		redirect_uri: callback,
		code,
		code_verifier: verifier,
	});
}

async function approve(member: Member, consent: URL) {
	assert.equal(consent.pathname, '/admin/connect');
	assert.match(await (await member.fetch(consent.href)).text(), /assistant\.example/);
	const reply = await member.auth('oauth2/consent', { accept: true, oauth_query: consent.search.slice(1) });
	assert.equal(reply.status, 200);
	return new URL(reply.body.url);
}

async function connect(member: Member, clientId: string) {
	const asked = request(clientId);
	const back = await approve(member, await goesTo(member, asked.path));
	assert.equal(back.origin + back.pathname, callback);
	assert.equal(back.searchParams.get('state'), 'kept');
	const issued = await exchange(clientId, back.searchParams.get('code') ?? '', asked.verifier);
	assert.equal(issued.status, 200);
	return issued.body;
}

async function mcp(bearer: string, name = 'get_me', args: Json = {}) {
	const response = await fetch(`${app.origin}/mcp`, {
		method: 'POST',
		headers: {
			...ip(),
			authorization: `Bearer ${bearer}`,
			'content-type': 'application/json',
			accept: 'application/json, text/event-stream',
		},
		body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
	});
	const text = await response.text();
	if (response.status !== 200)
		return { status: response.status, challenge: response.headers.get('www-authenticate') };
	const message = JSON.parse(text.match(/^data: (.*)$/m)?.[1] ?? text) as Json;
	return { status: 200, result: message.result?.structuredContent, error: message.error };
}

test('an app is connected only after full sign-in and consent, and acts with the member’s current role', async () => {
	const email = 'connects@example.test';
	const password = 'another-long-password';
	const { id, member } = await join(email, 'admin', password);
	const { totpURI } = (await member.auth('two-factor/enable', { password })).body;
	await member.auth('two-factor/verify-totp', { code: authenticatorCode(totpURI) });

	const challenge = (await mcp('nothing')).challenge ?? '';
	const resource = (await (
		await fetch(challenge.match(/resource_metadata="([^"]+)"/)?.[1] ?? '')
	).json()) as Json;
	assert.equal(resource.resource, `${app.origin}/mcp`);
	const issuer = new URL(resource.authorization_servers[0]);
	const server = (await (
		await fetch(`${issuer.origin}/.well-known/oauth-authorization-server${issuer.pathname}`)
	).json()) as Json;
	assert.equal(server.issuer, issuer.href);
	assert.equal(server.registration_endpoint, `${app.origin}/api/auth/oauth2/register`);

	const clientId = (await register()).body.client_id as string;
	const asked = request(clientId);
	const browser = new Member(app.origin);
	const login = await goesTo(browser, asked.path);
	assert.equal(login.pathname, '/admin/login');
	const oauth_query = login.search.slice(1);
	const half = await browser.auth('sign-in/email', { email, password, oauth_query });
	assert.equal(half.body.twoFactorRedirect, true);
	assert.equal(half.body.url, undefined);
	assert.equal((await goesTo(browser, asked.path)).pathname, '/admin/login');
	const wrong = await browser.auth('two-factor/verify-totp', { code: '000000', oauth_query });
	assert.equal(wrong.status, 401);
	const full = await browser.auth('two-factor/verify-totp', {
		code: authenticatorCode(totpURI),
		oauth_query,
	});
	const consent = new URL(full.body.url, app.origin);
	assert.equal(consent.pathname, '/admin/connect');

	const stranger = new Member(app.origin);
	const unsigned = await stranger.auth('oauth2/consent', {
		accept: true,
		oauth_query: consent.search.slice(1),
	});
	assert.notEqual(unsigned.status, 200);
	const tampered = new URLSearchParams(consent.search);
	tampered.set('redirect_uri', 'https://thief.example/callback');
	const forged = await browser.auth('oauth2/consent', { accept: true, oauth_query: tampered.toString() });
	assert.equal(forged.status, 400);
	const denied = await browser.auth('oauth2/consent', {
		accept: false,
		oauth_query: consent.search.slice(1),
	});
	assert.equal(new URL(denied.body.url).searchParams.get('error'), 'access_denied');

	const back = await approve(browser, consent);
	const code = back.searchParams.get('code') ?? '';
	assert.equal((await exchange(clientId, code, 'x'.repeat(43))).status, 400);
	const other = (await register()).body.client_id as string;
	assert.equal((await exchange(other, code, asked.verifier)).status, 400);
	const issued = (await exchange(clientId, code, asked.verifier)).body;
	const access = issued.access_token as string;
	assert.equal((await mcp(access)).result.data.email, email);
	assert.equal((await mcp(access, 'create_room', { name: 'By the app' })).result.data.name, 'By the app');

	assert.equal((await app.request('GET', '/me', undefined, access)).status, 401);
	assert.equal(
		(
			await fetch(`${app.origin}/admin`, {
				headers: { authorization: `Bearer ${access}` },
				redirect: 'manual',
			})
		).status,
		303,
	);
	assert.equal((await mcp(access, 'create_api_key', { name: 'keep' })).result.error.code, 'forbidden');
	await app.api('PATCH', `/members/${id}`, { role: 'observer' });
	assert.ok((await mcp(access, 'create_room', { name: 'Too late' })).error);

	const [entry] = app.db(
		"SELECT detail_json FROM audit_log WHERE operation = 'create_room' AND user_id = ?",
		id,
	);
	assert.deepEqual(JSON.parse(entry.detail_json as string).app, 'Assistant');
	assert.equal(
		app.db("SELECT 1 FROM audit_log WHERE operation = 'connect_app' AND user_id = ?", id).length,
		1,
	);

	assert.equal((await exchange(clientId, code, asked.verifier)).status, 400);
	assert.equal((await mcp(access)).status, 401);
});

test('an app loses access when it is disconnected, the password changes or the member is removed', async () => {
	const password = 'another-long-password';
	const { member } = await join('first@example.test', 'admin', password);
	const { id: secondId, member: second } = await join('second@example.test', 'observer', password);
	const secondKey = app.keyFor('second@example.test');
	const clientId = (await register()).body.client_id as string;
	const refresh = (from: Json) =>
		token({ grant_type: 'refresh_token', client_id: clientId, refresh_token: from.refresh_token });

	const mine = await connect(member, clientId);
	const theirs = await connect(second, clientId);
	assert.equal((await mcp(theirs.access_token)).result.data.email, 'second@example.test');
	const { apps } = await app.api('GET', '/connected-apps?all=true');
	const appId = apps.find((a: Json) => a.memberEmail === 'first@example.test').id as string;
	assert.equal((await app.request('GET', '/connected-apps?all=true', undefined, secondKey)).status, 403);
	assert.equal((await app.request('DELETE', `/connected-apps/${appId}`, {}, secondKey)).status, 404);

	const elsewhere = request(clientId, { redirect_uri: 'https://thief.example/callback' });
	const refused = await goesTo(member, elsewhere.path);
	assert.equal(refused.origin, app.origin);
	assert.notEqual(refused.pathname, '/admin/connect');

	const pending = await goesTo(member, request(clientId).path);
	assert.ok(pending.searchParams.get('code'));
	await app.api('DELETE', `/connected-apps/${appId}`, {});
	assert.equal((await mcp(mine.access_token)).status, 401);
	assert.equal((await refresh(mine)).status, 400);
	assert.equal((await mcp(theirs.access_token)).status, 200);
	assert.equal((await goesTo(member, request(clientId).path)).pathname, '/admin/connect');

	const again = await connect(member, clientId);
	await member.auth('sign-out', {});
	const renewed = await refresh(again);
	assert.equal(renewed.status, 200);
	assert.equal((await mcp(renewed.body.access_token)).status, 200);
	await member.signIn('first@example.test', password);
	await member.auth('change-password', { currentPassword: password, newPassword: `${password}-2` });
	assert.equal((await mcp(renewed.body.access_token)).status, 401);
	assert.equal((await refresh(renewed.body)).status, 400);

	await app.api('DELETE', `/members/${secondId}`, { confirm: true });
	assert.equal((await mcp(theirs.access_token)).status, 401);
	assert.equal((await refresh(theirs)).status, 400);
});

test('anyone may register an app, but not flood the server or use another app’s secret', async () => {
	assert.equal((await register({ client_name: 'x'.repeat(20_000) })).status, 400);
	assert.equal((await register({ redirect_uris: ['http://assistant.example/callback'] })).status, 400);
	assert.equal((await register({ redirect_uris: ['javascript:alert(1)'] })).status, 400);
	const secret = (await register({ token_endpoint_auth_method: 'client_secret_post' })).body;
	const [row] = app.db('SELECT client_secret FROM oauth_client WHERE client_id = ?', secret.client_id);
	assert.notEqual(row.client_secret, secret.client_secret);
	const { member } = await join('secret@example.test', 'observer', 'another-long-password');
	const asked = request(secret.client_id);
	const back = await approve(member, await goesTo(member, asked.path));
	const fields = {
		grant_type: 'authorization_code',
		client_id: secret.client_id,
		redirect_uri: callback,
		code: back.searchParams.get('code') ?? '',
		code_verifier: asked.verifier,
	};
	assert.notEqual((await token(fields)).status, 200);
	assert.notEqual((await token({ ...fields, client_secret: 'wrong' })).status, 200);
	const issued = await token({ ...fields, client_secret: secret.client_secret });
	assert.equal((await mcp(issued.body.access_token)).status, 200);
	const crossSite = await fetch(`${app.origin}/api/auth/oauth2/token`, {
		method: 'POST',
		headers: { ...ip(), origin: 'https://thief.example' },
		body: new URLSearchParams({ ...fields, client_secret: secret.client_secret }),
	});
	assert.equal(crossSite.status, 403);
});
