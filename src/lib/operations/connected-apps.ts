import { z } from 'zod';
import { appName, disconnectApps, idleDays } from '../server/connected-apps.ts';
import { database } from '../server/db/index.ts';
import { defineOperation, notFound, OpError, ok } from './define.ts';

const connectedApp = z.object({
	id: z.string(),
	name: z.string().describe('The name the app gave itself; OpenRoom does not check it.'),
	memberId: z.string(),
	memberEmail: z.string(),
	connectedAt: z.number(),
	lastUsedAt: z.number().nullable(),
});

export const listConnectedApps = defineOperation({
	name: 'list_connected_apps',
	summary:
		'List the apps you connected by signing in, such as an AI assistant. Owners can pass all: true to see every member’s apps.',
	role: 'observer',
	http: { method: 'GET', path: '/connected-apps' },
	input: z.object({ all: z.union([z.boolean(), z.stringbool()]).optional() }),
	output: z.object({ apps: z.array(connectedApp) }),
	audit: false,
	run: (input, ctx) => {
		if (input.all && ctx.actor.role !== 'owner')
			throw new OpError(403, 'forbidden', 'Only owners can list every member’s apps.');
		const rows = database()
			.sqlite.prepare(
				`SELECT c.id, a.name, c.user_id AS memberId, u.email AS memberEmail,
					c.created_at AS connectedAt, c.last_used_at AS lastUsedAt
				FROM oauth_consent c JOIN oauth_client a ON a.client_id = c.client_id JOIN user u ON u.id = c.user_id
				WHERE (? = 1 OR c.user_id = ?) ORDER BY c.created_at`,
			)
			.all(input.all ? 1 : 0, ctx.actor.userId) as (Omit<z.input<typeof connectedApp>, 'name'> & {
			name: string | null;
		})[];
		return { apps: rows.map((row) => ({ ...row, name: appName(row.name) })) };
	},
});

export const disconnectApp = defineOperation({
	name: 'disconnect_app',
	summary: `Disconnect an app; it loses access at once and must ask again. Owners can disconnect any member’s app. Apps unused for ${idleDays} days disconnect by themselves.`,
	role: 'observer',
	http: { method: 'DELETE', path: '/connected-apps/{appId}' },
	input: z.object({ appId: z.string() }),
	output: ok,
	audit: { target: (i) => ({ type: 'app', id: i.appId }) },
	run: (input, ctx) => {
		const row = database()
			.sqlite.prepare('SELECT user_id, client_id FROM oauth_consent WHERE id = ?')
			.get(input.appId) as { user_id: string; client_id: string } | undefined;
		if (!row || (row.user_id !== ctx.actor.userId && ctx.actor.role !== 'owner'))
			throw notFound('Connected app');
		disconnectApps(row.user_id, row.client_id);
		return { ok: true as const };
	},
});
