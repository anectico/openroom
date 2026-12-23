import { metadataResponse } from '@better-auth/oauth-provider';
import { error } from '@sveltejs/kit';
import { auth } from '#lib/server/auth.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ params }) => {
	if (params.path !== '' && params.path !== 'api/auth') error(404);
	const metadata = await auth().api.getOAuthServerConfig();
	return metadataResponse({ ...metadata, dpop_signing_alg_values_supported: undefined });
};
