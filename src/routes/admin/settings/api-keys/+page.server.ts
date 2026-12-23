import { mcpResource } from '#lib/server/connected-apps.ts';
import { runOp } from '#lib/server/http/admin.ts';
import type { PageServerLoad } from './$types';

type Key = {
	id: string;
	name: string | null;
	start: string | null;
	memberId: string;
	memberEmail: string;
	createdAt: number;
	lastUsedAt: number | null;
};

type App = {
	id: string;
	name: string;
	memberId: string;
	memberEmail: string;
	connectedAt: number;
	lastUsedAt: number | null;
};

export const load: PageServerLoad = async ({ locals }) => {
	const all = locals.member?.role === 'owner';
	return {
		keys: (await runOp<{ keys: Key[] }>(locals, 'list_api_keys', { all })).keys,
		apps: (await runOp<{ apps: App[] }>(locals, 'list_connected_apps', { all })).apps,
		mcpUrl: mcpResource(),
	};
};
