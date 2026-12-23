<script lang="ts">
	import { ArrowRight, LockKeyhole } from '@lucide/svelte';
	import { type AuthReply, authError, authPost } from '#lib/admin/auth.ts';
	import Brand from '#lib/admin/Brand.svelte';
	import OpenRoomCredit from '#lib/components/OpenRoomCredit.svelte';
	import { Button } from '#lib/components/ui/button/index.js';
	import * as Card from '#lib/components/ui/card/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import { Label } from '#lib/components/ui/label/index.js';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';

	let { data } = $props();
	let email = $state('');
	let password = $state('');
	let error = $state('');
	let busy = $state(false);
	let forgot = $state(false);
	let resetSent = $state(false);

	let challenge = $state<'app' | 'backup' | null>(null);
	let code = $state('');
	let codeInput = $state<HTMLInputElement | null>(null);
	let trust = $state(false);
	const expired = 'This request to connect an app expired. Go back to the app and connect again.';

	$effect(() => {
		if (challenge) codeInput?.focus();
	});

	const connecting = $derived(page.url.searchParams.has('sig') ? page.url.search.slice(1) : undefined);

	async function enter(reply: AuthReply) {
		if (connecting && typeof reply.data.url === 'string') {
			location.assign(reply.data.url);
			return;
		}
		const next = page.url.searchParams.get('next');
		await goto(next?.startsWith('/admin') ? next : '/admin', { invalidateAll: true });
	}

	async function signIn(event: SubmitEvent) {
		event.preventDefault();
		if (busy) return;
		busy = true;
		error = '';
		const reply = await authPost('sign-in/email', { email, password, oauth_query: connecting });
		if (reply.ok && reply.data.twoFactorRedirect) {
			password = '';
			challenge = 'app';
		} else if (reply.ok) await enter(reply);
		else if (reply.data.error === 'invalid_signature') error = expired;
		else if (reply.status >= 500) error = 'Sign in is temporarily unavailable. Try again.';
		else error = authError({ ...reply, code: reply.status ? '' : reply.code }, 'That email and password do not match a member.');
		busy = false;
	}

	async function confirmCode(event: SubmitEvent) {
		event.preventDefault();
		if (busy) return;
		busy = true;
		error = '';
		const reply = await authPost(challenge === 'backup' ? 'two-factor/verify-backup-code' : 'two-factor/verify-totp', { code: code.replaceAll(' ', ''), trustDevice: trust, oauth_query: connecting });
		if (reply.ok) await enter(reply);
		else if (reply.data.error === 'invalid_signature') error = expired;
		else if (['INVALID_TWO_FACTOR_COOKIE', 'TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE'].includes(reply.code)) {
			challenge = null;
			error = 'Sign in again to get a new try.';
		} else error = authError(reply, 'The code could not be checked. Try again.');
		code = '';
		busy = false;
	}

	function switchTo(to: typeof challenge) {
		challenge = to;
		code = error = '';
	}

	async function requestReset(event: SubmitEvent) {
		event.preventDefault();
		if (busy) return;
		busy = true;
		error = '';
		const reply = await authPost('request-password-reset', { email, redirectTo: '/admin/login' });
		if (reply.ok) resetSent = true;
		else error = authError(reply, 'The reset request could not be sent. Try again.');
		busy = false;
	}

</script>

<svelte:head><title>Sign in · OpenRoom</title></svelte:head>

<main class="flex min-h-dvh flex-col items-center justify-center gap-8 px-5 py-10">
	<a href="/" aria-label="OpenRoom"><Brand /></a>
	<Card.Root class="w-full max-w-[400px] gap-5 border py-7 shadow-sm">
		<Card.Header>
			<Card.Title class="text-[26px] font-semibold tracking-tight">{challenge ? 'Enter your code' : forgot ? 'Reset your password' : 'Welcome back.'}</Card.Title><Card.Description class="mt-2 text-sm">{challenge === 'app' ? 'Open your authenticator app and enter the 6-digit code for OpenRoom.' : challenge === 'backup' ? 'Enter one of the backup codes you saved. Each works once.' : forgot ? 'Let’s help you get back into your workspace.' : 'Your documents, your investors, your workspace.'}</Card.Description>
		</Card.Header>
		<Card.Content>
			{#if page.url.searchParams.get('done') === 'password'}
				<p class="mb-4 rounded-md bg-muted p-3 text-sm">Your password is set. Sign in with it.</p>
			{/if}
			{#if connecting && !challenge && !forgot}
				<p class="mb-4 rounded-md bg-muted p-3 text-sm">An app asks to connect to your workspace. Sign in to see which one and decide.</p>
			{/if}
			{#if challenge}
				<form class="space-y-4" onsubmit={confirmCode}>
					<div class="space-y-2">
						<Label for="code">{challenge === 'app' ? '6-digit code' : 'Backup code'}</Label>
						<Input id="code" bind:ref={codeInput} inputmode={challenge === 'app' ? 'numeric' : 'text'} autocomplete={challenge === 'app' ? 'one-time-code' : 'off'} autocapitalize="off" spellcheck={false} required bind:value={code} />
					</div>
					<label class="flex items-center gap-2 text-sm"><input type="checkbox" bind:checked={trust} />Do not ask again on this device for 30 days</label>
					{#if error}<p class="text-sm text-destructive" role="alert">{error}</p>{/if}
					<Button type="submit" class="w-full" disabled={busy}>{busy ? 'Checking…' : 'Continue'}<ArrowRight data-icon="inline-end" /></Button>
				</form>
				<div class="mt-2 flex justify-between">
					<Button variant="link" class="px-0" disabled={busy} onclick={() => switchTo(challenge === 'app' ? 'backup' : 'app')}>{challenge === 'app' ? 'Use a backup code' : 'Use the app'}</Button>
					<Button variant="link" class="px-0" disabled={busy} onclick={() => switchTo(null)}>Start over</Button>
				</div>
				{#if challenge === 'backup'}<p class="mt-2 text-xs text-muted-foreground">No codes left? An owner can reset two-factor sign-in under Settings → Members, or run <code class="rounded bg-muted px-1">openroom-server reset-two-factor your@email</code> on the server.</p>{/if}
			{:else if !forgot}
				<form class="space-y-4" onsubmit={signIn}>
					<div class="space-y-2">
						<Label for="email">Email</Label>
						<Input id="email" type="email" autocomplete="email" required bind:value={email} />
					</div>
					<div class="space-y-2">
						<Label for="password">Password</Label>
						<Input id="password" type="password" autocomplete="current-password" required bind:value={password} />
					</div>
					{#if error}<p class="text-sm text-destructive" role="alert">{error}</p>{/if}
					<Button type="submit" class="w-full" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}<ArrowRight data-icon="inline-end" /></Button>
				</form>
				<Button variant="link" class="mt-2 px-0" disabled={busy} onclick={() => { error = ''; forgot = true; }}>Forgot password</Button>
			{:else if !data.emailReady}
				<p class="text-sm text-muted-foreground">
					Email is not set up on this server, so reset links cannot be emailed. Ask the server owner to run
					<code class="rounded bg-muted px-1">openroom-server reset-password your@email</code>; it prints a link
					that sets a new password.
				</p>
				<Button variant="link" class="mt-2 px-0" onclick={() => (forgot = false)}>Back to sign in</Button>
			{:else if resetSent}
				<p class="text-sm">If this is a member’s email, we sent a reset link. It works once and for 1 hour.</p>
				<Button variant="link" class="mt-2 px-0" onclick={() => {
		forgot = false;
		resetSent = false;
	}}
					>Back to sign in</Button
				>
			{:else}
				<form class="space-y-4" onsubmit={requestReset}>
					<div class="space-y-2">
						<Label for="reset-email">Email</Label>
						<Input id="reset-email" type="email" autocomplete="email" required bind:value={email} />
					</div>
					{#if error}<p class="text-sm text-destructive" role="alert">{error}</p>{/if}
					<Button type="submit" class="w-full" disabled={busy}>Send reset link</Button>
				</form>
				<Button variant="link" class="mt-2 px-0" onclick={() => (forgot = false)}>Back to sign in</Button>
			{/if}
		</Card.Content>
	</Card.Root>
	<p class="flex items-center gap-1.5 text-xs text-muted-foreground"><LockKeyhole class="size-3" />A private workspace, hosted on your server.</p>
	<p class="text-xs text-muted-foreground"><OpenRoomCredit /></p>
</main>
