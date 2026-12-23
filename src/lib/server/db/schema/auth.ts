import { sql } from 'drizzle-orm';
import { index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

export const user = sqliteTable('user', {
	id: text('id').primaryKey(),
	name: text('name').notNull(),
	email: text('email').notNull().unique(),
	emailVerified: integer('email_verified', { mode: 'boolean' }).default(false).notNull(),
	image: text('image'),
	createdAt: integer('created_at', { mode: 'timestamp_ms' })
		.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
		.notNull(),
	updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
		.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
		.$onUpdate(() => new Date())
		.notNull(),
	role: text('role').default('observer').notNull(),
	removedAt: integer('removed_at', { mode: 'timestamp_ms' }),
	emailHmac: text('email_hmac'),
	lastActiveAt: integer('last_active_at'),
	twoFactorEnabled: integer('two_factor_enabled', { mode: 'boolean' }).default(false).notNull(),
});

export const session = sqliteTable(
	'session',
	{
		id: text('id').primaryKey(),
		expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
		token: text('token').notNull().unique(),
		createdAt: integer('created_at', { mode: 'timestamp_ms' })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
		updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
			.$onUpdate(() => new Date())
			.notNull(),
		ipAddress: text('ip_address'),
		userAgent: text('user_agent'),
		userId: text('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
	},
	(table) => [index('session_userId_idx').on(table.userId)],
);

export const account = sqliteTable(
	'account',
	{
		id: text('id').primaryKey(),
		accountId: text('account_id').notNull(),
		providerId: text('provider_id').notNull(),
		userId: text('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		accessToken: text('access_token'),
		refreshToken: text('refresh_token'),
		idToken: text('id_token'),
		accessTokenExpiresAt: integer('access_token_expires_at', {
			mode: 'timestamp_ms',
		}),
		refreshTokenExpiresAt: integer('refresh_token_expires_at', {
			mode: 'timestamp_ms',
		}),
		scope: text('scope'),
		password: text('password'),
		createdAt: integer('created_at', { mode: 'timestamp_ms' })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
		updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(table) => [index('account_userId_idx').on(table.userId)],
);

export const verification = sqliteTable(
	'verification',
	{
		id: text('id').primaryKey(),
		identifier: text('identifier').notNull(),
		value: text('value').notNull(),
		expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
		createdAt: integer('created_at', { mode: 'timestamp_ms' })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
		updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(table) => [index('verification_identifier_idx').on(table.identifier)],
);

export const twoFactor = sqliteTable(
	'two_factor',
	{
		id: text('id').primaryKey(),
		userId: text('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		secret: text('secret').notNull(),
		backupCodes: text('backup_codes').notNull(),
		verified: integer('verified', { mode: 'boolean' }).default(false).notNull(),
		failedVerificationCount: integer('failed_verification_count').default(0).notNull(),
		lockedUntil: integer('locked_until', { mode: 'timestamp_ms' }),
	},
	(table) => [uniqueIndex('two_factor_userId_idx').on(table.userId)],
);

export const apikey = sqliteTable(
	'apikey',
	{
		id: text('id').primaryKey(),
		configId: text('config_id').default('default').notNull(),
		name: text('name'),
		start: text('start'),
		referenceId: text('reference_id').notNull(),
		prefix: text('prefix'),
		key: text('key').notNull(),
		refillInterval: integer('refill_interval'),
		refillAmount: integer('refill_amount'),
		lastRefillAt: integer('last_refill_at', { mode: 'timestamp_ms' }),
		enabled: integer('enabled', { mode: 'boolean' }).default(true),
		rateLimitEnabled: integer('rate_limit_enabled', {
			mode: 'boolean',
		}).default(true),
		rateLimitTimeWindow: integer('rate_limit_time_window').default(86400000),
		rateLimitMax: integer('rate_limit_max').default(10),
		requestCount: integer('request_count').default(0),
		remaining: integer('remaining'),
		lastRequest: integer('last_request', { mode: 'timestamp_ms' }),
		expiresAt: integer('expires_at', { mode: 'timestamp_ms' }),
		createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
		updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
		permissions: text('permissions'),
		metadata: text('metadata'),
	},
	(table) => [
		index('apikey_configId_idx').on(table.configId),
		index('apikey_referenceId_idx').on(table.referenceId),
		index('apikey_key_idx').on(table.key),
	],
);

export const oauthClient = sqliteTable(
	'oauth_client',
	{
		id: text('id').primaryKey(),
		clientId: text('client_id').notNull().unique(),
		clientSecret: text('client_secret'),
		clientDiscoveryId: text('client_discovery_id'),
		disabled: integer('disabled', { mode: 'boolean' }).default(false),
		skipConsent: integer('skip_consent', { mode: 'boolean' }),
		enableEndSession: integer('enable_end_session', { mode: 'boolean' }),
		subjectType: text('subject_type'),
		scopes: text('scopes'),
		clientCredentialsScopes: text('client_credentials_scopes'),
		userId: text('user_id').references(() => user.id, { onDelete: 'set null' }),
		createdAt: integer('created_at', { mode: 'timestamp_ms' }),
		updatedAt: integer('updated_at', { mode: 'timestamp_ms' }),
		name: text('name'),
		uri: text('uri'),
		icon: text('icon'),
		contacts: text('contacts'),
		tos: text('tos'),
		policy: text('policy'),
		softwareId: text('software_id'),
		softwareVersion: text('software_version'),
		softwareStatement: text('software_statement'),
		redirectUris: text('redirect_uris').notNull(),
		postLogoutRedirectUris: text('post_logout_redirect_uris'),
		backchannelLogoutUri: text('backchannel_logout_uri'),
		backchannelLogoutSessionRequired: integer('backchannel_logout_session_required', { mode: 'boolean' }),
		tokenEndpointAuthMethod: text('token_endpoint_auth_method'),
		applicationType: text('application_type'),
		jwks: text('jwks'),
		jwksUri: text('jwks_uri'),
		grantTypes: text('grant_types'),
		responseTypes: text('response_types'),
		requirePKCE: integer('require_pkce', { mode: 'boolean' }),
		dpopBoundAccessTokens: integer('dpop_bound_access_tokens', { mode: 'boolean' }).default(false),
		referenceId: text('reference_id'),
		metadata: text('metadata'),
	},
	(table) => [index('oauth_client_userId_idx').on(table.userId)],
);

export const oauthResource = sqliteTable('oauth_resource', {
	id: text('id').primaryKey(),
	identifier: text('identifier').notNull().unique(),
	name: text('name').notNull(),
	accessTokenTtl: integer('access_token_ttl'),
	refreshTokenTtl: integer('refresh_token_ttl'),
	signingAlgorithm: text('signing_algorithm'),
	signingKeyId: text('signing_key_id'),
	allowedScopes: text('allowed_scopes'),
	customClaims: text('custom_claims'),
	dpopBoundAccessTokensRequired: integer('dpop_bound_access_tokens_required', { mode: 'boolean' }).default(
		false,
	),
	disabled: integer('disabled', { mode: 'boolean' }).default(false),
	createdAt: integer('created_at', { mode: 'timestamp_ms' }),
	updatedAt: integer('updated_at', { mode: 'timestamp_ms' }),
	policyVersion: integer('policy_version').default(1),
	metadata: text('metadata'),
});

export const oauthClientResource = sqliteTable(
	'oauth_client_resource',
	{
		id: text('id').primaryKey(),
		clientId: text('client_id')
			.notNull()
			.references(() => oauthClient.clientId, { onDelete: 'cascade' }),
		resourceId: text('resource_id')
			.notNull()
			.references(() => oauthResource.identifier, { onDelete: 'cascade' }),
		metadata: text('metadata'),
		createdAt: integer('created_at', { mode: 'timestamp_ms' }),
	},
	(table) => [
		uniqueIndex('oauth_client_resource_pair_idx').on(table.clientId, table.resourceId),
		index('oauth_client_resource_resourceId_idx').on(table.resourceId),
	],
);

export const oauthRefreshToken = sqliteTable(
	'oauth_refresh_token',
	{
		id: text('id').primaryKey(),
		token: text('token').notNull().unique(),
		clientId: text('client_id')
			.notNull()
			.references(() => oauthClient.clientId, { onDelete: 'cascade' }),
		sessionId: text('session_id').references(() => session.id, { onDelete: 'set null' }),
		userId: text('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		referenceId: text('reference_id'),
		authorizationCodeId: text('authorization_code_id'),
		resources: text('resources'),
		requestedUserInfoClaims: text('requested_user_info_claims'),
		expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
		createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
		revoked: integer('revoked', { mode: 'timestamp_ms' }),
		rotatedAt: integer('rotated_at', { mode: 'timestamp_ms' }),
		rotationReplayResponse: text('rotation_replay_response'),
		rotationReplayExpiresAt: integer('rotation_replay_expires_at', { mode: 'timestamp_ms' }),
		authTime: integer('auth_time', { mode: 'timestamp_ms' }),
		confirmation: text('confirmation'),
		scopes: text('scopes').notNull(),
	},
	(table) => [
		index('oauth_refresh_token_clientId_idx').on(table.clientId),
		index('oauth_refresh_token_sessionId_idx').on(table.sessionId),
		index('oauth_refresh_token_userId_idx').on(table.userId),
		index('oauth_refresh_token_code_idx').on(table.authorizationCodeId),
	],
);

export const oauthAccessToken = sqliteTable(
	'oauth_access_token',
	{
		id: text('id').primaryKey(),
		token: text('token').notNull().unique(),
		clientId: text('client_id')
			.notNull()
			.references(() => oauthClient.clientId, { onDelete: 'cascade' }),
		sessionId: text('session_id').references(() => session.id, { onDelete: 'set null' }),
		userId: text('user_id').references(() => user.id, { onDelete: 'cascade' }),
		referenceId: text('reference_id'),
		authorizationCodeId: text('authorization_code_id'),
		resources: text('resources'),
		requestedUserInfoClaims: text('requested_user_info_claims'),
		refreshId: text('refresh_id').references(() => oauthRefreshToken.id, { onDelete: 'cascade' }),
		expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
		createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
		revoked: integer('revoked', { mode: 'timestamp_ms' }),
		confirmation: text('confirmation'),
		scopes: text('scopes').notNull(),
	},
	(table) => [
		index('oauth_access_token_clientId_idx').on(table.clientId),
		index('oauth_access_token_sessionId_idx').on(table.sessionId),
		index('oauth_access_token_userId_idx').on(table.userId),
		index('oauth_access_token_code_idx').on(table.authorizationCodeId),
		index('oauth_access_token_refreshId_idx').on(table.refreshId),
	],
);

export const oauthConsent = sqliteTable(
	'oauth_consent',
	{
		id: text('id').primaryKey(),
		clientId: text('client_id')
			.notNull()
			.references(() => oauthClient.clientId, { onDelete: 'cascade' }),
		userId: text('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		referenceId: text('reference_id'),
		resources: text('resources'),
		requestedUserInfoClaims: text('requested_user_info_claims'),
		scopes: text('scopes').notNull(),
		createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
		updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
		lastUsedAt: integer('last_used_at'),
	},
	(table) => [
		uniqueIndex('oauth_consent_client_user_idx').on(table.clientId, table.userId),
		index('oauth_consent_userId_idx').on(table.userId),
	],
);

export const oauthClientAssertion = sqliteTable('oauth_client_assertion', {
	id: text('id').primaryKey(),
	expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
});
