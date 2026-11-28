<script lang="ts">
	import { Clapperboard } from '@lucide/svelte';
	import { Button } from '#lib/components/ui/button/index.js';
	import { act } from './op.ts';
	import type { Room } from './types.ts';

	let { room, canEdit }: { room: Room; canEdit: boolean } = $props();
	let busy = $state(false);
	const video = $derived(room.tree.find((node) => node.id === room.welcomeVideoFileId));
	async function remove() {
		busy = true;
		await act('set_welcome_video', { roomId: room.id, fileId: null }, 'Welcome video removed');
		busy = false;
	}
</script>

{#if video}
	<section class="mb-5 rounded-xl border bg-card p-4 sm:p-5" aria-label="Welcome video">
		<div class="flex flex-wrap items-start justify-between gap-3">
			<div class="flex min-w-0 items-start gap-3">
				<Clapperboard class="mt-0.5 size-4 shrink-0 text-muted-foreground" />
				<div class="min-w-0">
					<h2 class="text-sm font-semibold">Welcome video <span class="font-normal text-muted-foreground [overflow-wrap:anywhere]">· {video.name}</span></h2>
					<p class="mt-1 hidden text-xs leading-relaxed text-muted-foreground sm:block">Plays above Start here. Investors whose link cannot access this video do not see it.</p>
				</div>
			</div>
			{#if canEdit}<Button variant="outline" class="min-h-11" size="sm" disabled={busy} onclick={remove}>{busy ? 'Removing…' : 'Remove welcome video'}</Button>{/if}
		</div>
	</section>
{/if}
