import { redirect } from '@sveltejs/kit';
import { sourceUrl } from '#lib/server/source.ts';

export const GET = () => redirect(302, sourceUrl());
