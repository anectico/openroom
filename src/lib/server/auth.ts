import { apiKey } from '@better-auth/api-key';
import { oauthProvider } from '@better-auth/oauth-provider';
import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { APIError, createAuthMiddleware } from 'better-auth/api';
import { twoFactor } from 'better-auth/plugins/two-factor';
import { writeAudit } from './audit.ts';
import {
	appName,
	appScopes,
	appTokenPrefix,
	appTokenSeconds,
	disconnectApps,
	findAppRequest,
	idleDays,
	keepApprovedApp,
	limitUnusedApps,
	maxRegistrationBytes,
	mcpResource,
} from './connected-apps.ts';
import { database, schema } from './db/index.ts';
import { emailReady, sendEmail } from './email.ts';
import { emailCopy } from './email-copy.ts';
import { publicOrigin } from './origin.ts';
import { authSecret, decrypt, encrypt, sha256 } from './secrets.ts';

export const inviteDays = 7;
export const apiKeyPrefix = 'or_';

function isRemoved(userId: string) {
	const row = database().sqlite.prepare('SELECT removed_at FROM user WHERE id = ?').get(userId) as
		| { removed_at: number | null }
		| undefined;
	return !row || row.removed_at !== null;
}

function rememberActivity(userId: string, at: number) {
	if (!Number.isFinite(at)) return;
	database()
		.sqlite.prepare('UPDATE user SET last_active_at = max(coalesce(last_active_at, 0), ?) WHERE id = ?')
		.run(at, userId);
}

function hasPassword(userId: string) {
	return !!database()
		.sqlite.prepare("SELECT 1 FROM account WHERE user_id = ? AND provider_id = 'credential'")
		.get(userId);
}

export function forgetTrustedDevices(userId: string) {
	database()
		.sqlite.prepare("DELETE FROM verification WHERE identifier LIKE 'trust-device-%' AND value = ?")
		.run(userId);
}

function auditMember(operation: string, userId: string) {
	writeAudit({ userId, operation, targetType: 'member', targetId: userId });
}

function auditConnection(body: Record<string, unknown>, userId: string) {
	const clientId = new URLSearchParams(String(body.oauth_query ?? '')).get('client_id') ?? '';
	const connection = database()
		.sqlite.prepare('SELECT id FROM oauth_consent WHERE client_id = ? AND user_id = ?')
		.get(clientId, userId) as { id: string } | undefined;
	if (!connection) return;
	keepApprovedApp(clientId, userId);
	writeAudit({
		userId,
		operation: 'connect_app',
		targetType: 'app',
		targetId: connection.id,
		detail: { surface: 'admin', app: findAppRequest(clientId)?.name ?? appName(null) },
	});
}

function recentResets(userId: string) {
	return (
		database()
			.sqlite.prepare(
				"SELECT count(*) AS n FROM verification WHERE identifier LIKE 'reset-password:%' AND value = ? AND created_at > ?",
			)
			.get(userId, Date.now() - 15 * 60_000) as { n: number }
	).n;
}

function acceptInvite(userId: string) {
	const sqlite = database().sqlite;
	const now = Date.now();
	const invite = sqlite
		.prepare(
			'SELECT id FROM member_invites WHERE user_id = ? AND accepted_at IS NULL AND expires_at > ? ORDER BY created_at DESC LIMIT 1',
		)
		.get(userId, now) as { id: string } | undefined;
	if (invite) {
		sqlite.prepare('UPDATE member_invites SET accepted_at = ? WHERE id = ?').run(now, invite.id);
		sqlite.prepare('UPDATE user SET email_verified = 1 WHERE id = ?').run(userId);
	}
	return invite?.id ?? null;
}

function createAuth() {
	const origin = publicOrigin();
	return betterAuth({
		appName: 'OpenRoom',
		baseURL: origin,
		basePath: '/api/auth',
		secret: authSecret(),
		trustedOrigins: [origin],
		database: drizzleAdapter(database().db, { provider: 'sqlite', schema }),
		emailAndPassword: {
			enabled: true,
			disableSignUp: true,
			minPasswordLength: 10,
			revokeSessionsOnPasswordReset: true,
			resetPasswordTokenExpiresIn: 60 * 60,
			sendResetPassword: async ({ user, token }) => {
				if (!emailReady() || isRemoved(user.id) || !hasPassword(user.id) || recentResets(user.id) > 1) return;
				try {
					sendEmail(
						user.email,
						emailCopy.passwordReset({ url: `${origin}/admin/invite/${token}` }),
						'email.reset',
					);
				} catch {}
			},
			onPasswordReset: async ({ user }) => {
				forgetTrustedDevices(user.id);
				disconnectApps(user.id);
				auditMember(acceptInvite(user.id) ? 'accept_invite' : 'reset_password', user.id);
			},
		},
		user: {
			additionalFields: {
				role: { type: 'string', required: true, input: false, defaultValue: 'observer' },
				removedAt: { type: 'date', required: false, input: false },
				emailHmac: { type: 'string', required: false, input: false },
			},
		},
		session: {
			expiresIn: 60 * 60 * 24 * 14,
			updateAge: 60 * 60 * 24,
		},
		databaseHooks: {
			user: {
				update: {
					after: async (user, ctx) => {
						if (ctx?.path === '/two-factor/verify-totp') auditMember('enable_two_factor', user.id);
						if (ctx?.path !== '/two-factor/disable') return;
						forgetTrustedDevices(user.id);
						auditMember('disable_two_factor', user.id);
					},
				},
			},
			session: {
				create: {
					before: async (session) => {
						if (isRemoved(session.userId)) return false;
						return { data: session };
					},
				},
				delete: {
					before: async (session) => {
						rememberActivity(session.userId, new Date(session.updatedAt).getTime());
					},
				},
			},
		},
		hooks: {
			before: createAuthMiddleware(async (ctx) => {
				if (ctx.path !== '/oauth2/register') return;
				if (JSON.stringify(ctx.body ?? {}).length > maxRegistrationBytes)
					throw new APIError('BAD_REQUEST', {
						error: 'invalid_client_metadata',
						error_description: 'The registration is too large.',
					});
				limitUnusedApps();
			}),
			after: createAuthMiddleware(async (ctx) => {
				if (ctx.context.returned instanceof APIError) return;
				const userId = (ctx.context.newSession ?? ctx.context.session)?.user.id;
				if (!userId) return;
				if (ctx.path === '/change-password') {
					forgetTrustedDevices(userId);
					disconnectApps(userId);
					auditMember('change_password', userId);
				}
				if (ctx.path === '/oauth2/consent' && ctx.body?.accept === true) auditConnection(ctx.body, userId);
				if (ctx.path === '/two-factor/generate-backup-codes') auditMember('create_backup_codes', userId);
				if (ctx.path === '/two-factor/verify-backup-code') auditMember('use_backup_code', userId);
			}),
		},
		disabledPaths: [
			'/update-user',
			'/delete-user',
			'/change-email',
			'/two-factor/get-totp-uri',
			'/two-factor/send-otp',
			'/two-factor/verify-otp',
			'/api-key/create',
			'/api-key/update',
			'/api-key/delete',
			'/api-key/list',
			'/api-key/get',
			'/api-key/delete-all-expired-api-keys',
			'/oauth2/continue',
			'/oauth2/userinfo',
			'/oauth2/end-session',
			'/oauth2/end-session/confirm',
			'/oauth2/create-client',
			'/oauth2/get-client',
			'/oauth2/get-clients',
			'/oauth2/public-client',
			'/oauth2/public-client-prelogin',
			'/oauth2/update-client',
			'/oauth2/delete-client',
			'/oauth2/client/rotate-secret',
			'/oauth2/client/rotate-keys',
			'/oauth2/get-consent',
			'/oauth2/get-consents',
			'/oauth2/update-consent',
			'/oauth2/delete-consent',
		],
		rateLimit: { enabled: true, storage: 'memory' },
		advanced: {
			ipAddress: { ipAddressHeaders: ['x-openroom-ip'] },
			cookiePrefix: 'openroom',
		},
		telemetry: { enabled: false },
		plugins: [
			apiKey({
				defaultPrefix: apiKeyPrefix,
				maximumNameLength: 80,
				rateLimit: { enabled: false },
				enableMetadata: true,
			}),
			twoFactor({ issuer: `OpenRoom (${new URL(origin).host})` }),
			oauthProvider({
				loginPage: '/admin/login',
				consentPage: '/admin/connect',
				scopes: appScopes,
				grantTypes: ['authorization_code', 'refresh_token'],
				resources: [mcpResource()],
				clientRegistrationDefaultResources: [mcpResource()],
				allowDynamicClientRegistration: true,
				allowUnauthenticatedClientRegistration: true,
				clientRegistrationDefaultApplicationType: 'infer',
				accessTokenExpiresIn: appTokenSeconds,
				refreshTokenExpiresIn: idleDays * 24 * 60 * 60,
				refreshTokenReuseInterval: 30,
				prefix: { opaqueAccessToken: appTokenPrefix },
				disableJwtPlugin: true,
				storeTokens: { hash: async (token) => sha256(token) },
				storeClientSecret: {
					encrypt: async (secret) => encrypt(secret),
					decrypt: async (secret) => decrypt(secret),
				},
			}),
		],
	});
}

type Auth = ReturnType<typeof createAuth>;
const key = Symbol.for('openroom.auth');
const store = globalThis as typeof globalThis & { [key]?: Auth };

export function auth(): Auth {
	store[key] ??= createAuth();
	return store[key];
}

export async function authContext() {
	return auth().$context;
}
