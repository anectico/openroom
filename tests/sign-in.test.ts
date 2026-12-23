import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { type App, authenticatorCode, Member, startApp } from './harness.ts';

let app: App;

before(async () => {
	app = await startApp({ env: { ADDRESS_HEADER: 'x-forwarded-for' } });
	assert.ok(app.started, app.log());
});

after(() => app.remove());

async function join(email: string, role: string, password: string) {
	const invite = await app.api('POST', '/members/invites', { email, role, sendEmail: false });
	const token = new URL(invite.url).pathname.split('/').at(-1);
	await new Member(app.origin).auth('reset-password', { newPassword: password, token });
	return invite.memberId as string;
}

test('two-factor sign-in needs a code, and only an owner can reset it for others', async () => {
	const email = 'twofa@example.test';
	const password = 'another-long-password';
	const id = await join(email, 'admin', password);
	const adminKey = app.keyFor(email);
	const phone = new Member(app.origin);
	await phone.signIn(email, password);
	assert.equal(await phone.signedIn(), true);
	assert.equal((await phone.auth('two-factor/enable', { password: 'wrong-password-1' })).status, 400);
	const { totpURI, backupCodes } = (await phone.auth('two-factor/enable', { password })).body;

	const early = new Member(app.origin);
	await early.signIn(email, password);
	assert.equal(await early.signedIn(), true);

	assert.equal((await phone.auth('two-factor/verify-totp', { code: '000000' })).status, 401);
	assert.equal(
		(await phone.auth('two-factor/verify-totp', { code: authenticatorCode(totpURI) })).status,
		200,
	);
	assert.equal(await phone.signedIn(), true);

	const thief = new Member(app.origin);
	assert.equal((await thief.signIn(email, password)).body.twoFactorRedirect, true);
	assert.equal(await thief.signedIn(), false);
	assert.equal((await thief.auth('two-factor/disable', { password })).status, 401);
	assert.equal((await thief.auth('two-factor/enable', { password })).status, 401);
	assert.equal((await thief.auth('two-factor/generate-backup-codes', { password })).status, 401);
	assert.equal((await thief.auth('two-factor/verify-totp', { code: '000000' })).status, 401);
	assert.equal(await thief.signedIn(), false);
	assert.equal((await thief.auth('two-factor/verify-backup-code', { code: backupCodes[0] })).status, 200);
	assert.equal(await thief.signedIn(), true);

	const again = new Member(app.origin);
	await again.signIn(email, password);
	assert.equal((await again.auth('two-factor/verify-backup-code', { code: backupCodes[0] })).status, 401);
	assert.equal(await again.signedIn(), false);

	const trusted = new Member(app.origin);
	await trusted.signIn(email, password);
	const code = authenticatorCode(totpURI);
	assert.equal((await trusted.auth('two-factor/verify-totp', { code, trustDevice: true })).status, 200);
	assert.equal((await trusted.signIn(email, password)).body.twoFactorRedirect, undefined);
	await trusted.auth('change-password', { currentPassword: password, newPassword: `${password}-2` });
	assert.equal((await trusted.signIn(email, `${password}-2`)).body.twoFactorRedirect, true);

	const path = `/members/${id}/two-factor`;
	assert.equal((await app.request('DELETE', path, { confirm: true }, adminKey)).status, 403);
	assert.equal((await app.request('DELETE', path, {})).body.error.code, 'confirmation_required');
	await app.api('DELETE', path, { confirm: true });
	assert.equal(await phone.signedIn(), false);
	const back = new Member(app.origin);
	assert.equal((await back.signIn(email, `${password}-2`)).body.twoFactorRedirect, undefined);
	assert.equal(await back.signedIn(), true);
	assert.deepEqual(
		app
			.db(
				"SELECT operation FROM audit_log WHERE target_id = ? AND operation LIKE '%_factor' OR operation = 'use_backup_code' ORDER BY rowid",
				id,
			)
			.map((r) => r.operation),
		['enable_two_factor', 'use_backup_code', 'reset_member_two_factor'],
	);
});

test('wrong two-factor codes lock the account, and the server can reset it', async () => {
	const email = 'locked@example.test';
	const password = 'another-long-password';
	await join(email, 'observer', password);
	const member = new Member(app.origin);
	await member.signIn(email, password);
	const { totpURI } = (await member.auth('two-factor/enable', { password })).body;
	await member.auth('two-factor/verify-totp', { code: authenticatorCode(totpURI) });
	for (let i = 0; i < 3; i++) {
		const thief = new Member(app.origin);
		await thief.signIn(email, password);
		for (let j = 0; j < 4; j++) await thief.auth('two-factor/verify-totp', { code: 'nope' });
	}
	const late = new Member(app.origin);
	await late.signIn(email, password);
	assert.equal((await late.auth('two-factor/verify-totp', { code: authenticatorCode(totpURI) })).status, 429);
	assert.equal(await late.signedIn(), false);
	app.tool('reset-two-factor', email);
	assert.equal(await member.signedIn(), false);
	await late.signIn(email, password);
	assert.equal(await late.signedIn(), true);
});
