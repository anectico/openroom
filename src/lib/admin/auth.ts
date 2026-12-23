export type AuthReply = { ok: boolean; status: number; code: string; data: Record<string, unknown> };

export async function authPost(path: string, body: unknown): Promise<AuthReply> {
	try {
		const response = await fetch(`/api/auth/${path}`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify(body),
		});
		const data = (await response.json().catch(() => null)) ?? {};
		return { ok: response.ok, status: response.status, code: String(data.code ?? ''), data };
	} catch {
		return { ok: false, status: 0, code: 'OFFLINE', data: {} };
	}
}

export function authError(reply: AuthReply, fallback: string) {
	if (reply.code === 'OFFLINE') return 'Connection interrupted. Check your connection and try again.';
	if (reply.code === 'INVALID_PASSWORD') return 'The password is wrong.';
	if (reply.code === 'INVALID_CODE')
		return 'That code is not right. Check that your phone’s clock is correct and try the next code.';
	if (reply.code === 'INVALID_BACKUP_CODE') return 'That backup code is wrong or was already used.';
	if (reply.code === 'ACCOUNT_TEMPORARILY_LOCKED') return 'Too many wrong codes. Try again in 15 minutes.';
	if (reply.status === 429) return 'Too many attempts. Wait a minute and try again.';
	return fallback;
}
