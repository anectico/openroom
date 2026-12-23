import { database } from './db/index.ts';
import { publicOrigin } from './origin.ts';
import { sha256 } from './secrets.ts';

const day = 24 * 60 * 60_000;
const hourSeconds = 60 * 60;

export const appScope = 'openroom';
export const appScopes = [appScope, 'offline_access'];
export const appTokenPrefix = 'ora_';
export const appTokenSeconds = hourSeconds;
export const idleDays = 90;
export const maxRegistrationBytes = 10_000;
const maxUnusedApps = 1000;
const unusedAppDays = 30;
const touchEveryMs = 60_000;

export type ConnectedApp = { id: string; name: string };

export function mcpResource() {
	return `${publicOrigin()}/mcp`;
}

export function appName(name: string | null) {
	return name?.replace(/\s+/g, ' ').trim().slice(0, 80) || 'Unnamed app';
}

export function findAppRequest(clientId: string) {
	const row = database()
		.sqlite.prepare('SELECT name FROM oauth_client WHERE client_id = ? AND coalesce(disabled, 0) = 0')
		.get(clientId) as { name: string | null } | undefined;
	return row && { name: appName(row.name) };
}

export function connectionActive(id: string, userId: string) {
	return !!database()
		.sqlite.prepare('SELECT 1 FROM oauth_consent WHERE id = ? AND user_id = ?')
		.get(id, userId);
}

export function findAppToken(token: string): { userId: string; app: ConnectedApp } | null {
	if (!token.startsWith(appTokenPrefix)) return null;
	const sqlite = database().sqlite;
	const now = Date.now();
	const row = sqlite
		.prepare(
			`SELECT t.user_id AS userId, t.resources, t.scopes, c.id, c.last_used_at AS lastUsedAt, a.name
			FROM oauth_access_token t
			JOIN oauth_client a ON a.client_id = t.client_id AND coalesce(a.disabled, 0) = 0
			JOIN oauth_consent c ON c.client_id = t.client_id AND c.user_id = t.user_id
			WHERE t.token = ? AND t.expires_at > ? AND t.revoked IS NULL AND t.confirmation IS NULL`,
		)
		.get(sha256(token.slice(appTokenPrefix.length)), now) as
		| {
				userId: string;
				resources: string | null;
				scopes: string;
				id: string;
				lastUsedAt: number | null;
				name: string | null;
		  }
		| undefined;
	if (!row || !(JSON.parse(row.scopes) as string[]).includes(appScope)) return null;
	if (row.resources && !(JSON.parse(row.resources) as string[]).includes(mcpResource())) return null;
	if (now - (row.lastUsedAt ?? 0) > touchEveryMs)
		sqlite.prepare('UPDATE oauth_consent SET last_used_at = ? WHERE id = ?').run(now, row.id);
	return { userId: row.userId, app: { id: row.id, name: appName(row.name) } };
}

export function keepApprovedApp(clientId: string, userId: string) {
	database()
		.sqlite.prepare('UPDATE oauth_client SET user_id = ? WHERE client_id = ? AND user_id IS NULL')
		.run(userId, clientId);
}

export function disconnectApps(userId: string, clientId?: string) {
	const sqlite = database().sqlite;
	sqlite
		.transaction(() => {
			for (const table of ['oauth_access_token', 'oauth_refresh_token', 'oauth_consent'])
				sqlite
					.prepare(`DELETE FROM ${table} WHERE user_id = ? AND (? IS NULL OR client_id = ?)`)
					.run(userId, clientId ?? null, clientId ?? null);
		})
		.immediate();
}

export function limitUnusedApps() {
	database()
		.sqlite.prepare(
			`DELETE FROM oauth_client WHERE id IN (
				SELECT id FROM oauth_client WHERE user_id IS NULL ORDER BY created_at DESC LIMIT -1 OFFSET ?)`,
		)
		.run(maxUnusedApps - 1);
}

export function cleanupConnectedApps(now = Date.now()) {
	const sqlite = database().sqlite;
	sqlite
		.transaction(() => {
			sqlite.prepare('DELETE FROM oauth_access_token WHERE expires_at < ?').run(now);
			sqlite.prepare('DELETE FROM oauth_refresh_token WHERE expires_at < ?').run(now);
			sqlite.prepare('DELETE FROM oauth_client_assertion WHERE expires_at < ?').run(now);
			sqlite
				.prepare(
					`DELETE FROM oauth_consent WHERE updated_at < ?
						AND NOT EXISTS (SELECT 1 FROM oauth_access_token t
							WHERE t.client_id = oauth_consent.client_id AND t.user_id = oauth_consent.user_id AND t.revoked IS NULL)
						AND NOT EXISTS (SELECT 1 FROM oauth_refresh_token r
							WHERE r.client_id = oauth_consent.client_id AND r.user_id = oauth_consent.user_id AND r.revoked IS NULL)`,
				)
				.run(now - day);
			sqlite
				.prepare('DELETE FROM oauth_client WHERE user_id IS NULL AND created_at < ?')
				.run(now - unusedAppDays * day);
		})
		.immediate();
}
