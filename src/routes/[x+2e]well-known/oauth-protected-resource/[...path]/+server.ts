import { error, json } from '@sveltejs/kit';
import { appScopes, mcpResource } from '#lib/server/connected-apps.ts';
import { publicOrigin } from '#lib/server/origin.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ params }) => {
	if (params.path !== '' && params.path !== 'mcp') error(404);
	return json({
		resource: mcpResource(),
		resource_name: 'OpenRoom',
		authorization_servers: [`${publicOrigin()}/api/auth`],
		scopes_supported: appScopes,
		bearer_methods_supported: ['header'],
	});
};
