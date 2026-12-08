export interface OrderEmailParticipant {
	address: string;
	name: string | null;
}

export interface OrderEmailMessage {
	id: number;
	orderId: number;
	internetMessageId: string;
	graphMessageId: string | null;
	graphConversationId: string;
	sourceMailbox: string;
	subject: string;
	fromName: string | null;
	fromEmail: string;
	toRecipients: OrderEmailParticipant[];
	ccRecipients: OrderEmailParticipant[];
	bodyPreview: string;
	bodyText: string;
	hasAttachments: boolean;
	sentAt: string;
	syncedAt: string;
}

export interface OrderEmailThread {
	threadKey: string;
	conversationId: string;
	subject: string;
	participants: string[];
	messageCount: number;
	latestSentAt: string;
	hasAttachments: boolean;
	messages: OrderEmailMessage[];
}

function escapeRegExp(value: string): string {
	return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function matchesOrderNumberToken(
	text: string | null | undefined,
	orderNumber: string
): boolean {
	const trimmedOrder = orderNumber.trim();
	if (!trimmedOrder || !text) return false;
	const pattern = new RegExp(
		`(?<![A-Za-z0-9-])${escapeRegExp(trimmedOrder)}(?![A-Za-z0-9-])`,
		'i'
	);
	return pattern.test(text);
}

export function normalizeInternetMessageId(
	raw: string | null | undefined,
	fallbackId: string
): string {
	const trimmed = (raw ?? '').trim().toLowerCase();
	if (trimmed) return trimmed;
	return `graph:${fallbackId.trim().toLowerCase()}`;
}

export function normalizeEmailSubjectForGrouping(subject: string): string {
	let current = subject.trim();
	const prefixPattern = /^(?:re|fwd|fw)\s*:\s*/i;
	while (prefixPattern.test(current)) {
		current = current.replace(prefixPattern, '').trim();
	}
	return current;
}

export function splitQuotedEmailBody(rawText: string): {
	latestText: string;
	quotedText: string | null;
} {
	const normalized = rawText.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
	if (!normalized) {
		return { latestText: '', quotedText: null };
	}

	const lines = normalized.split('\n');
	let splitLineIndex: number | null = null;

	for (let i = 0; i < lines.length; i++) {
		const trimmed = lines[i].trim();

		if (
			/^-{2,}\s*Original Message\s*-{2,}$/i.test(trimmed) ||
			/^_{10,}$/.test(trimmed)
		) {
			splitLineIndex = i;
			break;
		}

		if (/^From:\s+.+/i.test(trimmed)) {
			const windowLines = lines.slice(i + 1, i + 5);
			const hasSentOrDate = windowLines.some((line) =>
				/^(?:Sent|Date):\s+.+/i.test(line.trim())
			);
			if (hasSentOrDate) {
				splitLineIndex = i;
				break;
			}
		}

		if (/^On\s+.+\s+wrote:\s*$/i.test(trimmed)) {
			splitLineIndex = i;
			break;
		}

		if (
			/^On\s+\S.+/i.test(trimmed) &&
			i + 1 < lines.length &&
			/wrote:\s*$/i.test(lines[i + 1].trim())
		) {
			splitLineIndex = i;
			break;
		}
	}

	if (splitLineIndex === null) {
		let trailingQuoteStart: number | null = null;
		for (let i = lines.length - 1; i >= 0; i--) {
			const trimmed = lines[i].trim();
			if (!trimmed) continue;
			if (trimmed.startsWith('>')) {
				trailingQuoteStart = i;
			} else {
				break;
			}
		}
		if (trailingQuoteStart !== null && trailingQuoteStart > 0) {
			splitLineIndex = trailingQuoteStart;
		}
	}

	if (splitLineIndex !== null && splitLineIndex > 0) {
		const latestText = lines.slice(0, splitLineIndex).join('\n').trim();
		const quotedText = lines.slice(splitLineIndex).join('\n').trim();
		if (latestText && quotedText) {
			return { latestText, quotedText };
		}
	}

	return { latestText: normalized, quotedText: null };
}

function formatParticipantLabel(name: string | null | undefined, address: string): string {
	const trimmedAddress = address.trim();
	const trimmedName = (name ?? '').trim();
	if (trimmedName && trimmedAddress && trimmedName.toLowerCase() !== trimmedAddress.toLowerCase()) {
		return `${trimmedName} <${trimmedAddress}>`;
	}
	return trimmedName || trimmedAddress;
}

export function groupOrderEmailsIntoThreads(
	messages: readonly OrderEmailMessage[]
): OrderEmailThread[] {
	const buckets = new Map<
		string,
		{
			conversationId: string;
			messages: OrderEmailMessage[];
		}
	>();

	for (const message of messages) {
		const conversationId = message.graphConversationId.trim();
		const normalizedSubject = normalizeEmailSubjectForGrouping(message.subject);
		const threadKey = conversationId
			? `conv:${conversationId}`
			: `subj:${normalizedSubject.toLowerCase() || String(message.id)}`;

		const existing = buckets.get(threadKey);
		if (existing) {
			existing.messages.push(message);
		} else {
			buckets.set(threadKey, {
				conversationId,
				messages: [message]
			});
		}
	}

	const threads: OrderEmailThread[] = [];

	for (const [threadKey, bucket] of buckets.entries()) {
		const sortedMessages = [...bucket.messages].sort((a, b) => {
			const timeA = Date.parse(a.sentAt);
			const timeB = Date.parse(b.sentAt);
			if (Number.isFinite(timeA) && Number.isFinite(timeB) && timeA !== timeB) {
				return timeA - timeB;
			}
			return a.id - b.id;
		});

		let subject = '';
		for (const msg of sortedMessages) {
			const normalized = normalizeEmailSubjectForGrouping(msg.subject);
			if (normalized) {
				subject = normalized;
				break;
			}
		}
		if (!subject) {
			subject = sortedMessages[0]?.subject.trim() || '(No subject)';
		}

		const participants: string[] = [];
		const seenParticipants = new Set<string>();
		const addParticipant = (name: string | null | undefined, address: string) => {
			const addrKey = address.trim().toLowerCase();
			const label = formatParticipantLabel(name, address);
			const key = addrKey || label.toLowerCase();
			if (!key || seenParticipants.has(key)) return;
			seenParticipants.add(key);
			participants.push(label);
		};

		let hasAttachments = false;
		for (const msg of sortedMessages) {
			if (msg.hasAttachments) hasAttachments = true;
			addParticipant(msg.fromName, msg.fromEmail);
			for (const to of msg.toRecipients) {
				addParticipant(to.name, to.address);
			}
			for (const cc of msg.ccRecipients) {
				addParticipant(cc.name, cc.address);
			}
		}

		const latestSentAt =
			sortedMessages[sortedMessages.length - 1]?.sentAt ?? new Date(0).toISOString();

		threads.push({
			threadKey,
			conversationId: bucket.conversationId,
			subject,
			participants,
			messageCount: sortedMessages.length,
			latestSentAt,
			hasAttachments,
			messages: sortedMessages
		});
	}

	threads.sort((a, b) => {
		const timeA = Date.parse(a.latestSentAt);
		const timeB = Date.parse(b.latestSentAt);
		if (Number.isFinite(timeA) && Number.isFinite(timeB) && timeA !== timeB) {
			return timeB - timeA;
		}
		return 0;
	});

	return threads;
}
