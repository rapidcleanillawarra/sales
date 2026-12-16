import type { SupabaseClient } from '@supabase/supabase-js';
import {
	MS_ENTRA_CLIENT_ID,
	MS_ENTRA_CLIENT_SECRET,
	MS_ENTRA_TENANT_ID
} from '$app/env/private';
import type { Database } from '#lib/database.types.ts';
import {
	DEFAULT_FOR_REVIEW_RECIPIENTS,
	MAX_FOR_REVIEW_RECIPIENTS,
	parseRecipientEmails
} from '#lib/orders/for-review-email.ts';
import { DEFAULT_TENANT_EMAIL_DOMAINS } from '#lib/orders/customer-quote-email.ts';
import {
	acquireGraphAccessToken,
	clearGraphTokenCache,
	clearGraphVerifiedDomainsCache,
	EmailSendError,
	fetchGraphTenantVerifiedDomains,
	filterGraphMailboxMessagesBySubject,
	isValidEmailAddress,
	listGraphConversationMessages,
	listGraphRecentMailboxMessages,
	searchGraphMailboxMessages,
	sendGraphEmail,
	type EmailAttachment,
	type EmailConfig,
	type EmailImportance,
	type EmailRecipient,
	type EmailRecipientInput,
	type GraphMailMessage,
	type GraphMailRecipient,
	type SendEmailInput,
	type SendEmailOptions,
	type SendEmailResult
} from './microsoft-graph-email.ts';
import { getSupabaseAdminClient } from './supabase-admin.ts';

export {
	clearGraphTokenCache,
	clearGraphVerifiedDomainsCache,
	DEFAULT_FOR_REVIEW_RECIPIENTS,
	EmailSendError,
	fetchGraphTenantVerifiedDomains,
	filterGraphMailboxMessagesBySubject,
	isValidEmailAddress,
	listGraphConversationMessages,
	listGraphRecentMailboxMessages,
	searchGraphMailboxMessages,
	type EmailAttachment,
	type EmailConfig,
	type EmailImportance,
	type EmailRecipient,
	type EmailRecipientInput,
	type GraphMailMessage,
	type GraphMailRecipient,
	type SendEmailInput,
	type SendEmailOptions,
	type SendEmailResult
};

export interface EntraEmailCredentials {
	tenantId: string;
	clientId: string;
	clientSecret: string;
	isConfigured: boolean;
}

export interface StoredEmailSettings {
	senderEmail: string;
	defaultReplyTo: string;
	saveToSentItems: boolean;
	forReviewRecipients: string[];
	updatedAt: string | null;
}

export type SendEmailAppOptions = SendEmailOptions & {
	supabase?: SupabaseClient<Database> | null;
};

export function getEntraEmailCredentials(): EntraEmailCredentials {
	const tenantId = (MS_ENTRA_TENANT_ID ?? '').trim();
	const clientId = (MS_ENTRA_CLIENT_ID ?? '').trim();
	const clientSecret = (MS_ENTRA_CLIENT_SECRET ?? '').trim();

	return {
		tenantId,
		clientId,
		clientSecret,
		isConfigured: Boolean(tenantId && clientId && clientSecret)
	};
}

export function isEntraEmailConfigured(): boolean {
	return getEntraEmailCredentials().isConfigured;
}

export function requireEntraEmailCredentials(): EntraEmailCredentials {
	const credentials = getEntraEmailCredentials();

	if (!credentials.isConfigured) {
		const missing: string[] = [];
		if (!credentials.tenantId) missing.push('MS_ENTRA_TENANT_ID');
		if (!credentials.clientId) missing.push('MS_ENTRA_CLIENT_ID');
		if (!credentials.clientSecret) missing.push('MS_ENTRA_CLIENT_SECRET');

		throw new EmailSendError(
			`Microsoft Entra email authentication is not configured. Missing environment variables: ${missing.join(', ')}.`,
			{ stage: 'config' }
		);
	}

	return credentials;
}

export async function getStoredEmailSettings(
	supabase?: SupabaseClient<Database> | null
): Promise<StoredEmailSettings> {
	const client = supabase ?? getSupabaseAdminClient();
	if (!client) {
		return {
			senderEmail: '',
			defaultReplyTo: '',
			saveToSentItems: true,
			forReviewRecipients: [...DEFAULT_FOR_REVIEW_RECIPIENTS],
			updatedAt: null
		};
	}

	const { data, error } = await client
		.from('email_settings')
		.select('sender_email, default_reply_to, save_to_sent_items, for_review_recipients, updated_at')
		.eq('id', true)
		.maybeSingle();

	if (error) {
		throw new EmailSendError(`Failed to load email settings: ${error.message}`, {
			stage: 'config'
		});
	}

	const forReviewRecipients = data
		? parseRecipientEmails(data.for_review_recipients).recipients
		: [...DEFAULT_FOR_REVIEW_RECIPIENTS];

	return {
		senderEmail: (data?.sender_email ?? '').trim(),
		defaultReplyTo: (data?.default_reply_to ?? '').trim(),
		saveToSentItems: data?.save_to_sent_items ?? true,
		forReviewRecipients,
		updatedAt: data?.updated_at ?? null
	};
}

export async function saveStoredEmailSettings(
	supabase: SupabaseClient<Database>,
	input: {
		senderEmail: string;
		defaultReplyTo?: string;
		saveToSentItems?: boolean;
		forReviewRecipients?: string[];
		updatedBy?: string | null;
	}
): Promise<StoredEmailSettings> {
	const senderEmail = input.senderEmail.trim();
	const defaultReplyTo = (input.defaultReplyTo ?? '').trim();
	const saveToSentItems = input.saveToSentItems ?? true;

	if (senderEmail && !isValidEmailAddress(senderEmail)) {
		throw new EmailSendError(`Invalid default sender email: "${senderEmail}".`, {
			stage: 'validation'
		});
	}

	if (defaultReplyTo && !isValidEmailAddress(defaultReplyTo)) {
		throw new EmailSendError(`Invalid default Reply-To email: "${defaultReplyTo}".`, {
			stage: 'validation'
		});
	}

	let normalizedForReviewRecipients: string[] | undefined;
	if (input.forReviewRecipients !== undefined) {
		const parsed = parseRecipientEmails(input.forReviewRecipients);
		if (parsed.invalid.length > 0) {
			throw new EmailSendError(
				`Invalid For Review notification recipient email${parsed.invalid.length === 1 ? '' : 's'}: ${parsed.invalid.join(', ')}.`,
				{ stage: 'validation' }
			);
		}
		if (parsed.recipients.length > MAX_FOR_REVIEW_RECIPIENTS) {
			throw new EmailSendError(
				`You can configure at most ${MAX_FOR_REVIEW_RECIPIENTS} For Review notification recipients.`,
				{ stage: 'validation' }
			);
		}
		normalizedForReviewRecipients = parsed.recipients;
	}

	const { data, error } = await supabase
		.from('email_settings')
		.upsert(
			{
				id: true,
				sender_email: senderEmail,
				default_reply_to: defaultReplyTo,
				save_to_sent_items: saveToSentItems,
				...(normalizedForReviewRecipients !== undefined
					? { for_review_recipients: normalizedForReviewRecipients }
					: {}),
				updated_by: input.updatedBy ?? null
			},
			{ onConflict: 'id' }
		)
		.select('sender_email, default_reply_to, save_to_sent_items, for_review_recipients, updated_at')
		.single();

	if (error) {
		throw new EmailSendError(`Failed to save email settings: ${error.message}`, {
			stage: 'config'
		});
	}

	return {
		senderEmail: (data.sender_email ?? '').trim(),
		defaultReplyTo: (data.default_reply_to ?? '').trim(),
		saveToSentItems: data.save_to_sent_items ?? true,
		forReviewRecipients: parseRecipientEmails(data.for_review_recipients).recipients,
		updatedAt: data.updated_at ?? null
	};
}

export async function getEmailConfig(
	supabase?: SupabaseClient<Database> | null
): Promise<EmailConfig> {
	const credentials = getEntraEmailCredentials();
	const settings = await getStoredEmailSettings(supabase);

	return {
		tenantId: credentials.tenantId,
		clientId: credentials.clientId,
		clientSecret: credentials.clientSecret,
		senderEmail: settings.senderEmail,
		defaultReplyTo: settings.defaultReplyTo,
		defaultSaveToSentItems: settings.saveToSentItems,
		isConfigured: credentials.isConfigured && Boolean(settings.senderEmail)
	};
}

export async function getEmailAccessToken(options: SendEmailOptions = {}): Promise<string> {
	const config: EmailConfig = options.config ?? {
		...requireEntraEmailCredentials(),
		senderEmail: '',
		defaultReplyTo: '',
		defaultSaveToSentItems: true,
		isConfigured: true
	};

	return acquireGraphAccessToken(config, {
		fetch: options.fetch,
		signal: options.signal,
		timeoutMs: options.timeoutMs
	});
}

export async function sendEmail(
	input: SendEmailInput,
	options: SendEmailAppOptions = {}
): Promise<SendEmailResult> {
	let config: EmailConfig;

	if (options.config) {
		config = options.config;
	} else {
		const credentials = requireEntraEmailCredentials();
		const settings = await getStoredEmailSettings(options.supabase);

		config = {
			tenantId: credentials.tenantId,
			clientId: credentials.clientId,
			clientSecret: credentials.clientSecret,
			senderEmail: settings.senderEmail,
			defaultReplyTo: settings.defaultReplyTo,
			defaultSaveToSentItems: settings.saveToSentItems,
			isConfigured: credentials.isConfigured && Boolean(settings.senderEmail)
		};
	}

	return sendGraphEmail(input, config, {
		fetch: options.fetch,
		signal: options.signal,
		timeoutMs: options.timeoutMs
	});
}

export const PUBLIC_CONSUMER_EMAIL_DOMAINS = new Set([
	'gmail.com',
	'googlemail.com',
	'outlook.com',
	'hotmail.com',
	'hotmail.com.au',
	'live.com',
	'live.com.au',
	'msn.com',
	'yahoo.com',
	'yahoo.com.au',
	'icloud.com',
	'me.com',
	'mac.com',
	'proton.me',
	'protonmail.com',
	'aol.com',
	'bigpond.com',
	'bigpond.net.au',
	'optusnet.com.au',
	'tpg.com.au'
]);

function extractDomainFromEmail(raw: string | null | undefined): string {
	const trimmed = raw?.trim().toLowerCase() ?? '';
	if (!trimmed || !isValidEmailAddress(trimmed)) return '';
	const atIndex = trimmed.lastIndexOf('@');
	if (atIndex <= 0 || atIndex >= trimmed.length - 1) return '';
	return trimmed.slice(atIndex + 1);
}

/**
 * Derives fallback organization domains from stored settings and non-consumer
 * staff profile emails when Microsoft Graph domain discovery is unavailable.
 */
export function extractFallbackTenantDomains(params: {
	senderEmail?: string | null;
	forReviewRecipients?: readonly string[];
	staffEmails?: readonly string[];
	defaultDomains?: readonly string[];
}): string[] {
	const seen = new Set<string>();
	const domains: string[] = [];

	const addDomain = (domain: string) => {
		const cleaned = domain.trim().toLowerCase();
		if (!cleaned || seen.has(cleaned)) return;
		seen.add(cleaned);
		domains.push(cleaned);
	};

	const senderDomain = extractDomainFromEmail(params.senderEmail);
	if (senderDomain) addDomain(senderDomain);

	for (const recipient of params.forReviewRecipients ?? []) {
		const domain = extractDomainFromEmail(recipient);
		if (domain) addDomain(domain);
	}

	for (const staffEmail of params.staffEmails ?? []) {
		const domain = extractDomainFromEmail(staffEmail);
		if (domain && !PUBLIC_CONSUMER_EMAIL_DOMAINS.has(domain)) {
			addDomain(domain);
		}
	}

	for (const fallback of params.defaultDomains ?? DEFAULT_TENANT_EMAIL_DOMAINS) {
		addDomain(fallback);
	}

	return domains;
}

export interface TenantEmailDomainsResolution {
	domains: string[];
	source: 'microsoft_graph' | 'fallback';
	sourceEndpoint: 'domains' | 'organization' | null;
	warning: string | null;
}

async function loadActiveStaffEmails(
	supabase?: SupabaseClient<Database> | null
): Promise<string[]> {
	const client = getSupabaseAdminClient() ?? supabase;
	if (!client) return [];

	const { data: roleRows, error: rolesError } = await client
		.from('user_roles')
		.select('user_id')
		.in('role', ['superadmin', 'sales']);

	if (rolesError || !roleRows || roleRows.length === 0) return [];

	const userIds = roleRows.map((row) => row.user_id);
	const { data: profiles, error: profilesError } = await client
		.from('profiles')
		.select('email')
		.in('id', userIds);

	if (profilesError || !profiles) return [];
	return profiles.map((p) => (p.email ?? '').trim()).filter(Boolean);
}

/**
 * Resolves all verified Microsoft 365 organization email domains, preferring
 * live Microsoft Graph discovery and falling back gracefully to configured
 * settings and non-consumer staff domains if Entra lacks `Domain.Read.All` /
 * `Organization.Read.All`.
 */
export async function resolveTenantEmailDomains(
	supabase?: SupabaseClient<Database> | null,
	options: { forceRefresh?: boolean; fetch?: typeof fetch } = {}
): Promise<TenantEmailDomainsResolution> {
	const credentials = getEntraEmailCredentials();
	let graphWarning: string | null = null;

	if (credentials.isConfigured) {
		const config: EmailConfig = {
			...credentials,
			senderEmail: '',
			defaultReplyTo: '',
			defaultSaveToSentItems: true,
			isConfigured: true
		};
		try {
			const discovered = await fetchGraphTenantVerifiedDomains(config, {
				forceRefresh: options.forceRefresh,
				fetch: options.fetch
			});
			if (discovered.domains.length > 0) {
				return {
					domains: discovered.domains,
					source: 'microsoft_graph',
					sourceEndpoint: discovered.sourceEndpoint,
					warning: null
				};
			}
			graphWarning = 'Microsoft Graph returned no verified domains for this tenant.';
		} catch (err) {
			if (err instanceof EmailSendError && err.status === 403) {
				graphWarning =
					'Microsoft Graph domain auto-discovery returned 403 Access Denied. Grant Application permission Domain.Read.All or Organization.Read.All (with Admin Consent) in Entra to auto-discover all tenant domains.';
			} else {
				graphWarning =
					err instanceof Error
						? `Microsoft Graph domain discovery failed: ${err.message}`
						: 'Microsoft Graph domain discovery failed.';
			}
		}
	} else {
		graphWarning = 'Microsoft Entra credentials are not configured.';
	}

	const [storedSettings, staffEmails] = await Promise.all([
		getStoredEmailSettings(supabase).catch(() => null),
		loadActiveStaffEmails(supabase).catch(() => [])
	]);

	const fallbackDomains = extractFallbackTenantDomains({
		senderEmail: storedSettings?.senderEmail,
		forReviewRecipients: storedSettings?.forReviewRecipients,
		staffEmails
	});

	return {
		domains: fallbackDomains,
		source: 'fallback',
		sourceEndpoint: null,
		warning: graphWarning
	};
}
