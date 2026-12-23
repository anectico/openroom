<script lang="ts">
	import { Copy, Download, ShieldCheck } from '@lucide/svelte';
	import { toast } from 'svelte-sonner';
	import { Badge } from '#lib/components/ui/badge/index.js';
	import { Button } from '#lib/components/ui/button/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import { Label } from '#lib/components/ui/label/index.js';
	import { invalidateAll } from '$app/navigation';
	import { authError, authPost } from './auth.ts';
	import { copyText } from './op.ts';
	import QrCode from './QrCode.svelte';

	let { enabled }: { enabled: boolean } = $props();
	let step = $state<'idle' | 'enable' | 'scan' | 'codes' | 'renew' | 'disable'>('idle');
	let password = $state('');
	let code = $state('');
	let uri = $state('');
	let codes = $state<string[]>([]);
	let error = $state('');
	let busy = $state(false);
	const secret = $derived(uri ? (new URL(uri).searchParams.get('secret') ?? '') : '');

	function go(to: typeof step) {
		step = to;
		password = code = error = '';
		if (to === 'idle') {
			uri = '';
			codes = [];
		}
	}

	async function run(path: string, body: unknown, fallback: string) {
		if (busy) return null;
		busy = true;
		error = '';
		const reply = await authPost(path, body);
		busy = false;
		if (reply.ok) return reply.data;
		error = authError(reply, fallback);
		return null;
	}

	async function confirmPassword(event: SubmitEvent) {
		event.preventDefault();
		if (step === 'enable') {
			const data = await run('two-factor/enable', { password }, 'Two-factor sign-in could not be set up. Try again.');
			if (!data) return;
			uri = String(data.totpURI);
			codes = data.backupCodes as string[];
			go('scan');
		} else if (step === 'renew') {
			const data = await run('two-factor/generate-backup-codes', { password }, 'New codes could not be created. Try again.');
			if (!data) return;
			codes = data.backupCodes as string[];
			go('codes');
		} else {
			if (!(await run('two-factor/disable', { password }, 'Two-factor sign-in could not be turned off. Try again.'))) return;
			go('idle');
			toast.success('Two-factor sign-in is off.');
			await invalidateAll();
		}
	}

	async function confirmCode(event: SubmitEvent) {
		event.preventDefault();
		const data = await run('two-factor/verify-totp', { code: code.replaceAll(' ', '') }, 'The code could not be checked. Try again.');
		if (!data) return;
		go('codes');
		toast.success('Two-factor sign-in is on.');
		await invalidateAll();
	}

	function download() {
		const url = URL.createObjectURL(new Blob([`OpenRoom backup codes for ${location.host}\nEach code works once.\n\n${codes.join('\n')}\n`], { type: 'text/plain' }));
		const a = document.createElement('a');
		a.href = url;
		a.download = 'openroom-backup-codes.txt';
		a.click();
		URL.revokeObjectURL(url);
	}
</script>

<section id="two-factor" aria-labelledby="two-factor-heading" class="space-y-4 rounded-xl border bg-card p-5 sm:p-6">
	<div>
		<div class="flex items-center gap-2">
			<h2 id="two-factor-heading" class="text-base font-semibold">Two-factor sign-in</h2>
			<Badge variant={enabled ? 'secondary' : 'outline'}>{#if enabled}<ShieldCheck aria-hidden="true" />{/if}{enabled ? 'On' : 'Off'}</Badge>
		</div>
		<p class="mt-1 text-sm text-muted-foreground">
			{enabled ? 'Signing in needs your password and a code from your authenticator app. API keys are not affected.' : 'Ask for a code from an authenticator app on your phone as well as your password.'}
		</p>
	</div>

	{#if step === 'idle'}
		<div class="flex flex-wrap gap-2">
			{#if enabled}
				<Button variant="outline" onclick={() => go('renew')}>New backup codes</Button>
				<Button variant="outline" onclick={() => go('disable')}>Turn off</Button>
			{:else}
				<Button onclick={() => go('enable')}>Set up</Button>
			{/if}
		</div>
	{:else if step === 'scan'}
		<form class="space-y-4" onsubmit={confirmCode}>
			<div class="space-y-3 text-sm">
				<p>1. Scan this with your authenticator app.</p>
				<QrCode text={uri} label="QR code for your authenticator app" />
				<div class="space-y-1">
					<p class="text-muted-foreground">Or type this key into the app:</p>
					<div class="flex items-center gap-2"><code class="min-w-0 rounded bg-muted px-2 py-1 text-xs break-all">{secret}</code><Button type="button" variant="ghost" size="icon" aria-label="Copy key" onclick={() => copyText(secret)}><Copy aria-hidden="true" /></Button></div>
				</div>
			</div>
			<div class="space-y-2">
				<Label for="two-factor-code">2. Enter the 6-digit code it shows</Label>
				<Input id="two-factor-code" class="max-w-40" inputmode="numeric" autocomplete="one-time-code" maxlength={7} required bind:value={code} />
			</div>
			{#if error}<p class="text-sm text-destructive" role="alert">{error}</p>{/if}
			<div class="flex gap-2"><Button type="submit" disabled={busy}>Turn on</Button><Button type="button" variant="outline" disabled={busy} onclick={() => go('idle')}>Cancel</Button></div>
		</form>
	{:else if step === 'codes'}
		<div class="space-y-3">
			<p class="text-sm">Save these backup codes somewhere safe. Each one signs you in once if you lose your phone. They are shown only now.</p>
			<ul class="grid grid-cols-2 gap-x-6 gap-y-1 rounded-lg bg-muted p-4 font-mono text-sm">{#each codes as c (c)}<li>{c}</li>{/each}</ul>
			<div class="flex flex-wrap gap-2">
				<Button variant="outline" onclick={() => copyText(codes.join('\n'))}><Copy aria-hidden="true" />Copy</Button>
				<Button variant="outline" onclick={download}><Download aria-hidden="true" />Download</Button>
				<Button onclick={() => go('idle')}>I saved them</Button>
			</div>
		</div>
	{:else}
		<form class="space-y-4" onsubmit={confirmPassword}>
			{#if step === 'renew'}<p class="text-sm">Your old backup codes stop working.</p>{/if}
			{#if step === 'disable'}<p class="text-sm">Your password alone will sign you in.</p>{/if}
			<div class="space-y-2">
				<Label for="two-factor-password">Your password</Label>
				<Input id="two-factor-password" type="password" autocomplete="current-password" required bind:value={password} />
			</div>
			{#if error}<p class="text-sm text-destructive" role="alert">{error}</p>{/if}
			<div class="flex gap-2">
				<Button type="submit" variant={step === 'disable' ? 'destructive' : 'default'} disabled={busy}>{step === 'enable' ? 'Continue' : step === 'renew' ? 'Create new codes' : 'Turn off'}</Button>
				<Button type="button" variant="outline" disabled={busy} onclick={() => go('idle')}>Cancel</Button>
			</div>
		</form>
	{/if}
</section>
