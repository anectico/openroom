<script lang="ts">
	import { op } from './op.ts';

	type Match = { fileId: string; title: string; page: number; excerpt: string };
	let { roomId, query }: { roomId: string; query: string } = $props();
	let matches = $state<Match[]>([]);
	let waiting = $state(0);
	let status = $state<'idle' | 'busy' | 'done' | 'failed'>('idle');
	const words = $derived(query.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}\p{M}]+/gu) ?? []);

	function parts(text: string) {
		if (!words.length) return [{ text, match: false }];
		const pattern = new RegExp(`(${words.map((w) => RegExp.escape(w)).join('|')})`, 'giu');
		return text.split(pattern).map((piece, i) => ({ text: piece, match: i % 2 === 1 }));
	}

	$effect(() => {
		const wanted = query.trim();
		const room = roomId;
		if (wanted.length < 2) {
			matches = [];
			status = 'idle';
			return;
		}
		const controller = new AbortController();
		status = 'busy';
		const timer = setTimeout(async () => {
			try {
				const result = await op<{ matches: Match[]; waiting: number }>('search_documents', { query: wanted, roomId: room }, controller.signal);
				if (controller.signal.aborted) return;
				matches = result.matches;
				waiting = result.waiting;
				status = 'done';
			} catch {
				if (!controller.signal.aborted) status = 'failed';
			}
		}, 250);
		return () => {
			clearTimeout(timer);
			controller.abort();
		};
	});
</script>

{#if status !== 'idle'}
	<section class="mt-5 border-t pt-4" aria-labelledby="text-results">
		<h3 id="text-results" class="text-sm font-semibold">Inside documents</h3>
		<p class="mt-1 text-xs text-muted-foreground" role="status">
			{#if status === 'failed'}Search inside documents is not available. Try again.
			{:else if status === 'busy' && !matches.length}Searching…
			{:else if status === 'done' && !matches.length}No page contains these words.
			{:else}{matches.length} matching page{matches.length === 1 ? '' : 's'}{/if}
			{#if status === 'done' && waiting}· {waiting} document{waiting === 1 ? '' : 's'} still being read{/if}
		</p>
		{#if status !== 'failed' && matches.length}
			<ul class="mt-2 divide-y">
				{#each matches as match (`${match.fileId}:${match.page}`)}
					<li>
						<a class="block rounded-md py-3 hover:bg-muted/50 sm:px-2" href="/admin/rooms/{roomId}/files/{match.fileId}#page={match.page}" target="_blank" rel="noopener">
							<span class="text-sm font-medium">{match.title}</span> <span class="text-xs text-muted-foreground">· page {match.page}</span>
							<span class="mt-1 block text-xs leading-relaxed break-words text-muted-foreground">{#each parts(match.excerpt) as part, i (i)}{#if part.match}<mark class="rounded-sm bg-primary/15 text-foreground">{part.text}</mark>{:else}{part.text}{/if}{/each}</span>
						</a>
					</li>
				{/each}
			</ul>
		{/if}
	</section>
{/if}
