<script lang="ts">
	import { ArrowRight, Play, RotateCcw } from '@lucide/svelte';
	import { Button } from '#lib/components/ui/button/index.js';
	import { protectWhileAway } from './protect.ts';
	import { ReadTracker } from './tracker.ts';
	import VideoPlayer from './VideoPlayer.svelte';

	let { linkId, fileId, version, name, watermark, protection, tracked, next = null }: {
		linkId: string; fileId: string; version: number; name: string; watermark: string | null; protection: boolean; tracked: boolean;
		next?: { name: string; href: string; download: boolean } | null;
	} = $props();
	let stage = $state<HTMLDivElement>();
	let started = $state(false);
	let ended = $state(false);
	let away = $state(false);
	function hide(value: boolean) {
		away = value;
		if (value) stage?.querySelector('video')?.pause();
	}
	const src = $derived(`/v/${linkId}/files/${fileId}?version=${version}`);

	$effect(() => {
		const video = stage?.querySelector('video');
		if (!video) return;
		const finish = () => (ended = true);
		const resume = () => {
			started = true;
			ended = false;
		};
		video.addEventListener('ended', finish);
		video.addEventListener('play', resume);
		video.addEventListener('seeking', resume);
		return () => {
			video.removeEventListener('ended', finish);
			video.removeEventListener('play', resume);
			video.removeEventListener('seeking', resume);
		};
	});
	function play() {
		started = true;
		void stage?.querySelector('video')?.play().catch(() => {});
	}
	function replay() {
		const video = stage?.querySelector('video');
		if (!video) return;
		video.currentTime = 0;
		void video.play().catch(() => {});
	}
	$effect(() => {
		if (!tracked || !stage) return;
		const t = new ReadTracker(linkId, fileId, version);
		const video = stage.querySelector('video');
		if (video) t.watch(video);
		return () => t.stop();
	});
</script>

<section class="welcome-video relative mx-auto mb-6 max-w-3xl {protection ? 'protected select-none' : ''}" aria-label="Welcome video: {name}" {@attach protectWhileAway(protection, hide)}>
	<div bind:this={stage} class={away ? 'blur-xl transition' : 'transition'}><VideoPlayer {src} {watermark} obscured={away} /></div>
	{#if away}
		<div class="absolute inset-0 z-20 flex items-center justify-center p-4" role="status">
			<p class="rounded-xl border bg-card px-5 py-4 text-center text-sm font-medium shadow-lg">Video hidden while you are away</p>
		</div>
	{:else if !started}
		<button type="button" class="intro absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 rounded-md p-4 text-center text-white" onclick={play}>
			<span class="text-xs font-medium tracking-wider text-white/75 uppercase">Welcome video</span>
			<span class="max-w-md text-xl font-semibold leading-tight [overflow-wrap:anywhere] sm:text-3xl">{name}</span>
			<span class="play mt-1 grid size-16 place-items-center rounded-full bg-white text-black shadow-lg sm:size-20"><Play class="ml-1 size-7 fill-current sm:size-8" aria-hidden="true" /></span>
			<span class="sr-only">Play</span>
		</button>
	{:else if ended && next}
		<div class="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 rounded-md bg-black/80 p-4 text-center text-white" role="status">
			<p class="text-xs font-medium tracking-wider text-white/70 uppercase">Up next</p>
			<p class="max-w-md text-lg font-semibold leading-tight [overflow-wrap:anywhere] sm:text-xl">{next.name}</p>
			<div class="flex flex-wrap justify-center gap-2">
				<Button href={next.href} class="min-h-11">{next.download ? 'Download' : 'Open document'}<ArrowRight data-icon="inline-end" /></Button>
				<Button variant="ghost" class="min-h-11 text-white hover:bg-white/10 hover:text-white" onclick={replay}><RotateCcw data-icon="inline-start" />Watch again</Button>
			</div>
		</div>
	{/if}
</section>

<style>
	.intro { background: linear-gradient(to top, rgb(0 0 0 / .75), rgb(0 0 0 / .35)); }
	.play { transition: transform .15s; }
	.intro:hover .play { transform: scale(1.05); }
</style>
