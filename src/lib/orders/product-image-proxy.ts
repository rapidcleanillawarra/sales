export const PRODUCT_IMAGE_PROXY_PATH = '/api/product-image';

export const DEFAULT_ALLOWED_PRODUCT_IMAGE_HOSTS = [
	'www.rapidsupplies.com.au',
	'rapidsupplies.com.au'
] as const;

export const ALLOWED_PRODUCT_IMAGE_PATH_PREFIX = '/assets/';
export const MAX_PRODUCT_IMAGE_URL_LENGTH = 500;
export const MAX_PRODUCT_IMAGE_BYTES = 2 * 1024 * 1024;

export const ALLOWED_PRODUCT_IMAGE_MIME_TYPES = new Set([
	'image/png',
	'image/jpeg',
	'image/webp',
	'image/gif',
	'image/avif'
]);

const CANONICAL_HOST_MAP: Readonly<Record<string, string>> = {
	'rapidsupplies.com.au': 'www.rapidsupplies.com.au'
};

const ENCODED_OR_LITERAL_TRAVERSAL_PATTERN = /(?:%2e|%2f|%5c|\\)/i;

function buildAllowedHostSet(extraAllowedHosts?: readonly string[]): Set<string> {
	const allowed = new Set<string>(DEFAULT_ALLOWED_PRODUCT_IMAGE_HOSTS);
	if (!extraAllowedHosts) {
		return allowed;
	}

	for (const rawHost of extraAllowedHosts) {
		if (typeof rawHost !== 'string') continue;
		const normalized = rawHost.trim().toLowerCase();
		if (!normalized || /[/:\s]/.test(normalized)) continue;
		allowed.add(normalized);
	}

	return allowed;
}

function extractRawPathBeforeQueryOrHash(rawUrl: string): string {
	const schemeEnd = rawUrl.indexOf('://');
	if (schemeEnd === -1) return '';
	const pathStart = rawUrl.indexOf('/', schemeEnd + 3);
	if (pathStart === -1) return '';
	const rest = rawUrl.slice(pathStart);
	const queryIdx = rest.indexOf('?');
	const hashIdx = rest.indexOf('#');
	let endIdx = rest.length;
	if (queryIdx !== -1 && queryIdx < endIdx) endIdx = queryIdx;
	if (hashIdx !== -1 && hashIdx < endIdx) endIdx = hashIdx;
	return rest.slice(0, endIdx);
}

export function normalizeAllowedProductImageUrl(
	rawUrl: string | null | undefined,
	extraAllowedHosts?: readonly string[]
): string | null {
	if (typeof rawUrl !== 'string') return null;
	const trimmed = rawUrl.trim();
	if (!trimmed || trimmed.length > MAX_PRODUCT_IMAGE_URL_LENGTH) return null;

	let parsed: URL;
	try {
		parsed = new URL(trimmed);
	} catch {
		return null;
	}

	if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
		return null;
	}
	if (parsed.username || parsed.password || parsed.port) {
		return null;
	}

	const hostname = parsed.hostname.toLowerCase();
	const allowedHosts = buildAllowedHostSet(extraAllowedHosts);
	if (!allowedHosts.has(hostname)) {
		return null;
	}

	const rawPath = extractRawPathBeforeQueryOrHash(trimmed);
	if (
		rawPath.includes('..') ||
		ENCODED_OR_LITERAL_TRAVERSAL_PATTERN.test(rawPath) ||
		ENCODED_OR_LITERAL_TRAVERSAL_PATTERN.test(parsed.pathname)
	) {
		return null;
	}

	if (
		!parsed.pathname.startsWith(ALLOWED_PRODUCT_IMAGE_PATH_PREFIX) ||
		parsed.pathname.length <= ALLOWED_PRODUCT_IMAGE_PATH_PREFIX.length
	) {
		return null;
	}

	parsed.protocol = 'https:';
	parsed.hostname = CANONICAL_HOST_MAP[hostname] ?? hostname;
	parsed.hash = '';

	return parsed.toString();
}

export function normalizeProductImageMimeType(rawContentType: string | null | undefined): string | null {
	if (typeof rawContentType !== 'string') return null;
	const base = rawContentType.split(';', 1)[0]?.trim().toLowerCase() ?? '';
	if (!base) return null;
	const normalized = base === 'image/jpg' ? 'image/jpeg' : base;
	return ALLOWED_PRODUCT_IMAGE_MIME_TYPES.has(normalized) ? normalized : null;
}

export function resolveDisplayProductImageUrl(
	rawUrl: string | null | undefined,
	options?: { origin?: string }
): string | null {
	if (typeof rawUrl !== 'string') return null;
	const trimmed = rawUrl.trim();
	if (!trimmed) return null;

	if (
		trimmed.startsWith('blob:') ||
		trimmed.startsWith('data:') ||
		(trimmed.startsWith('/') && !trimmed.startsWith('//'))
	) {
		return trimmed;
	}

	const normalizedAllowed = normalizeAllowedProductImageUrl(trimmed);
	if (normalizedAllowed) {
		const originPrefix = options?.origin ? options.origin.replace(/\/+$/, '') : '';
		return `${originPrefix}${PRODUCT_IMAGE_PROXY_PATH}?url=${encodeURIComponent(normalizedAllowed)}`;
	}

	if (/^https?:\/\//i.test(trimmed) && trimmed.length <= 1000) {
		return trimmed;
	}

	return null;
}
