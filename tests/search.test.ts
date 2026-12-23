import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { type App, type Json, pdf, startApp, until } from './harness.ts';

let app: App;

before(async () => {
	app = await startApp();
	assert.ok(app.started, app.log());
});

after(() => app.remove());

const search = async (query: string, roomId?: string) =>
	app.api('GET', `/search?${new URLSearchParams({ query, ...(roomId ? { roomId } : {}) })}`);

const indexed = () => until(async () => (await search('anything')).waiting === 0);
const titles = (found: Json) => found.matches.map((m: Json) => `${m.title} ${m.page}`).sort();

test('search reads only current documents and needs a member', async () => {
	assert.equal((await fetch(`${app.origin}/api/v1/search?query=x`)).status, 401);
	const one = await app.room('One');
	const two = await app.room('Two');
	const file = await app.upload(one.id, 'forecast.pdf', await pdf('Runway forecast', 2));
	await app.upload(two.id, 'other.pdf', await pdf('Runway elsewhere', 1));
	await indexed();
	assert.deepEqual(titles(await search('runway fore', one.id)), ['forecast 1', 'forecast 2']);
	assert.equal((await search('runway')).matches.length, 3);
	assert.equal((await search('"forecast runway"')).matches.length, 0);
	for (const odd of ['"', '*', 'a" OR "b', 'body:runway', 'NEAR(', '-'])
		assert.equal(
			(await app.request('GET', `/search?${new URLSearchParams({ query: odd })}`)).status,
			200,
			odd,
		);

	const copy = await app.api('POST', `/rooms/${one.id}/duplicate`, { name: 'Copy' });
	assert.equal((await search('forecast', copy.id)).matches.length, 2);
	await app.api('DELETE', `/files/${file.id}`, { confirm: true });
	assert.equal((await search('forecast', one.id)).matches.length, 0);
	assert.equal((await search('forecast', copy.id)).matches.length, 2);

	await app.api('DELETE', `/rooms/${copy.id}`, { confirm: true });
	assert.equal((await search('forecast')).matches.length, 0);
});
