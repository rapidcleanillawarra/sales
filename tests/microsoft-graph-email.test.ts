import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import {
	acquireGraphAccessToken,
	clearGraphTokenCache,
	clearGraphVerifiedDomainsCache,
	EmailSendError,
	fetchGraphTenantVerifiedDomains,
	filterGraphMailboxMessagesBySubject,
	listGraphConversationMessages,
	listGraphRecentMailboxMessages,
	searchGraphMailboxMessages,
	sendGraphEmail,
	type EmailConfig
} from '../src/lib/server/microsoft-graph-email.ts';

function makeConfig(overrides: Partial<EmailConfig> = {}): EmailConfig {
	return {
		tenantId: 'tenant-123',
		clientId: 'client-456',
		clientSecret: 'secret-789',
		senderEmail: 'sales@example.com.au',
		defaultReplyTo: 'support@example.com.au',
		isConfigured: true,
		...overrides
	};
}

interface RecordedRequest {
	url: string;
	method: string;
	headers: Record<string, string>;
	body: string;
}

function createMockFetch(
	handler: (req: RecordedRequest, index: number) => Response | Promise<Response>
): {
	fetch: typeof fetch;
	requests: RecordedRequest[];
} {
	const requests: RecordedRequest[] = [];
	const mockFetch: typeof fetch = async (input, init) => {
		const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
		const headersObj: Record<string, string> = {};
		if (init?.headers) {
			const h = new Headers(init.headers);
			h.forEach((value, key) => {
				headersObj[key.toLowerCase()] = value;
			});
		}
		const recorded: RecordedRequest = {
			url,
			method: init?.method ?? 'GET',
			headers: headersObj,
			body: typeof init?.body === 'string' ? init.body : ''
		};
		requests.push(recorded);
		return handler(recorded, requests.length - 1);
	};
	return { fetch: mockFetch, requests };
}

function tokenResponse(accessToken = 'token-abc', expiresIn = 3600): Response {
	return new Response(
		JSON.stringify({
			token_type: 'Bearer',
			expires_in: expiresIn,
			access_token: accessToken
		}),
		{
			status: 200,
			headers: { 'Content-Type': 'application/json' }
		}
	);
}

describe('microsoft-graph-email', () => {
	beforeEach(() => {
		clearGraphTokenCache();
		clearGraphVerifiedDomainsCache();
	});

	it('acquires an Entra client credentials token and reuses cache across sends', async () => {
		let tokenCalls = 0;
		const { fetch, requests } = createMockFetch((req) => {
			if (req.url.includes('/oauth2/v2.0/token')) {
				tokenCalls++;
				return tokenResponse('cached-token-1', 3600);
			}
			return new Response(null, {
				status: 202,
				headers: { 'request-id': `req-${requests.length}` }
			});
		});

		const config = makeConfig();

		const first = await sendGraphEmail(
			{ to: 'alice@example.com', subject: 'First', text: 'Hello 1' },
			config,
			{ fetch }
		);
		const second = await sendGraphEmail(
			{ to: 'bob@example.com', subject: 'Second', text: 'Hello 2' },
			config,
			{ fetch }
		);

		assert.equal(tokenCalls, 1);
		assert.equal(requests.length, 3);

		const tokenReq = requests[0];
		assert.equal(
			tokenReq.url,
			'https://login.microsoftonline.com/tenant-123/oauth2/v2.0/token'
		);
		assert.equal(tokenReq.headers['content-type'], 'application/x-www-form-urlencoded');
		assert.equal('origin' in tokenReq.headers, false);
		const params = new URLSearchParams(tokenReq.body);
		assert.equal(params.get('grant_type'), 'client_credentials');
		assert.equal(params.get('client_id'), 'client-456');
		assert.equal(params.get('client_secret'), 'secret-789');
		assert.equal(params.get('scope'), 'https://graph.microsoft.com/.default');

		assert.equal(requests[1].headers['authorization'], 'Bearer cached-token-1');
		assert.equal(requests[2].headers['authorization'], 'Bearer cached-token-1');
		assert.equal(first.requestId, 'req-2');
		assert.equal(second.requestId, 'req-3');
	});

	it('refreshes cached token when expires_in falls within the 60s safety buffer', async () => {
		let tokenCounter = 0;
		const { fetch, requests } = createMockFetch(() => {
			tokenCounter++;
			return tokenResponse(`token-${tokenCounter}`, 30);
		});

		const config = makeConfig();
		const t1 = await acquireGraphAccessToken(config, { fetch });
		const t2 = await acquireGraphAccessToken(config, { fetch });

		assert.equal(t1, 'token-1');
		assert.equal(t2, 'token-2');
		assert.equal(requests.length, 2);
	});

	it('invalidates cached token on 401 and retries once with a fresh token', async () => {
		let tokenCounter = 0;
		let sendAttempts = 0;
		const { fetch } = createMockFetch((req) => {
			if (req.url.includes('/oauth2/v2.0/token')) {
				tokenCounter++;
				return tokenResponse(`token-${tokenCounter}`, 3600);
			}
			sendAttempts++;
			if (sendAttempts === 1) {
				assert.equal(req.headers['authorization'], 'Bearer token-1');
				return new Response(
					JSON.stringify({
						error: { code: 'InvalidAuthenticationToken', message: 'Token revoked' }
					}),
					{ status: 401, headers: { 'Content-Type': 'application/json' } }
				);
			}
			assert.equal(req.headers['authorization'], 'Bearer token-2');
			return new Response(null, { status: 202, headers: { 'request-id': 'retried-ok' } });
		});

		const result = await sendGraphEmail(
			{ to: 'user@example.com', subject: 'Retry test', text: 'Body' },
			makeConfig(),
			{ fetch }
		);

		assert.equal(tokenCounter, 2);
		assert.equal(sendAttempts, 2);
		assert.equal(result.requestId, 'retried-ok');
	});

	it('serializes full Graph payload, replyTo variants, saveToSentItems, and from override', async () => {
		const { fetch, requests } = createMockFetch((req) => {
			if (req.url.includes('/oauth2/v2.0/token')) {
				return tokenResponse('tok', 3600);
			}
			return new Response(null, {
				status: 202,
				headers: { 'request-id': 'req-full-1' }
			});
		});

		const config = makeConfig({ defaultReplyTo: 'default-reply@example.com.au' });

		// 1. Default replyTo, HTML preferred over text, default saveToSentItems: true, cc/bcc, importance
		const res1 = await sendGraphEmail(
			{
				to: ['one@example.com', { address: 'two@example.com', name: 'Two User' }],
				cc: { address: 'cc@example.com', name: 'CC User' },
				bcc: 'bcc@example.com',
				subject: 'Order #1001',
				html: '<p>Hello</p>',
				text: 'Hello plain',
				importance: 'high'
			},
			config,
			{ fetch }
		);

		const sendReq1 = requests[1];
		assert.equal(
			sendReq1.url,
			'https://graph.microsoft.com/v1.0/users/sales%40example.com.au/sendMail'
		);
		const body1 = JSON.parse(sendReq1.body);
		assert.equal(body1.saveToSentItems, true);
		assert.deepEqual(body1.message.body, { contentType: 'HTML', content: '<p>Hello</p>' });
		assert.deepEqual(body1.message.toRecipients, [
			{ emailAddress: { address: 'one@example.com' } },
			{ emailAddress: { address: 'two@example.com', name: 'Two User' } }
		]);
		assert.deepEqual(body1.message.ccRecipients, [
			{ emailAddress: { address: 'cc@example.com', name: 'CC User' } }
		]);
		assert.deepEqual(body1.message.bccRecipients, [
			{ emailAddress: { address: 'bcc@example.com' } }
		]);
		assert.deepEqual(body1.message.replyTo, [
			{ emailAddress: { address: 'default-reply@example.com.au' } }
		]);
		assert.equal(body1.message.importance, 'high');
		assert.equal(res1.from, 'sales@example.com.au');
		assert.deepEqual(res1.to, ['one@example.com', 'two@example.com']);
		assert.deepEqual(res1.cc, ['cc@example.com']);
		assert.deepEqual(res1.bcc, ['bcc@example.com']);
		assert.equal(res1.saveToSentItems, true);
		assert.equal(res1.requestId, 'req-full-1');

		// 2. Per-call from override, explicit replyTo override, text-only, saveToSentItems: false
		const res2 = await sendGraphEmail(
			{
				from: 'noreply+billing@example.com.au',
				to: 'cust@example.com',
				replyTo: { address: 'billing@example.com.au', name: 'Billing' },
				subject: 'Plain Receipt',
				text: 'Receipt text',
				saveToSentItems: false
			},
			config,
			{ fetch }
		);

		const sendReq2 = requests[2];
		assert.equal(
			sendReq2.url,
			'https://graph.microsoft.com/v1.0/users/noreply%2Bbilling%40example.com.au/sendMail'
		);
		const body2 = JSON.parse(sendReq2.body);
		assert.equal(body2.saveToSentItems, false);
		assert.deepEqual(body2.message.body, { contentType: 'Text', content: 'Receipt text' });
		assert.deepEqual(body2.message.replyTo, [
			{ emailAddress: { address: 'billing@example.com.au', name: 'Billing' } }
		]);
		assert.equal(res2.from, 'noreply+billing@example.com.au');
		assert.equal(res2.saveToSentItems, false);

		// 3. replyTo: null suppresses defaultReplyTo
		await sendGraphEmail(
			{
				to: 'cust@example.com',
				replyTo: null,
				subject: 'No reply-to',
				text: 'Body'
			},
			config,
			{ fetch }
		);

		const body3 = JSON.parse(requests[3].body);
		assert.equal('replyTo' in body3.message, false);
	});

	it('encodes Uint8Array, ArrayBuffer, base64, inline CID attachments and enforces 3 MB limit', async () => {
		const { fetch, requests } = createMockFetch((req) => {
			if (req.url.includes('/oauth2/v2.0/token')) {
				return tokenResponse('tok', 3600);
			}
			return new Response(null, { status: 202 });
		});

		const bytes = new Uint8Array([72, 101, 108, 108, 111]); // "Hello" -> SGVsbG8=
		const buffer = new Uint8Array([87, 111, 114, 108, 100]).buffer; // "World" -> V29ybGQ=

		await sendGraphEmail(
			{
				to: 'user@example.com',
				subject: 'With attachments',
				html: '<img src="cid:logo-1" />',
				attachments: [
					{ name: 'hello.txt', contentType: 'text/plain', content: bytes },
					{ name: 'world.bin', contentType: 'application/octet-stream', content: buffer },
					{
						name: 'logo.png',
						contentType: 'image/png',
						content: 'iVBORw0KGgo=',
						isInline: true,
						contentId: 'logo-1'
					}
				]
			},
			makeConfig(),
			{ fetch }
		);

		const body = JSON.parse(requests[1].body);
		assert.deepEqual(body.message.attachments, [
			{
				'@odata.type': '#microsoft.graph.fileAttachment',
				name: 'hello.txt',
				contentType: 'text/plain',
				contentBytes: 'SGVsbG8='
			},
			{
				'@odata.type': '#microsoft.graph.fileAttachment',
				name: 'world.bin',
				contentType: 'application/octet-stream',
				contentBytes: 'V29ybGQ='
			},
			{
				'@odata.type': '#microsoft.graph.fileAttachment',
				name: 'logo.png',
				contentType: 'image/png',
				contentBytes: 'iVBORw0KGgo=',
				isInline: true,
				contentId: 'logo-1'
			}
		]);

		const oversized = new Uint8Array(3 * 1024 * 1024 + 1);
		await assert.rejects(
			() =>
				sendGraphEmail(
					{
						to: 'user@example.com',
						subject: 'Too big',
						text: 'Body',
						attachments: [
							{ name: 'big.bin', contentType: 'application/octet-stream', content: oversized }
						]
					},
					makeConfig(),
					{ fetch }
				),
			(err: unknown) =>
				err instanceof EmailSendError &&
				err.stage === 'validation' &&
				err.message.includes('3 MB')
		);
	});

	it('throws validation and config EmailSendError on invalid inputs', async () => {
		const { fetch } = createMockFetch(() => new Response(null, { status: 202 }));
		const config = makeConfig();

		await assert.rejects(
			() =>
				sendGraphEmail(
					{ to: [], subject: 'Hi', text: 'Body' },
					config,
					{ fetch }
				),
			(err: unknown) => err instanceof EmailSendError && err.stage === 'validation'
		);

		await assert.rejects(
			() =>
				sendGraphEmail(
					{ to: 'not-an-email', subject: 'Hi', text: 'Body' },
					config,
					{ fetch }
				),
			(err: unknown) => err instanceof EmailSendError && err.stage === 'validation'
		);

		await assert.rejects(
			() =>
				sendGraphEmail(
					{ to: 'a@b.com', subject: '   ', text: 'Body' },
					config,
					{ fetch }
				),
			(err: unknown) => err instanceof EmailSendError && err.stage === 'validation'
		);

		await assert.rejects(
			() =>
				sendGraphEmail(
					{ to: 'a@b.com', subject: 'Hi' },
					config,
					{ fetch }
				),
			(err: unknown) => err instanceof EmailSendError && err.stage === 'validation'
		);

		await assert.rejects(
			() =>
				sendGraphEmail(
					{ to: 'a@b.com', subject: 'Hi', text: 'Body' },
					makeConfig({ clientSecret: '' }),
					{ fetch }
				),
			(err: unknown) =>
				err instanceof EmailSendError &&
				err.stage === 'config' &&
				err.message.includes('MS_ENTRA_CLIENT_SECRET')
		);

		await assert.rejects(
			() =>
				sendGraphEmail(
					{ to: 'a@b.com', subject: 'Hi', text: 'Body' },
					makeConfig({ senderEmail: '' }),
					{ fetch }
				),
			(err: unknown) =>
				err instanceof EmailSendError &&
				err.stage === 'config' &&
				err.message.includes('Email Settings')
		);
	});

	it('respects defaultSaveToSentItems and allows from override when senderEmail is blank', async () => {
		const { fetch, requests } = createMockFetch((req) => {
			if (req.url.includes('/oauth2/v2.0/token')) {
				return tokenResponse('tok', 3600);
			}
			return new Response(null, { status: 202, headers: { 'request-id': 'ok-1' } });
		});

		const configNoDefaultSender = makeConfig({
			senderEmail: '',
			defaultSaveToSentItems: false
		});

		const res1 = await sendGraphEmail(
			{
				from: 'override@example.com.au',
				to: 'user@example.com',
				subject: 'Override without default',
				text: 'Body'
			},
			configNoDefaultSender,
			{ fetch }
		);

		assert.equal(
			requests[1].url,
			'https://graph.microsoft.com/v1.0/users/override%40example.com.au/sendMail'
		);
		assert.equal(JSON.parse(requests[1].body).saveToSentItems, false);
		assert.equal(res1.from, 'override@example.com.au');
		assert.equal(res1.saveToSentItems, false);

		const res2 = await sendGraphEmail(
			{
				from: 'override@example.com.au',
				to: 'user@example.com',
				subject: 'Explicit saveToSentItems override',
				text: 'Body',
				saveToSentItems: true
			},
			configNoDefaultSender,
			{ fetch }
		);

		assert.equal(JSON.parse(requests[2].body).saveToSentItems, true);
		assert.equal(res2.saveToSentItems, true);
	});

	it('parses Entra auth errors and Microsoft Graph sendMail errors with Retry-After', async () => {
		const authFailFetch = createMockFetch(() =>
			new Response(
				JSON.stringify({
					error: 'invalid_client',
					error_description: 'AADSTS7000215: Invalid client secret provided.'
				}),
				{ status: 401, headers: { 'Content-Type': 'application/json' } }
			)
		);

		await assert.rejects(
			() =>
				sendGraphEmail(
					{ to: 'user@example.com', subject: 'Hi', text: 'Body' },
					makeConfig(),
					{ fetch: authFailFetch.fetch }
				),
			(err: unknown) =>
				err instanceof EmailSendError &&
				err.stage === 'auth' &&
				err.status === 401 &&
				err.graphErrorCode === 'invalid_client' &&
				err.message.includes('AADSTS7000215')
		);

		const throttledFetch = createMockFetch((req) => {
			if (req.url.includes('/oauth2/v2.0/token')) {
				return tokenResponse('tok', 3600);
			}
			return new Response(
				JSON.stringify({
					error: {
						code: 'ErrorExceededMessageLimit',
						message: 'Rate limit exceeded'
					}
				}),
				{
					status: 429,
					headers: {
						'Content-Type': 'application/json',
						'Retry-After': '120'
					}
				}
			);
		});

		await assert.rejects(
			() =>
				sendGraphEmail(
					{ to: 'user@example.com', subject: 'Hi', text: 'Body' },
					makeConfig(),
					{ fetch: throttledFetch.fetch }
				),
			(err: unknown) =>
				err instanceof EmailSendError &&
				err.stage === 'send' &&
				err.status === 429 &&
				err.graphErrorCode === 'ErrorExceededMessageLimit' &&
				err.retryAfterSeconds === 120 &&
				err.message.includes('Rate limit exceeded')
		);
	});

	it('searches mailbox messages with Prefer text header, excludes drafts, and avoids $filter/$orderby with $search', async () => {
		const { fetch, requests } = createMockFetch((req) => {
			if (req.url.includes('/oauth2/v2.0/token')) {
				return tokenResponse('read-token-1', 3600);
			}
			return new Response(
				JSON.stringify({
					value: [
						{
							id: 'msg-1',
							conversationId: 'conv-1',
							conversationIndex: 'AQH///8=',
							internetMessageId: '<id1@example.com>',
							subject: 'For Review: SO-00042',
							from: { emailAddress: { address: 'orders@example.com', name: 'Orders' } },
							toRecipients: [{ emailAddress: { address: 'rep@example.com', name: 'Rep' } }],
							ccRecipients: [],
							bodyPreview: 'Preview 1',
							body: { contentType: 'text', content: 'Body 1' },
							hasAttachments: true,
							isDraft: false,
							webLink: 'https://outlook.office365.com/owa/?ItemID=msg-1',
							sentDateTime: '2026-12-08T08:00:00Z'
						},
						{
							id: 'draft-1',
							conversationId: 'conv-1',
							internetMessageId: '<draft@example.com>',
							subject: 'Draft SO-00042',
							isDraft: true
						}
					]
				}),
				{ status: 200, headers: { 'Content-Type': 'application/json' } }
			);
		});

		const messages = await searchGraphMailboxMessages('orders@example.com', 'SO-00042', makeConfig(), {
			fetch,
			top: 25
		});

		assert.equal(messages.length, 1);
		assert.equal(messages[0].id, 'msg-1');
		assert.equal(messages[0].bodyText, 'Body 1');
		assert.equal(messages[0].conversationIndex, 'AQH///8=');
		assert.equal(messages[0].webLink, 'https://outlook.office365.com/owa/?ItemID=msg-1');
		assert.equal(messages[0].hasAttachments, true);
		assert.equal(messages[0].from?.address, 'orders@example.com');

		const graphReq = requests[1];
		assert.equal(graphReq.method, 'GET');
		assert.equal(graphReq.headers.prefer, 'outlook.body-content-type="text"');
		const parsedUrl = new URL(graphReq.url);
		assert.equal(parsedUrl.searchParams.get('$search'), '"SO-00042"');
		assert.equal(parsedUrl.searchParams.get('$top'), '25');
		assert.ok((parsedUrl.searchParams.get('$select') ?? '').includes('webLink'));
		assert.ok((parsedUrl.searchParams.get('$select') ?? '').includes('conversationIndex'));
		assert.equal(parsedUrl.searchParams.has('$filter'), false);
		assert.equal(parsedUrl.searchParams.has('$orderby'), false);
	});

	it('lists conversation messages escaping quotes, retries once on 401, and surfaces 403 errors', async () => {
		let mailCalls = 0;
		const { fetch, requests } = createMockFetch((req) => {
			if (req.url.includes('/oauth2/v2.0/token')) {
				return tokenResponse(`tok-${requests.length}`, 3600);
			}
			mailCalls++;
			if (mailCalls === 1) {
				return new Response(JSON.stringify({ error: { code: 'InvalidAuthenticationToken' } }), {
					status: 401,
					headers: { 'Content-Type': 'application/json' }
				});
			}
			return new Response(
				JSON.stringify({
					value: [
						{
							id: 'msg-2',
							conversationId: "conv'1",
							internetMessageId: '<id2@example.com>',
							subject: 'Re: For Review: SO-00042',
							from: { emailAddress: { address: 'rep@example.com' } },
							toRecipients: [{ emailAddress: { address: 'orders@example.com' } }],
							ccRecipients: [],
							bodyPreview: 'Reply preview',
							body: { contentType: 'text', content: 'Reply body' },
							hasAttachments: false,
							isDraft: false,
							receivedDateTime: '2026-12-08T09:00:00Z'
						}
					]
				}),
				{ status: 200, headers: { 'Content-Type': 'application/json' } }
			);
		});

		const messages = await listGraphConversationMessages(
			'sales@example.com',
			"conv'1",
			makeConfig(),
			{ fetch }
		);

		assert.equal(messages.length, 1);
		assert.equal(messages[0].id, 'msg-2');
		assert.equal(messages[0].sentAt, '2026-12-08T09:00:00Z');
		const listUrl = new URL(requests[requests.length - 1].url);
		assert.equal(listUrl.searchParams.get('$filter'), "conversationId eq 'conv''1'");
		assert.equal(listUrl.searchParams.has('$orderby'), false);

		const deniedFetch = createMockFetch((req) => {
			if (req.url.includes('/oauth2/v2.0/token')) {
				return tokenResponse('tok-ok', 3600);
			}
			return new Response(
				JSON.stringify({
					error: { code: 'ErrorAccessDenied', message: 'Access is denied.' }
				}),
				{ status: 403, headers: { 'Content-Type': 'application/json' } }
			);
		});

		await assert.rejects(
			() =>
				listGraphConversationMessages('sales@example.com', 'conv-1', makeConfig(), {
					fetch: deniedFetch.fetch
				}),
			(err: unknown) =>
				err instanceof EmailSendError &&
				err.status === 403 &&
				err.graphErrorCode === 'ErrorAccessDenied'
		);
	});

	it('filters mailbox messages by subject without $orderby, escapes quotes, and skips drafts', async () => {
		const { fetch, requests } = createMockFetch((req) => {
			if (req.url.includes('/oauth2/v2.0/token')) {
				return tokenResponse('filter-tok', 3600);
			}
			return new Response(
				JSON.stringify({
					value: [
						{
							id: 'msg-10',
							conversationId: 'conv-10',
							conversationIndex: 'AQH///8=',
							internetMessageId: '<id10@example.com>',
							subject: 'Quote Ready: SO-00009 — Acme',
							from: { emailAddress: { address: 'manager@example.com', name: 'Manager' } },
							toRecipients: [{ emailAddress: { address: 'rep@example.com' } }],
							ccRecipients: [],
							bodyPreview: 'Quote ready preview',
							body: { contentType: 'text', content: 'Quote ready body' },
							hasAttachments: false,
							isDraft: false,
							webLink: 'https://outlook.office365.com/owa/?ItemID=msg-10',
							sentDateTime: '2026-12-08T13:03:22Z'
						},
						{
							id: 'draft-10',
							conversationId: 'conv-10',
							internetMessageId: '<draft10@example.com>',
							subject: 'Quote Ready: SO-00009 — Acme',
							isDraft: true
						}
					]
				}),
				{ status: 200, headers: { 'Content-Type': 'application/json' } }
			);
		});

		const messages = await filterGraphMailboxMessagesBySubject(
			'manager@example.com',
			"SO-'00009",
			makeConfig(),
			{ fetch, top: 30 }
		);

		assert.equal(messages.length, 1);
		assert.equal(messages[0].id, 'msg-10');
		assert.equal(messages[0].webLink, 'https://outlook.office365.com/owa/?ItemID=msg-10');
		assert.equal(messages[0].conversationIndex, 'AQH///8=');

		const req = requests[1];
		assert.equal(req.headers.prefer, 'outlook.body-content-type="text"');
		const url = new URL(req.url);
		assert.equal(url.searchParams.get('$filter'), "contains(subject,'SO-''00009')");
		assert.equal(url.searchParams.get('$top'), '30');
		assert.equal(url.searchParams.has('$orderby'), false);
	});

	it('discovers verified domains via /domains, filters unverified entries, and caches results', async () => {
		let domainCalls = 0;
		const { fetch } = createMockFetch((req) => {
			if (req.url.includes('/oauth2/v2.0/token')) {
				return tokenResponse('domains-tok', 3600);
			}
			if (req.url.includes('/v1.0/domains')) {
				domainCalls++;
				return new Response(
					JSON.stringify({
						value: [
							{ id: 'RapidCleanIllawarra.com.au', isVerified: true },
							{ id: 'cleantrade.com.au', isVerified: true },
							{ id: 'pending.example.com', isVerified: false },
							{ id: 'cleantrade.com.au', isVerified: true }
						]
					}),
					{ status: 200, headers: { 'Content-Type': 'application/json' } }
				);
			}
			return new Response('Unexpected URL', { status: 500 });
		});

		const config = makeConfig();
		const first = await fetchGraphTenantVerifiedDomains(config, { fetch });
		assert.deepEqual(first, {
			domains: ['rapidcleanillawarra.com.au', 'cleantrade.com.au'],
			sourceEndpoint: 'domains'
		});

		const second = await fetchGraphTenantVerifiedDomains(config, { fetch });
		assert.deepEqual(second, first);
		assert.equal(domainCalls, 1);
	});

	it('falls back from /domains 403 to /organization verifiedDomains', async () => {
		const { fetch, requests } = createMockFetch((req) => {
			if (req.url.includes('/oauth2/v2.0/token')) {
				return tokenResponse('org-tok', 3600);
			}
			if (req.url.includes('/v1.0/domains')) {
				return new Response(
					JSON.stringify({
						error: {
							code: 'Authorization_RequestDenied',
							message: 'Insufficient privileges to complete the operation.'
						}
					}),
					{ status: 403, headers: { 'Content-Type': 'application/json' } }
				);
			}
			if (req.url.includes('/v1.0/organization')) {
				return new Response(
					JSON.stringify({
						value: [
							{
								verifiedDomains: [
									{ name: 'rapidcleanillawarra.com.au', isDefault: true },
									{ name: 'CleanTrade.com.au', isDefault: false }
								]
							}
						]
					}),
					{ status: 200, headers: { 'Content-Type': 'application/json' } }
				);
			}
			return new Response('Unexpected URL', { status: 500 });
		});

		const result = await fetchGraphTenantVerifiedDomains(makeConfig(), { fetch });
		assert.deepEqual(result, {
			domains: ['rapidcleanillawarra.com.au', 'cleantrade.com.au'],
			sourceEndpoint: 'organization'
		});
		assert.equal(requests.some((r) => r.url.includes('/v1.0/domains')), true);
		assert.equal(requests.some((r) => r.url.includes('/v1.0/organization')), true);
	});

	it('throws EmailSendError 403 when both /domains and /organization are denied', async () => {
		const { fetch } = createMockFetch((req) => {
			if (req.url.includes('/oauth2/v2.0/token')) {
				return tokenResponse('denied-tok', 3600);
			}
			return new Response(
				JSON.stringify({
					error: {
						code: 'Authorization_RequestDenied',
						message: 'Insufficient privileges to complete the operation.'
					}
				}),
				{ status: 403, headers: { 'Content-Type': 'application/json' } }
			);
		});

		await assert.rejects(
			() => fetchGraphTenantVerifiedDomains(makeConfig(), { fetch }),
			(err: unknown) => err instanceof EmailSendError && err.status === 403
		);
	});
});

describe('listGraphRecentMailboxMessages', () => {
	beforeEach(() => {
		clearGraphTokenCache();
	});

	it('queries receivedDateTime filter ordered descending and filters out drafts', async () => {
		const { fetch, requests } = createMockFetch((req) => {
			if (req.url.includes('/oauth2/v2.0/token')) {
				return tokenResponse('recent-tok', 3600);
			}
			return new Response(
				JSON.stringify({
					value: [
						{
							id: 'msg-1',
							conversationId: 'conv-1',
							internetMessageId: '<msg-1@example.com>',
							subject: 'Re: Quote QO-000123',
							from: { emailAddress: { address: 'buyer@client.com', name: 'Buyer' } },
							toRecipients: [],
							ccRecipients: [],
							bodyPreview: 'Approved',
							body: { contentType: 'text', content: 'Approved' },
							hasAttachments: false,
							isDraft: false,
							receivedDateTime: '2026-12-16T08:05:00.000Z'
						},
						{
							id: 'msg-draft',
							conversationId: 'conv-2',
							internetMessageId: '<draft@example.com>',
							subject: 'Draft reply',
							isDraft: true,
							receivedDateTime: '2026-12-16T08:06:00.000Z'
						}
					]
				}),
				{ status: 200, headers: { 'Content-Type': 'application/json' } }
			);
		});

		const msgs = await listGraphRecentMailboxMessages(
			'orders@rapidcleanillawarra.com.au',
			'2026-12-16T08:00:00.000Z',
			makeConfig(),
			{ fetch, top: 25 }
		);

		assert.equal(msgs.length, 1);
		assert.equal(msgs[0].id, 'msg-1');
		assert.equal(msgs[0].subject, 'Re: Quote QO-000123');

		const mailReq = requests[1];
		const parsedUrl = new URL(mailReq.url);
		assert.equal(
			parsedUrl.pathname,
			'/v1.0/users/orders%40rapidcleanillawarra.com.au/messages'
		);
		assert.equal(parsedUrl.searchParams.get('$filter'), 'receivedDateTime ge 2026-12-16T08:00:00.000Z');
		assert.equal(parsedUrl.searchParams.get('$orderby'), 'receivedDateTime desc');
		assert.equal(parsedUrl.searchParams.get('$top'), '25');
	});

	it('rejects invalid sinceIso timestamps with validation error', async () => {
		const { fetch } = createMockFetch(() => tokenResponse('tok', 3600));
		await assert.rejects(
			() =>
				listGraphRecentMailboxMessages(
					'orders@rapidcleanillawarra.com.au',
					'not-a-date',
					makeConfig(),
					{ fetch }
				),
			(err: unknown) => err instanceof EmailSendError && err.stage === 'validation'
		);
	});
});
