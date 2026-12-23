import { symmetricDecrypt, symmetricEncrypt } from 'better-auth/crypto';
import { writeAudit } from './audit.ts';
import { database } from './db/index.ts';
import {
	authSecret,
	decrypt,
	encrypt,
	encryptedWithCurrentKey,
	previousAuthSecret,
	SecretKeyError,
} from './secrets.ts';

const columns = [
	{ table: 'settings', key: 'key', column: 'value_enc' },
	{ table: 'links', key: 'id', column: 'token_enc' },
	{ table: 'webhooks', key: 'id', column: 'secret_enc' },
	{ table: 'webhooks', key: 'id', column: 'url_enc' },
	{ table: 'oauth_client', key: 'id', column: 'client_secret' },
];

const mismatch =
	'OPENROOM_SECRET_KEY does not match the key the data was saved with. Restore the old key, or set it as OPENROOM_SECRET_KEY_PREVIOUS to rotate.';

type TwoFactorRow = { id: string; secret: string; codes: string };

async function reencryptSignInCode(value: string) {
	const key = authSecret();
	const opened = await symmetricDecrypt({ key, data: value }).catch(() => null);
	if (opened !== null) return value;
	const previous = previousAuthSecret();
	if (!previous) throw new SecretKeyError(mismatch);
	const data = await symmetricDecrypt({ key: previous, data: value }).catch(() => {
		throw new SecretKeyError(mismatch);
	});
	return symmetricEncrypt({ key, data });
}

async function rotatedTwoFactor() {
	const rows = database()
		.sqlite.prepare('SELECT id, secret, backup_codes AS codes FROM two_factor')
		.all() as TwoFactorRow[];
	const changed: TwoFactorRow[] = [];
	for (const row of rows) {
		const secret = await reencryptSignInCode(row.secret);
		const codes = await reencryptSignInCode(row.codes);
		if (secret !== row.secret || codes !== row.codes) changed.push({ id: row.id, secret, codes });
	}
	return changed;
}

export async function reencryptAll() {
	const sqlite = database().sqlite;
	const twoFactor = await rotatedTwoFactor();
	let changed = 0;
	sqlite
		.transaction(() => {
			for (const c of columns) {
				const rows = sqlite
					.prepare(
						`SELECT ${c.key} AS id, ${c.column} AS value FROM ${c.table} WHERE ${c.column} IS NOT NULL`,
					)
					.all() as {
					id: string;
					value: string;
				}[];
				const update = sqlite.prepare(`UPDATE ${c.table} SET ${c.column} = ? WHERE ${c.key} = ?`);
				for (const r of rows) {
					if (encryptedWithCurrentKey(r.value)) continue;
					let plain: string;
					try {
						plain = decrypt(r.value);
					} catch {
						throw new SecretKeyError(mismatch);
					}
					update.run(encrypt(plain), r.id);
					changed++;
				}
			}
			const update = sqlite.prepare('UPDATE two_factor SET secret = ?, backup_codes = ? WHERE id = ?');
			for (const row of twoFactor) {
				update.run(row.secret, row.codes, row.id);
				changed += 2;
			}
		})
		.immediate();
	if (changed)
		writeAudit({
			operation: 'server.key_rotation',
			targetType: 'settings',
			targetId: null,
			detail: { reencrypted: changed },
		});
	return changed;
}
