import { fail } from '@sveltejs/kit';
import {
	DEFAULT_FOR_REVIEW_RECIPIENTS,
	MAX_FOR_REVIEW_RECIPIENTS,
	parseRecipientEmails
} from '#lib/orders/for-review-email.ts';
import { requireRole } from '#lib/server/auth.ts';
import {
	clearGraphVerifiedDomainsCache,
	EmailSendError,
	getEntraEmailCredentials,
	getStoredEmailSettings,
	isEntraEmailConfigured,
	isValidEmailAddress,
	resolveTenantEmailDomains,
	saveStoredEmailSettings,
	sendEmail,
	type TenantEmailDomainsResolution
} from '#lib/server/email.ts';
import type { Actions, PageServerLoad } from './$types';

function maskSecret(secret: string): string | null {
	if (!secret) return null;
	if (secret.length <= 4) return '••••';
	return `${'•'.repeat(Math.min(12, secret.length - 4))}${secret.slice(-4)}`;
}

export const load: PageServerLoad = async ({ locals, url }) => {
	const admin = await requireRole(locals, url, ['superadmin']);
	const credentials = getEntraEmailCredentials();

	let senderEmail = '';
	let defaultReplyTo = '';
	let saveToSentItems = true;
	let forReviewRecipients: string[] = [...DEFAULT_FOR_REVIEW_RECIPIENTS];
	let updatedAt: string | null = null;
	let loadError: string | null = null;
	let tenantDomains: TenantEmailDomainsResolution = {
		domains: [],
		source: 'fallback',
		sourceEndpoint: null,
		warning: null
	};

	try {
		const [stored, resolvedDomains] = await Promise.all([
			getStoredEmailSettings(locals.supabase),
			resolveTenantEmailDomains(locals.supabase)
		]);
		senderEmail = stored.senderEmail;
		defaultReplyTo = stored.defaultReplyTo;
		saveToSentItems = stored.saveToSentItems;
		forReviewRecipients = stored.forReviewRecipients;
		updatedAt = stored.updatedAt;
		tenantDomains = resolvedDomains;
	} catch (err) {
		loadError = err instanceof Error ? err.message : 'Failed to load email settings.';
	}

	return {
		entraConfigured: credentials.isConfigured,
		tenantId: credentials.tenantId,
		clientId: credentials.clientId,
		hasClientSecret: Boolean(credentials.clientSecret),
		maskedClientSecret: maskSecret(credentials.clientSecret),
		senderEmail,
		defaultReplyTo,
		saveToSentItems,
		forReviewRecipients,
		updatedAt,
		currentUserEmail: admin.user.email ?? '',
		tenantDomains,
		loadError
	};
};

export const actions: Actions = {
	saveSettings: async ({ locals, url, request }) => {
		const admin = await requireRole(locals, url, ['superadmin']);
		const formData = await request.formData();

		const senderEmail = String(formData.get('sender_email') ?? '').trim();
		const defaultReplyTo = String(formData.get('default_reply_to') ?? '').trim();
		const saveToSentItems = formData.get('save_to_sent_items') === 'on';
		const forReviewRecipientsRaw = String(formData.get('for_review_recipients') ?? '');
		const values = {
			senderEmail,
			defaultReplyTo,
			saveToSentItems,
			forReviewRecipientsText: forReviewRecipientsRaw
		};

		if (!senderEmail) {
			return fail(400, {
				action: 'saveSettings' as const,
				saveSuccess: false as const,
				saveError: 'Default sender email is required.',
				values
			});
		}

		if (!isValidEmailAddress(senderEmail)) {
			return fail(400, {
				action: 'saveSettings' as const,
				saveSuccess: false as const,
				saveError: 'Enter a valid default sender email address.',
				values
			});
		}

		if (defaultReplyTo && !isValidEmailAddress(defaultReplyTo)) {
			return fail(400, {
				action: 'saveSettings' as const,
				saveSuccess: false as const,
				saveError: 'Enter a valid default Reply-To email address or leave it blank.',
				values
			});
		}

		const parsedForReview = parseRecipientEmails(forReviewRecipientsRaw);
		if (parsedForReview.invalid.length > 0) {
			return fail(400, {
				action: 'saveSettings' as const,
				saveSuccess: false as const,
				saveError: `Invalid For Review recipient email${parsedForReview.invalid.length === 1 ? '' : 's'}: ${parsedForReview.invalid.join(', ')}.`,
				values
			});
		}

		if (parsedForReview.recipients.length > MAX_FOR_REVIEW_RECIPIENTS) {
			return fail(400, {
				action: 'saveSettings' as const,
				saveSuccess: false as const,
				saveError: `Enter at most ${MAX_FOR_REVIEW_RECIPIENTS} For Review notification recipients.`,
				values
			});
		}

		if (!locals.supabase) {
			return fail(500, {
				action: 'saveSettings' as const,
				saveSuccess: false as const,
				saveError: 'Database client is unavailable.',
				values
			});
		}

		try {
			const saved = await saveStoredEmailSettings(locals.supabase, {
				senderEmail,
				defaultReplyTo,
				saveToSentItems,
				forReviewRecipients: parsedForReview.recipients,
				updatedBy: admin.user.id
			});

			return {
				action: 'saveSettings' as const,
				saveSuccess: true as const,
				senderEmail: saved.senderEmail,
				defaultReplyTo: saved.defaultReplyTo,
				saveToSentItems: saved.saveToSentItems,
				forReviewRecipients: saved.forReviewRecipients,
				updatedAt: saved.updatedAt
			};
		} catch (err) {
			const message = err instanceof Error ? err.message : 'Failed to save email settings.';
			return fail(500, {
				action: 'saveSettings' as const,
				saveSuccess: false as const,
				saveError: message,
				values
			});
		}
	},

	testEmail: async ({ locals, url, request }) => {
		await requireRole(locals, url, ['superadmin']);
		const formData = await request.formData();

		const testRecipient = String(formData.get('test_recipient') ?? '').trim();
		const fromOverride = String(formData.get('from_override') ?? '').trim();

		if (!testRecipient || !isValidEmailAddress(testRecipient)) {
			return fail(400, {
				action: 'testEmail' as const,
				testSuccess: false as const,
				testError: 'Enter a valid recipient email address for the test email.',
				testRecipient,
				fromOverride
			});
		}

		if (fromOverride && !isValidEmailAddress(fromOverride)) {
			return fail(400, {
				action: 'testEmail' as const,
				testSuccess: false as const,
				testError: 'Override sender email must be a valid email address.',
				testRecipient,
				fromOverride
			});
		}

		if (!isEntraEmailConfigured()) {
			return fail(400, {
				action: 'testEmail' as const,
				testSuccess: false as const,
				testError:
					'Microsoft Entra credentials are not configured. Set MS_ENTRA_TENANT_ID, MS_ENTRA_CLIENT_ID, and MS_ENTRA_CLIENT_SECRET in your environment.',
				testRecipient,
				fromOverride
			});
		}

		const startedAt = Date.now();

		try {
			const result = await sendEmail(
				{
					to: testRecipient,
					from: fromOverride || undefined,
					subject: 'Test email — Sales Admin',
					html: '<p>This is a test email sent via Microsoft Entra &amp; Microsoft Graph from <strong>Sales Admin</strong>.</p>',
					text: 'This is a test email sent via Microsoft Entra & Microsoft Graph from Sales Admin.'
				},
				{ supabase: locals.supabase }
			);

			const latencyMs = Date.now() - startedAt;

			return {
				action: 'testEmail' as const,
				testSuccess: true as const,
				from: result.from,
				to: result.to[0] ?? testRecipient,
				saveToSentItems: result.saveToSentItems,
				requestId: result.requestId,
				latencyMs,
				testRecipient,
				fromOverride
			};
		} catch (err) {
			const latencyMs = Date.now() - startedAt;
			const message = err instanceof Error ? err.message : 'Failed to send test email.';
			const status =
				err instanceof EmailSendError && (err.stage === 'config' || err.stage === 'validation')
					? 400
					: 502;

			return fail(status, {
				action: 'testEmail' as const,
				testSuccess: false as const,
				testError: message,
				latencyMs,
				testRecipient,
				fromOverride
			});
		}
	},

	refreshDomains: async ({ locals, url }) => {
		await requireRole(locals, url, ['superadmin']);
		clearGraphVerifiedDomainsCache();
		const tenantDomains = await resolveTenantEmailDomains(locals.supabase, {
			forceRefresh: true
		});

		return {
			action: 'refreshDomains' as const,
			tenantDomains
		};
	}
};
