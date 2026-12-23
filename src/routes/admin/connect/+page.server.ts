import { verifyOAuthQueryParams } from '@better-auth/oauth-provider';
import { findAppRequest, idleDays } from '#lib/server/connected-apps.ts';
import { authSecret } from '#lib/server/secrets.ts';
import type { PageServerLoad } from './$types';

function destination(value: string) {
	const url = new URL(value);
	if (!['http:', 'https:'].includes(url.protocol)) return { kind: 'app' as const, place: url.protocol };
	if (['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
		return { kind: 'local' as const, place: url.host };
	return { kind: 'site' as const, place: url.host };
}

export const load: PageServerLoad = async ({ url }) => {
	const query = url.search.slice(1);
	const app = findAppRequest(url.searchParams.get('client_id') ?? '');
	const redirect = url.searchParams.get('redirect_uri');
	if (!app || !redirect || !(await verifyOAuthQueryParams(query, authSecret()))) return { request: null };
	return { request: { name: app.name, query, idleDays, ...destination(redirect) } };
};
