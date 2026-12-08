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
import {
	acquireGraphAccessToken,
	clearGraphTokenCache,
	EmailSendError,
	filterGraphMailboxMessagesBySubject,
	isValidEmailAddress,
	listGraphConversationMessages,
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
	DEFAULT_FOR_REVIEW_RECIPIENTS,
	EmailSendError,
	filterGraphMailboxMessagesBySubject,
	isValidEmailAddress,
	listGraphConversationMessages,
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
