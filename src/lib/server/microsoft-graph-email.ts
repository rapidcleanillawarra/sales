export interface EmailConfig {
	tenantId: string;
	clientId: string;
	clientSecret: string;
	senderEmail: string;
	defaultReplyTo: string;
	defaultSaveToSentItems?: boolean;
	isConfigured: boolean;
}

export interface EmailRecipient {
	address: string;
	name?: string;
}

export type EmailRecipientInput = string | EmailRecipient;

export type EmailImportance = 'low' | 'normal' | 'high';

export interface EmailAttachment {
	name: string;
	contentType: string;
	/** Base64-encoded string, Uint8Array, or ArrayBuffer */
	content: string | Uint8Array | ArrayBuffer;
	/** Set true for CID-embedded inline images */
	isInline?: boolean;
	/** Content-ID used with <img src="cid:..."> when isInline is true */
	contentId?: string;
}

export interface SendEmailInput {
	to: EmailRecipientInput | EmailRecipientInput[];
	cc?: EmailRecipientInput | EmailRecipientInput[];
	bcc?: EmailRecipientInput | EmailRecipientInput[];
	/** Overrides MS_ENTRA_REPLY_TO; pass null to suppress default Reply-To */
	replyTo?: EmailRecipientInput | EmailRecipientInput[] | null;
	/** Overrides default MS_ENTRA_SENDER_EMAIL mailbox for this send */
	from?: string;
	subject: string;
	html?: string;
	text?: string;
	importance?: EmailImportance;
	/** Defaults to true */
	saveToSentItems?: boolean;
	attachments?: EmailAttachment[];
}

export interface SendEmailOptions {
	/**
	 * Defaults to global `fetch` (intended for custom/test injection).
	 * Do not pass SvelteKit's `event.fetch`, which adds an `Origin` header on
	 * POST requests that Microsoft Entra rejects with `AADSTS9002326`.
	 */
	fetch?: typeof fetch;
	signal?: AbortSignal;
	timeoutMs?: number;
	config?: EmailConfig;
}

export interface SendEmailResult {
	from: string;
	to: string[];
	cc: string[];
	bcc: string[];
	saveToSentItems: boolean;
	requestId: string | null;
	sentAt: string;
}

export interface GraphMailRecipient {
	address: string;
	name: string | null;
}

export interface GraphMailMessage {
	id: string;
	conversationId: string;
	conversationIndex: string;
	internetMessageId: string;
	subject: string;
	from: GraphMailRecipient | null;
	toRecipients: GraphMailRecipient[];
	ccRecipients: GraphMailRecipient[];
	bodyPreview: string;
	bodyText: string;
	hasAttachments: boolean;
	isDraft: boolean;
	webLink: string | null;
	sentAt: string;
}

export type EmailSendErrorStage = 'config' | 'validation' | 'auth' | 'send';

export class EmailSendError extends Error {
	readonly stage: EmailSendErrorStage;
	readonly status?: number;
	readonly graphErrorCode?: string;
	readonly retryAfterSeconds?: number;

	constructor(
		message: string,
		options: {
			stage: EmailSendErrorStage;
			status?: number;
			graphErrorCode?: string;
			retryAfterSeconds?: number;
		}
	) {
		super(message);
		this.name = 'EmailSendError';
		this.stage = options.stage;
		this.status = options.status;
		this.graphErrorCode = options.graphErrorCode;
		this.retryAfterSeconds = options.retryAfterSeconds;
	}
}

interface CachedGraphToken {
	accessToken: string;
	expiresAtMs: number;
}

interface GraphEmailAddressPayload {
	emailAddress: {
		address: string;
		name?: string;
	};
}

interface GraphFileAttachmentPayload {
	'@odata.type': '#microsoft.graph.fileAttachment';
	name: string;
	contentType: string;
	contentBytes: string;
	isInline?: boolean;
	contentId?: string;
}

const DEFAULT_TIMEOUT_MS = 25_000;
const TOKEN_EXPIRY_BUFFER_MS = 60_000;
const VERIFIED_DOMAINS_CACHE_TTL_MS = 15 * 60 * 1000;
const MAX_INLINE_ATTACHMENTS_BYTES = 3 * 1024 * 1024;
const BASE64_CHUNK_SIZE = 0x8000;
const EMAIL_ADDRESS_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

interface CachedVerifiedDomains {
	domains: string[];
	sourceEndpoint: 'domains' | 'organization';
	expiresAtMs: number;
}

/**
 * Stores only resolved plain token data (never in-flight Promises) so isolate
 * caching remains safe under Cloudflare Workers' cross-request I/O rules.
 */
const tokenCache = new Map<string, CachedGraphToken>();
const verifiedDomainsCache = new Map<string, CachedVerifiedDomains>();

function getTokenCacheKey(config: EmailConfig): string {
	return `${config.tenantId.trim()}\0${config.clientId.trim()}\0${config.clientSecret.trim()}`;
}

export function clearGraphTokenCache(): void {
	tokenCache.clear();
}

export function clearGraphVerifiedDomainsCache(): void {
	verifiedDomainsCache.clear();
}

function buildTimeoutSignal(options: {
	signal?: AbortSignal;
	timeoutMs?: number;
}): AbortSignal | undefined {
	if (options.signal) {
		return options.signal;
	}

	const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
	if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
		return AbortSignal.timeout(timeoutMs);
	}

	return undefined;
}

function isTimeoutOrAbortError(err: unknown): boolean {
	return err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
}

export function isValidEmailAddress(rawAddress: string): boolean {
	const trimmed = rawAddress.trim();
	return Boolean(trimmed && !/[\r\n]/.test(trimmed) && EMAIL_ADDRESS_PATTERN.test(trimmed));
}

function validateEmailAddress(rawAddress: string, fieldName: string): string {
	const trimmed = rawAddress.trim();
	if (!isValidEmailAddress(trimmed)) {
		throw new EmailSendError(`Invalid email address for "${fieldName}": "${rawAddress}".`, {
			stage: 'validation'
		});
	}
	return trimmed;
}

function normalizeRecipients(
	input: EmailRecipientInput | EmailRecipientInput[] | undefined,
	fieldName: string
): GraphEmailAddressPayload[] {
	if (input === undefined) {
		return [];
	}

	const items = Array.isArray(input) ? input : [input];
	const normalized: GraphEmailAddressPayload[] = [];

	for (const item of items) {
		if (typeof item === 'string') {
			const address = validateEmailAddress(item, fieldName);
			normalized.push({ emailAddress: { address } });
		} else if (item && typeof item === 'object') {
			const address = validateEmailAddress(item.address ?? '', fieldName);
			const name = item.name?.trim();
			normalized.push({
				emailAddress: name ? { address, name } : { address }
			});
		} else {
			throw new EmailSendError(`Invalid recipient entry in "${fieldName}".`, {
				stage: 'validation'
			});
		}
	}

	return normalized;
}

function uint8ArrayToBase64(bytes: Uint8Array): string {
	let binary = '';
	for (let offset = 0; offset < bytes.length; offset += BASE64_CHUNK_SIZE) {
		const chunk = bytes.subarray(offset, offset + BASE64_CHUNK_SIZE);
		binary += String.fromCharCode(...chunk);
	}
	return btoa(binary);
}

function estimateBase64ByteLength(base64: string): number {
	const cleaned = base64.replace(/\s+/g, '');
	if (!cleaned) return 0;
	let padding = 0;
	if (cleaned.endsWith('==')) {
		padding = 2;
	} else if (cleaned.endsWith('=')) {
		padding = 1;
	}
	return Math.max(0, Math.floor((cleaned.length * 3) / 4) - padding);
}

function serializeAttachments(
	attachments: EmailAttachment[] | undefined
): GraphFileAttachmentPayload[] {
	if (!attachments || attachments.length === 0) {
		return [];
	}

	let totalRawBytes = 0;
	const serialized: GraphFileAttachmentPayload[] = [];

	for (let index = 0; index < attachments.length; index++) {
		const attachment = attachments[index];
		const name = attachment.name?.trim();
		const contentType = attachment.contentType?.trim();

		if (!name) {
			throw new EmailSendError(`Attachment at index ${index} is missing a file name.`, {
				stage: 'validation'
			});
		}

		if (!contentType) {
			throw new EmailSendError(`Attachment "${name}" is missing a contentType.`, {
				stage: 'validation'
			});
		}

		let contentBytes: string;
		let rawByteLength: number;

		if (typeof attachment.content === 'string') {
			const trimmedBase64 = attachment.content.trim();
			if (!trimmedBase64) {
				throw new EmailSendError(`Attachment "${name}" has empty base64 content.`, {
					stage: 'validation'
				});
			}
			contentBytes = trimmedBase64;
			rawByteLength = estimateBase64ByteLength(trimmedBase64);
		} else if (attachment.content instanceof Uint8Array) {
			rawByteLength = attachment.content.byteLength;
			contentBytes = uint8ArrayToBase64(attachment.content);
		} else if (attachment.content instanceof ArrayBuffer) {
			const view = new Uint8Array(attachment.content);
			rawByteLength = view.byteLength;
			contentBytes = uint8ArrayToBase64(view);
		} else {
			throw new EmailSendError(
				`Attachment "${name}" content must be a base64 string, Uint8Array, or ArrayBuffer.`,
				{ stage: 'validation' }
			);
		}

		totalRawBytes += rawByteLength;
		if (totalRawBytes > MAX_INLINE_ATTACHMENTS_BYTES) {
			throw new EmailSendError(
				`Total attachment size exceeds Microsoft Graph's 3 MB inline attachment limit.`,
				{ stage: 'validation' }
			);
		}

		const payload: GraphFileAttachmentPayload = {
			'@odata.type': '#microsoft.graph.fileAttachment',
			name,
			contentType,
			contentBytes
		};

		if (attachment.isInline !== undefined) {
			payload.isInline = attachment.isInline;
		}

		const contentId = attachment.contentId?.trim();
		if (contentId) {
			payload.contentId = contentId;
		}

		serialized.push(payload);
	}

	return serialized;
}

function parseRetryAfterSeconds(headers: Headers): number | undefined {
	const raw = headers.get('retry-after')?.trim();
	if (!raw) return undefined;
	if (/^\d+$/.test(raw)) {
		const parsed = Number.parseInt(raw, 10);
		return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
	}
	return undefined;
}

async function parseJsonSafely(response: Response): Promise<Record<string, unknown> | null> {
	try {
		const text = await response.text();
		if (!text.trim()) return null;
		const parsed = JSON.parse(text);
		return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
	} catch {
		return null;
	}
}

export async function acquireGraphAccessToken(
	config: EmailConfig,
	options: {
		fetch?: typeof fetch;
		signal?: AbortSignal;
		timeoutMs?: number;
		forceRefresh?: boolean;
	} = {}
): Promise<string> {
	const tenantId = config.tenantId?.trim() ?? '';
	const clientId = config.clientId?.trim() ?? '';
	const clientSecret = config.clientSecret?.trim() ?? '';

	if (!tenantId || !clientId || !clientSecret) {
		const missing: string[] = [];
		if (!tenantId) missing.push('MS_ENTRA_TENANT_ID');
		if (!clientId) missing.push('MS_ENTRA_CLIENT_ID');
		if (!clientSecret) missing.push('MS_ENTRA_CLIENT_SECRET');
		throw new EmailSendError(
			`Microsoft Entra email authentication is not configured. Missing: ${missing.join(', ')}.`,
			{ stage: 'config' }
		);
	}

	const cacheKey = getTokenCacheKey(config);
	if (!options.forceRefresh) {
		const cached = tokenCache.get(cacheKey);
		if (cached && cached.expiresAtMs - TOKEN_EXPIRY_BUFFER_MS > Date.now()) {
			return cached.accessToken;
		}
	} else {
		tokenCache.delete(cacheKey);
	}

	const fetchFn = options.fetch ?? fetch;
	const tokenUrl = `https://login.microsoftonline.com/${encodeURIComponent(tenantId)}/oauth2/v2.0/token`;
	const body = new URLSearchParams({
		client_id: clientId,
		client_secret: clientSecret,
		scope: 'https://graph.microsoft.com/.default',
		grant_type: 'client_credentials'
	});

	let response: Response;
	try {
		response = await fetchFn(tokenUrl, {
			method: 'POST',
			headers: {
				'Content-Type': 'application/x-www-form-urlencoded',
				Accept: 'application/json'
			},
			body: body.toString(),
			signal: buildTimeoutSignal(options)
		});
	} catch (err) {
		if (isTimeoutOrAbortError(err)) {
			const timeoutSeconds = (options.timeoutMs ?? DEFAULT_TIMEOUT_MS) / 1000;
			throw new EmailSendError(
				`Microsoft Entra token request timed out after ${timeoutSeconds}s.`,
				{ stage: 'auth', status: 504 }
			);
		}
		throw new EmailSendError(
			`Microsoft Entra token request failed: ${err instanceof Error ? err.message : 'Unknown error'}`,
			{ stage: 'auth', status: 502 }
		);
	}

	const data = await parseJsonSafely(response);

	if (!response.ok) {
		const errorCode = typeof data?.error === 'string' ? data.error : undefined;
		const errorDescription =
			typeof data?.error_description === 'string' ? data.error_description : undefined;
		const message = errorDescription
			? `Microsoft Entra token request failed (${response.status}): ${errorDescription}`
			: `Microsoft Entra token request failed with HTTP ${response.status}.`;

		throw new EmailSendError(message, {
			stage: 'auth',
			status: response.status,
			graphErrorCode: errorCode
		});
	}

	const accessToken = typeof data?.access_token === 'string' ? data.access_token.trim() : '';
	if (!accessToken) {
		throw new EmailSendError('Microsoft Entra token response did not include an access_token.', {
			stage: 'auth',
			status: response.status
		});
	}

	const rawExpiresIn = data?.expires_in;
	const expiresInSeconds =
		typeof rawExpiresIn === 'number'
			? rawExpiresIn
			: typeof rawExpiresIn === 'string'
				? Number.parseInt(rawExpiresIn, 10)
				: 0;
	const validExpiresIn = Number.isFinite(expiresInSeconds) && expiresInSeconds > 0 ? expiresInSeconds : 0;

	tokenCache.set(cacheKey, {
		accessToken,
		expiresAtMs: Date.now() + validExpiresIn * 1000
	});

	return accessToken;
}

export async function sendGraphEmail(
	input: SendEmailInput,
	config: EmailConfig,
	options: Omit<SendEmailOptions, 'config'> = {}
): Promise<SendEmailResult> {
	const tenantId = config.tenantId?.trim() ?? '';
	const clientId = config.clientId?.trim() ?? '';
	const clientSecret = config.clientSecret?.trim() ?? '';

	if (!tenantId || !clientId || !clientSecret) {
		const missing: string[] = [];
		if (!tenantId) missing.push('MS_ENTRA_TENANT_ID');
		if (!clientId) missing.push('MS_ENTRA_CLIENT_ID');
		if (!clientSecret) missing.push('MS_ENTRA_CLIENT_SECRET');
		throw new EmailSendError(
			`Microsoft Entra email authentication is not configured. Missing: ${missing.join(', ')}.`,
			{ stage: 'config' }
		);
	}

	const senderMailboxRaw = (input.from ?? config.senderEmail ?? '').trim();
	if (!senderMailboxRaw) {
		throw new EmailSendError(
			'No sender email configured. Set a default sender email in Email Settings or pass "from" when sending.',
			{ stage: 'config' }
		);
	}

	const senderMailbox = validateEmailAddress(
		senderMailboxRaw,
		input.from !== undefined ? 'from' : 'sender_email'
	);
	const toRecipients = normalizeRecipients(input.to, 'to');
	if (toRecipients.length === 0) {
		throw new EmailSendError('At least one "to" recipient email address is required.', {
			stage: 'validation'
		});
	}

	const ccRecipients = normalizeRecipients(input.cc, 'cc');
	const bccRecipients = normalizeRecipients(input.bcc, 'bcc');

	let replyToRecipients: GraphEmailAddressPayload[] = [];
	if (input.replyTo === null) {
		replyToRecipients = [];
	} else if (input.replyTo !== undefined) {
		replyToRecipients = normalizeRecipients(input.replyTo, 'replyTo');
	} else if (config.defaultReplyTo?.trim()) {
		replyToRecipients = normalizeRecipients(config.defaultReplyTo, 'default_reply_to');
	}

	const subject = input.subject?.trim() ?? '';
	if (!subject) {
		throw new EmailSendError('Email "subject" is required.', {
			stage: 'validation'
		});
	}

	const hasHtml = typeof input.html === 'string' && input.html.trim().length > 0;
	const hasText = typeof input.text === 'string' && input.text.trim().length > 0;
	if (!hasHtml && !hasText) {
		throw new EmailSendError('Email body requires either "html" or "text" content.', {
			stage: 'validation'
		});
	}

	const attachments = serializeAttachments(input.attachments);
	const saveToSentItems = input.saveToSentItems ?? config.defaultSaveToSentItems ?? true;

	const message: Record<string, unknown> = {
		subject,
		body: hasHtml
			? { contentType: 'HTML', content: input.html! }
			: { contentType: 'Text', content: input.text! },
		toRecipients
	};

	if (ccRecipients.length > 0) {
		message.ccRecipients = ccRecipients;
	}
	if (bccRecipients.length > 0) {
		message.bccRecipients = bccRecipients;
	}
	if (replyToRecipients.length > 0) {
		message.replyTo = replyToRecipients;
	}
	if (input.importance) {
		message.importance = input.importance;
	}
	if (attachments.length > 0) {
		message.attachments = attachments;
	}

	const requestBody = JSON.stringify({
		message,
		saveToSentItems
	});

	const fetchFn = options.fetch ?? fetch;
	const sendMailUrl = `https://graph.microsoft.com/v1.0/users/${encodeURIComponent(senderMailbox)}/sendMail`;
	const cacheKey = getTokenCacheKey(config);

	const postSendMail = async (accessToken: string): Promise<Response> => {
		try {
			return await fetchFn(sendMailUrl, {
				method: 'POST',
				headers: {
					Authorization: `Bearer ${accessToken}`,
					'Content-Type': 'application/json',
					Accept: 'application/json'
				},
				body: requestBody,
				signal: buildTimeoutSignal(options)
			});
		} catch (err) {
			if (isTimeoutOrAbortError(err)) {
				const timeoutSeconds = (options.timeoutMs ?? DEFAULT_TIMEOUT_MS) / 1000;
				throw new EmailSendError(
					`Microsoft Graph sendMail request timed out after ${timeoutSeconds}s.`,
					{ stage: 'send', status: 504 }
				);
			}
			throw new EmailSendError(
				`Microsoft Graph sendMail request failed: ${err instanceof Error ? err.message : 'Unknown error'}`,
				{ stage: 'send', status: 502 }
			);
		}
	};

	let accessToken = await acquireGraphAccessToken(config, options);
	let response = await postSendMail(accessToken);

	if (response.status === 401) {
		tokenCache.delete(cacheKey);
		accessToken = await acquireGraphAccessToken(config, {
			...options,
			forceRefresh: true
		});
		response = await postSendMail(accessToken);
	}

	if (!response.ok) {
		const data = await parseJsonSafely(response);
		const graphError =
			data?.error && typeof data.error === 'object'
				? (data.error as Record<string, unknown>)
				: null;
		const graphErrorCode = typeof graphError?.code === 'string' ? graphError.code : undefined;
		const graphErrorMessage =
			typeof graphError?.message === 'string' ? graphError.message : undefined;
		const retryAfterSeconds = parseRetryAfterSeconds(response.headers);

		const messageText = graphErrorMessage
			? `Microsoft Graph sendMail failed (${response.status}${graphErrorCode ? ` ${graphErrorCode}` : ''}): ${graphErrorMessage}`
			: `Microsoft Graph sendMail failed with HTTP ${response.status}.`;

		throw new EmailSendError(messageText, {
			stage: 'send',
			status: response.status,
			graphErrorCode,
			retryAfterSeconds
		});
	}

	const requestId =
		response.headers.get('request-id') ?? response.headers.get('client-request-id') ?? null;

	return {
		from: senderMailbox,
		to: toRecipients.map((recipient) => recipient.emailAddress.address),
		cc: ccRecipients.map((recipient) => recipient.emailAddress.address),
		bcc: bccRecipients.map((recipient) => recipient.emailAddress.address),
		saveToSentItems,
		requestId,
		sentAt: new Date().toISOString()
	};
}

const GRAPH_MAIL_SELECT = [
	'id',
	'conversationId',
	'conversationIndex',
	'internetMessageId',
	'subject',
	'from',
	'toRecipients',
	'ccRecipients',
	'bodyPreview',
	'body',
	'hasAttachments',
	'isDraft',
	'webLink',
	'receivedDateTime',
	'sentDateTime'
].join(',');

function parseGraphMailRecipient(raw: unknown): GraphMailRecipient | null {
	if (!raw || typeof raw !== 'object') return null;
	const emailAddress = (raw as Record<string, unknown>).emailAddress;
	if (!emailAddress || typeof emailAddress !== 'object') return null;
	const address =
		typeof (emailAddress as Record<string, unknown>).address === 'string'
			? ((emailAddress as Record<string, unknown>).address as string).trim()
			: '';
	if (!address) return null;
	const nameRaw = (emailAddress as Record<string, unknown>).name;
	const name = typeof nameRaw === 'string' && nameRaw.trim() ? nameRaw.trim() : null;
	return { address, name };
}

function parseGraphMailRecipients(raw: unknown): GraphMailRecipient[] {
	if (!Array.isArray(raw)) return [];
	const parsed: GraphMailRecipient[] = [];
	for (const entry of raw) {
		const recipient = parseGraphMailRecipient(entry);
		if (recipient) parsed.push(recipient);
	}
	return parsed;
}

function parseGraphMessage(raw: unknown): GraphMailMessage | null {
	if (!raw || typeof raw !== 'object') return null;
	const record = raw as Record<string, unknown>;
	const id = typeof record.id === 'string' ? record.id.trim() : '';
	if (!id) return null;

	const conversationId =
		typeof record.conversationId === 'string' ? record.conversationId.trim() : '';
	const conversationIndex =
		typeof record.conversationIndex === 'string' ? record.conversationIndex.trim() : '';
	const internetMessageId =
		typeof record.internetMessageId === 'string' ? record.internetMessageId.trim() : '';
	const subject = typeof record.subject === 'string' ? record.subject : '';
	const bodyPreview = typeof record.bodyPreview === 'string' ? record.bodyPreview : '';
	const rawWebLink = typeof record.webLink === 'string' ? record.webLink.trim() : '';
	const webLink = rawWebLink && /^https?:\/\//i.test(rawWebLink) ? rawWebLink : null;
	const bodyRecord =
		record.body && typeof record.body === 'object'
			? (record.body as Record<string, unknown>)
			: null;
	const bodyText =
		bodyRecord && typeof bodyRecord.content === 'string' ? bodyRecord.content : bodyPreview;

	const sentDateTime =
		typeof record.sentDateTime === 'string' && record.sentDateTime.trim()
			? record.sentDateTime.trim()
			: '';
	const receivedDateTime =
		typeof record.receivedDateTime === 'string' && record.receivedDateTime.trim()
			? record.receivedDateTime.trim()
			: '';
	const sentAt = sentDateTime || receivedDateTime || new Date().toISOString();

	return {
		id,
		conversationId,
		conversationIndex,
		internetMessageId,
		subject,
		from: parseGraphMailRecipient(record.from),
		toRecipients: parseGraphMailRecipients(record.toRecipients),
		ccRecipients: parseGraphMailRecipients(record.ccRecipients),
		bodyPreview,
		bodyText,
		hasAttachments: Boolean(record.hasAttachments),
		isDraft: Boolean(record.isDraft),
		webLink,
		sentAt
	};
}

async function graphGetJson(
	requestUrl: string,
	config: EmailConfig,
	options: Omit<SendEmailOptions, 'config'> = {}
): Promise<Record<string, unknown> | null> {
	const fetchFn = options.fetch ?? fetch;
	const cacheKey = getTokenCacheKey(config);

	const executeGet = async (accessToken: string): Promise<Response> => {
		try {
			return await fetchFn(requestUrl, {
				method: 'GET',
				headers: {
					Authorization: `Bearer ${accessToken}`,
					Accept: 'application/json',
					Prefer: 'outlook.body-content-type="text"'
				},
				signal: buildTimeoutSignal(options)
			});
		} catch (err) {
			if (isTimeoutOrAbortError(err)) {
				const timeoutSeconds = (options.timeoutMs ?? DEFAULT_TIMEOUT_MS) / 1000;
				throw new EmailSendError(
					`Microsoft Graph mail read request timed out after ${timeoutSeconds}s.`,
					{ stage: 'send', status: 504 }
				);
			}
			throw new EmailSendError(
				`Microsoft Graph mail read request failed: ${err instanceof Error ? err.message : 'Unknown error'}`,
				{ stage: 'send', status: 502 }
			);
		}
	};

	let accessToken = await acquireGraphAccessToken(config, options);
	let response = await executeGet(accessToken);

	if (response.status === 401) {
		tokenCache.delete(cacheKey);
		accessToken = await acquireGraphAccessToken(config, {
			...options,
			forceRefresh: true
		});
		response = await executeGet(accessToken);
	}

	const data = await parseJsonSafely(response);

	if (!response.ok) {
		const graphError =
			data?.error && typeof data.error === 'object'
				? (data.error as Record<string, unknown>)
				: null;
		const graphErrorCode = typeof graphError?.code === 'string' ? graphError.code : undefined;
		const graphErrorMessage =
			typeof graphError?.message === 'string' ? graphError.message : undefined;
		const retryAfterSeconds = parseRetryAfterSeconds(response.headers);

		const messageText = graphErrorMessage
			? `Microsoft Graph mail read failed (${response.status}${graphErrorCode ? ` ${graphErrorCode}` : ''}): ${graphErrorMessage}`
			: `Microsoft Graph mail read failed with HTTP ${response.status}.`;

		throw new EmailSendError(messageText, {
			stage: 'send',
			status: response.status,
			graphErrorCode,
			retryAfterSeconds
		});
	}

	return data;
}

export async function searchGraphMailboxMessages(
	mailbox: string,
	query: string,
	config: EmailConfig,
	options: Omit<SendEmailOptions, 'config'> & { top?: number } = {}
): Promise<GraphMailMessage[]> {
	const normalizedMailbox = validateEmailAddress(mailbox, 'mailbox');
	const sanitizedQuery = query.replace(/["\r\n]/g, ' ').trim();
	if (!sanitizedQuery) {
		return [];
	}

	const top = Math.min(Math.max(Math.trunc(options.top ?? 50), 1), 100);
	const url = new URL(
		`https://graph.microsoft.com/v1.0/users/${encodeURIComponent(normalizedMailbox)}/messages`
	);
	url.searchParams.set('$search', `"${sanitizedQuery}"`);
	url.searchParams.set('$select', GRAPH_MAIL_SELECT);
	url.searchParams.set('$top', String(top));

	const data = await graphGetJson(url.toString(), config, options);
	const rawList = Array.isArray(data?.value) ? data.value : [];
	const messages: GraphMailMessage[] = [];
	for (const entry of rawList) {
		const parsed = parseGraphMessage(entry);
		if (parsed && !parsed.isDraft) {
			messages.push(parsed);
		}
	}
	return messages;
}

export async function filterGraphMailboxMessagesBySubject(
	mailbox: string,
	subjectQuery: string,
	config: EmailConfig,
	options: Omit<SendEmailOptions, 'config'> & { top?: number } = {}
): Promise<GraphMailMessage[]> {
	const normalizedMailbox = validateEmailAddress(mailbox, 'mailbox');
	const sanitizedQuery = subjectQuery.replace(/[\r\n]/g, ' ').trim();
	if (!sanitizedQuery) {
		return [];
	}

	const top = Math.min(Math.max(Math.trunc(options.top ?? 50), 1), 100);
	const escapedQuery = sanitizedQuery.replace(/'/g, "''");
	const url = new URL(
		`https://graph.microsoft.com/v1.0/users/${encodeURIComponent(normalizedMailbox)}/messages`
	);
	url.searchParams.set('$filter', `contains(subject,'${escapedQuery}')`);
	url.searchParams.set('$select', GRAPH_MAIL_SELECT);
	url.searchParams.set('$top', String(top));

	const data = await graphGetJson(url.toString(), config, options);
	const rawList = Array.isArray(data?.value) ? data.value : [];
	const messages: GraphMailMessage[] = [];
	for (const entry of rawList) {
		const parsed = parseGraphMessage(entry);
		if (parsed && !parsed.isDraft) {
			messages.push(parsed);
		}
	}
	return messages;
}

export async function listGraphConversationMessages(
	mailbox: string,
	conversationId: string,
	config: EmailConfig,
	options: Omit<SendEmailOptions, 'config'> & { top?: number } = {}
): Promise<GraphMailMessage[]> {
	const normalizedMailbox = validateEmailAddress(mailbox, 'mailbox');
	const trimmedConversationId = conversationId.trim();
	if (!trimmedConversationId) {
		return [];
	}

	const top = Math.min(Math.max(Math.trunc(options.top ?? 100), 1), 100);
	const escapedConversationId = trimmedConversationId.replace(/'/g, "''");
	const url = new URL(
		`https://graph.microsoft.com/v1.0/users/${encodeURIComponent(normalizedMailbox)}/messages`
	);
	url.searchParams.set('$filter', `conversationId eq '${escapedConversationId}'`);
	url.searchParams.set('$select', GRAPH_MAIL_SELECT);
	url.searchParams.set('$top', String(top));

	const data = await graphGetJson(url.toString(), config, options);
	const rawList = Array.isArray(data?.value) ? data.value : [];
	const messages: GraphMailMessage[] = [];
	for (const entry of rawList) {
		const parsed = parseGraphMessage(entry);
		if (parsed && !parsed.isDraft) {
			messages.push(parsed);
		}
	}
	return messages;
}

export async function listGraphRecentMailboxMessages(
	mailbox: string,
	sinceIso: string,
	config: EmailConfig,
	options: Omit<SendEmailOptions, 'config'> & { top?: number } = {}
): Promise<GraphMailMessage[]> {
	const normalizedMailbox = validateEmailAddress(mailbox, 'mailbox');
	const parsedSinceMs = Date.parse(sinceIso);
	if (!Number.isFinite(parsedSinceMs)) {
		throw new EmailSendError(`Invalid sinceIso timestamp: "${sinceIso}".`, {
			stage: 'validation'
		});
	}
	const normalizedSinceIso = new Date(parsedSinceMs).toISOString();
	const top = Math.min(Math.max(Math.trunc(options.top ?? 40), 1), 100);

	const url = new URL(
		`https://graph.microsoft.com/v1.0/users/${encodeURIComponent(normalizedMailbox)}/messages`
	);
	url.searchParams.set('$filter', `receivedDateTime ge ${normalizedSinceIso}`);
	url.searchParams.set('$orderby', 'receivedDateTime desc');
	url.searchParams.set('$select', GRAPH_MAIL_SELECT);
	url.searchParams.set('$top', String(top));

	const data = await graphGetJson(url.toString(), config, options);
	const rawList = Array.isArray(data?.value) ? data.value : [];
	const messages: GraphMailMessage[] = [];
	for (const entry of rawList) {
		const parsed = parseGraphMessage(entry);
		if (parsed && !parsed.isDraft) {
			messages.push(parsed);
		}
	}
	return messages;
}

function normalizeVerifiedDomainList(candidates: readonly unknown[]): string[] {
	const seen = new Set<string>();
	const domains: string[] = [];
	for (const raw of candidates) {
		if (typeof raw !== 'string') continue;
		const cleaned = raw.trim().toLowerCase();
		if (!cleaned || seen.has(cleaned)) continue;
		seen.add(cleaned);
		domains.push(cleaned);
	}
	return domains;
}

function isGraphPermissionDenied(err: unknown): boolean {
	if (!(err instanceof EmailSendError)) return false;
	if (err.status === 403) return true;
	const code = (err.graphErrorCode ?? '').toLowerCase();
	return code === 'erroraccessdenied' || code === 'authorization_requestdenied';
}

/**
 * Discovers verified organization domains from Microsoft Graph (`/domains`, falling
 * back to `/organization` if `Domain.Read.All` is not granted). Caches resolved
 * domains in-memory for 15 minutes.
 */
export async function fetchGraphTenantVerifiedDomains(
	config: EmailConfig,
	options: Omit<SendEmailOptions, 'config'> & { forceRefresh?: boolean } = {}
): Promise<{ domains: string[]; sourceEndpoint: 'domains' | 'organization' }> {
	const cacheKey = getTokenCacheKey(config);
	if (!options.forceRefresh) {
		const cached = verifiedDomainsCache.get(cacheKey);
		if (cached && cached.expiresAtMs > Date.now()) {
			return {
				domains: [...cached.domains],
				sourceEndpoint: cached.sourceEndpoint
			};
		}
	} else {
		verifiedDomainsCache.delete(cacheKey);
	}

	let domains: string[] = [];
	let sourceEndpoint: 'domains' | 'organization' = 'domains';

	try {
		const data = await graphGetJson(
			'https://graph.microsoft.com/v1.0/domains?$select=id,isVerified',
			config,
			options
		);
		const rawList = Array.isArray(data?.value) ? data.value : [];
		domains = normalizeVerifiedDomainList(
			rawList
				.filter(
					(entry): entry is Record<string, unknown> =>
						Boolean(entry) && typeof entry === 'object' && (entry as Record<string, unknown>).isVerified === true
				)
				.map((entry) => entry.id)
		);
	} catch (err) {
		if (!isGraphPermissionDenied(err)) {
			throw err;
		}
		sourceEndpoint = 'organization';
		const orgData = await graphGetJson(
			'https://graph.microsoft.com/v1.0/organization?$select=verifiedDomains',
			config,
			options
		);
		const orgList = Array.isArray(orgData?.value) ? orgData.value : [];
		const candidateNames: unknown[] = [];
		for (const org of orgList) {
			if (!org || typeof org !== 'object') continue;
			const verified = (org as Record<string, unknown>).verifiedDomains;
			if (!Array.isArray(verified)) continue;
			for (const dom of verified) {
				if (dom && typeof dom === 'object') {
					candidateNames.push((dom as Record<string, unknown>).name);
				}
			}
		}
		domains = normalizeVerifiedDomainList(candidateNames);
	}

	if (domains.length > 0) {
		verifiedDomainsCache.set(cacheKey, {
			domains,
			sourceEndpoint,
			expiresAtMs: Date.now() + VERIFIED_DOMAINS_CACHE_TTL_MS
		});
	}

	return { domains: [...domains], sourceEndpoint };
}
