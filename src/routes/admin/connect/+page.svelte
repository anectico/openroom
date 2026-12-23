<script lang="ts">
	import { LockKeyhole, Plug } from '@lucide/svelte';
	import { authError, authPost } from '#lib/admin/auth.ts';
	import Brand from '#lib/admin/Brand.svelte';
	import { Button } from '#lib/components/ui/button/index.js';
	import * as Card from '#lib/components/ui/card/index.js';

	let { data } = $props();
	let busy = $state(false);
	let error = $state('');
	const request = $derived(data.request);
	const abilities: Record<string, string> = {
		owner: 'See and change everything in this workspace, including members and settings',
		admin: 'See and change rooms, documents, links and investors',
		observer: 'See rooms, documents and investor activity, without changing them',
	};

	async function answer(accept: boolean) {
		if (busy || !request) return;
		busy = true;
		error = '';
		const reply = await authPost('oauth2/consent', { accept, oauth_query: request.query });
		if (reply.ok && typeof reply.data.url === 'string') {
			location.assign(reply.data.url);
			return;
		}
		error = reply.data.error === 'invalid_signature' ? 'This request expired. Go back to the app and connect again.' : authError(reply, 'The app could not be connected. Go back to it and try again.');
		busy = false;
	}
</script>

<svelte:head><title>Connect an app · OpenRoom</title></svelte:head>

<main class="flex min-h-dvh flex-col items-center justify-center gap-8 px-5 py-10">
	<a href="/admin" aria-label="OpenRoom"><Brand /></a>
	<Card.Root class="w-full max-w-[440px] gap-5 border py-7 shadow-sm">
		{#if request}
			<Card.Header>
				<Card.Title class="text-[22px] font-semibold tracking-tight break-words">Connect {request.name} to OpenRoom?</Card.Title>
				<Card.Description class="mt-2 text-sm break-words">You are signed in as {data.member?.email} ({data.member?.role}).</Card.Description>
			</Card.Header>
			<Card.Content class="space-y-5">
				<div class="rounded-lg bg-attention p-3 text-sm text-attention-foreground">
					<p class="font-medium break-all">
						{#if request.kind === 'site'}Access goes to {request.place}{:else if request.kind === 'local'}Access goes to a program on this computer{:else}Access goes to the app that opens {request.place} links{/if}
					</p>
					<p class="mt-1">The app chose its own name, and OpenRoom cannot check it. Connect only if you started this yourself and recognise the address.</p>
				</div>
				<div class="text-sm">
					<p class="font-medium">It will be able to:</p>
					<ul class="mt-2 list-disc space-y-1 pl-5 text-muted-foreground">
						<li>{abilities[data.member?.role ?? 'observer']}</li>
						<li>Act as you until you disconnect it, or it goes unused for {request.idleDays} days</li>
					</ul>
				</div>
				{#if error}<p class="text-sm text-destructive" role="alert">{error}</p>{/if}
				<div class="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
					<Button variant="outline" disabled={busy} onclick={() => answer(false)}>Cancel</Button>
					<Button disabled={busy} onclick={() => answer(true)}><Plug aria-hidden="true" />{busy ? 'One moment…' : 'Connect'}</Button>
				</div>
				<p class="text-xs text-muted-foreground">Disconnect it any time under Settings → API keys. Every change it makes is in the audit log.</p>
			</Card.Content>
		{:else}
			<Card.Header>
				<Card.Title class="text-[22px] font-semibold tracking-tight">This request does not work any more</Card.Title>
				<Card.Description class="mt-2 text-sm">Requests to connect an app last 10 minutes. Go back to the app and connect again.</Card.Description>
			</Card.Header>
			<Card.Content><Button href="/admin" variant="outline">Open OpenRoom</Button></Card.Content>
		{/if}
	</Card.Root>
	<p class="flex items-center gap-1.5 text-xs text-muted-foreground"><LockKeyhole class="size-3" />A private workspace, hosted on your server.</p>
</main>
