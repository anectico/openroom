import { appVersion } from './paths.ts';

const repository = 'https://github.com/anectico/openroom';

export function sourceUrl() {
	const own = process.env.SOURCE_URL?.trim();
	if (own && /^https:\/\//i.test(own)) return own;
	return /^v\d/.test(appVersion) ? `${repository}/tree/${appVersion}` : repository;
}
