export interface OrderErrorToastPayload {
	title: string;
	message: string;
	details: string[];
}

export function normalizeFieldLabel(raw: string): string {
	return raw
		.replace(/\s+/g, ' ')
		.trim()
		.replace(/[\s*:]+$/g, '')
		.replace(/^new customer\s+/i, '')
		.trim();
}

function uniqueNonEmpty(values: Iterable<string>): string[] {
	const result: string[] = [];
	const seen = new Set<string>();
	for (const value of values) {
		const trimmed = value.trim();
		if (!trimmed || seen.has(trimmed)) continue;
		seen.add(trimmed);
		result.push(trimmed);
	}
	return result;
}

function capDetails(items: string[], max = 5): string[] {
	if (items.length <= max) return items;
	return [...items.slice(0, max), `and ${items.length - max} more`];
}

export function buildOrderErrorToastPayload(
	formError: string | null | undefined,
	fieldErrors: Record<string, string> | null | undefined,
	defaultTitle = 'Unable to submit order'
): OrderErrorToastPayload | null {
	const trimmedFormError = typeof formError === 'string' ? formError.trim() : '';
	const fieldMessages = uniqueNonEmpty(fieldErrors ? Object.values(fieldErrors) : []);

	if (!trimmedFormError && fieldMessages.length === 0) {
		return null;
	}

	if (fieldMessages.length === 0) {
		return {
			title: defaultTitle,
			message: trimmedFormError,
			details: []
		};
	}

	if (fieldMessages.length === 1 && (!trimmedFormError || trimmedFormError === fieldMessages[0])) {
		return {
			title: defaultTitle,
			message: fieldMessages[0],
			details: []
		};
	}

	if (trimmedFormError && !fieldMessages.includes(trimmedFormError)) {
		return {
			title: defaultTitle,
			message: trimmedFormError,
			details: capDetails(fieldMessages, 5)
		};
	}

	return {
		title: 'Please fix the highlighted fields',
		message: 'Review the errors below before submitting.',
		details: capDetails(fieldMessages, 5)
	};
}

export function summarizeInvalidFieldLabels(rawLabels: string[]): OrderErrorToastPayload | null {
	const labels: string[] = [];
	const seenLower = new Set<string>();

	for (const raw of rawLabels) {
		const normalized = normalizeFieldLabel(raw);
		if (!normalized) continue;
		const key = normalized.toLowerCase();
		if (seenLower.has(key)) continue;
		seenLower.add(key);
		labels.push(normalized);
	}

	if (labels.length === 0) {
		return null;
	}

	if (labels.length === 1) {
		return {
			title: 'Required field missing or invalid',
			message: `Please check ${labels[0]}.`,
			details: []
		};
	}

	const details =
		labels.length <= 4 ? labels : [...labels.slice(0, 4), `and ${labels.length - 4} more`];

	return {
		title: 'Required fields missing or invalid',
		message: 'Please complete the highlighted fields before submitting.',
		details
	};
}
