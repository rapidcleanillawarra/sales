import {
	MAX_PRODUCT_IMAGE_BYTES,
	PRODUCT_IMAGE_PROXY_PATH,
	normalizeAllowedProductImageUrl,
	normalizeProductImageMimeType
} from '#lib/orders/product-image-proxy.ts';

export const PRODUCT_IMAGE_CACHE_CONTROL =
	'public, max-age=86400, s-maxage=604800, stale-while-revalidate=86400';
export const PRODUCT_IMAGE_CDN_CACHE_CONTROL = 'public, max-age=604800, stale-while-revalidate=86400';
export const PRODUCT_IMAGE_FETCH_TIMEOUT_MS = 6000;
export const MAX_PRODUCT_IMAGE_REDIRECTS = 2;

const REDIRECT_STATUS_CODES = new Set([301, 302, 303, 307, 308]);
const UPSTREAM_ACCEPT_HEADER = 'image/webp,image/png,image/jpeg,image/gif,image/avif,*/*;q=0.5';

export interface ProductImageCacheLike {
	match(request: Request): Promise<Response | undefined>;
	put(request: Request, response: Response): Promise<void>;
}

export interface HandleProductImageProxyParams {
	requestUrl: URL;
	requestHeaders: Headers;
	fetchImpl?: typeof fetch;
	cache?: ProductImageCacheLike | null;
	extraAllowedHosts?: readonly string[];
	timeoutMs?: number;
	maxBytes?: number;
}

export function resolveExtraAllowedProductImageHosts(maropostApiUrl?: string | null): string[] {
	if (typeof maropostApiUrl !== 'string') return [];
	const trimmed = maropostApiUrl.trim();
	if (!trimmed) return [];

	try {
		const parsed = new URL(trimmed);
		if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
			return [];
		}
		const hostname = parsed.hostname.toLowerCase();
		return hostname ? [hostname] : [];
	} catch {
		return [];
	}
}

function buildErrorResponse(status: number, message: string): Response {
	return new Response(message, {
		status,
		headers: {
			'Content-Type': 'text/plain; charset=utf-8',
			'Cache-Control': 'no-store',
			'Cross-Origin-Resource-Policy': 'cross-origin',
			'X-Content-Type-Options': 'nosniff'
		}
	});
}

function stripWeakEtagPrefix(tag: string): string {
	return tag.startsWith('W/') || tag.startsWith('w/') ? tag.slice(2).trim() : tag.trim();
}

function matchesIfNoneMatch(ifNoneMatch: string | null, etag: string | null): boolean {
	if (!ifNoneMatch || !etag) return false;
	const target = stripWeakEtagPrefix(etag);
	if (!target) return false;

	const candidates = ifNoneMatch.split(',');
	for (const candidate of candidates) {
		const trimmed = candidate.trim();
		if (!trimmed) continue;
		if (trimmed === '*') return true;
		if (stripWeakEtagPrefix(trimmed) === target) return true;
	}
	return false;
}

function buildNotModifiedResponse(sourceHeaders: Headers): Response {
	const headers = new Headers();
	const etag = sourceHeaders.get('etag');
	const lastModified = sourceHeaders.get('last-modified');
	if (etag) headers.set('ETag', etag);
	if (lastModified) headers.set('Last-Modified', lastModified);
	headers.set('Cache-Control', PRODUCT_IMAGE_CACHE_CONTROL);
	headers.set('CDN-Cache-Control', PRODUCT_IMAGE_CDN_CACHE_CONTROL);
	headers.set('Cross-Origin-Resource-Policy', 'cross-origin');
	return new Response(null, { status: 304, headers });
}

async function safeCancelBody(response: Response): Promise<void> {
	try {
		await response.body?.cancel();
	} catch {
		// Ignore cancellation errors on closed or already-consumed streams
	}
}

async function readBoundedBytes(
	response: Response,
	maxBytes: number
): Promise<{ ok: true; bytes: Uint8Array<ArrayBuffer> } | { ok: false; reason: 'empty' | 'too_large' }> {
	if (!response.body) {
		const buffer = await response.arrayBuffer();
		if (buffer.byteLength === 0) return { ok: false, reason: 'empty' };
		if (buffer.byteLength > maxBytes) return { ok: false, reason: 'too_large' };
		const bytes = new Uint8Array(new ArrayBuffer(buffer.byteLength));
		bytes.set(new Uint8Array(buffer));
		return { ok: true, bytes };
	}

	const reader = response.body.getReader();
	const chunks: Uint8Array[] = [];
	let totalBytes = 0;

	try {
		while (true) {
			const { done, value } = await reader.read();
			if (done) break;
			if (!value || value.byteLength === 0) continue;
			totalBytes += value.byteLength;
			if (totalBytes > maxBytes) {
				try {
					await reader.cancel();
				} catch {
					// Ignore cancel errors
				}
				return { ok: false, reason: 'too_large' };
			}
			chunks.push(value);
		}
	} finally {
		reader.releaseLock();
	}

	if (totalBytes === 0) {
		return { ok: false, reason: 'empty' };
	}

	const combined = new Uint8Array(new ArrayBuffer(totalBytes));
	let offset = 0;
	for (const chunk of chunks) {
		combined.set(chunk, offset);
		offset += chunk.byteLength;
	}
	return { ok: true, bytes: combined };
}

export async function handleProductImageProxyRequest(
	params: HandleProductImageProxyParams
): Promise<Response> {
	const rawUrl = params.requestUrl.searchParams.get('url');
	const normalizedUrl = normalizeAllowedProductImageUrl(rawUrl, params.extraAllowedHosts);
	if (!normalizedUrl) {
		return buildErrorResponse(400, 'Invalid or disallowed image URL.');
	}

	const cacheKeyUrl = new URL(
		`${PRODUCT_IMAGE_PROXY_PATH}?url=${encodeURIComponent(normalizedUrl)}`,
		params.requestUrl.origin
	);
	const cacheKey = new Request(cacheKeyUrl.toString(), { method: 'GET' });
	const ifNoneMatch = params.requestHeaders.get('if-none-match');

	if (params.cache) {
		try {
			const cached = await params.cache.match(cacheKey);
			if (cached) {
				if (matchesIfNoneMatch(ifNoneMatch, cached.headers.get('etag'))) {
					return buildNotModifiedResponse(cached.headers);
				}
				return cached;
			}
		} catch {
			// Fall through to upstream fetch on cache errors
		}
	}

	const fetchImpl = params.fetchImpl ?? globalThis.fetch;
	const timeoutMs = params.timeoutMs ?? PRODUCT_IMAGE_FETCH_TIMEOUT_MS;
	const maxBytes = params.maxBytes ?? MAX_PRODUCT_IMAGE_BYTES;

	const controller = new AbortController();
	const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

	let currentUrl = normalizedUrl;
	let upstream: Response | null = null;

	try {
		for (let hop = 0; hop <= MAX_PRODUCT_IMAGE_REDIRECTS; hop++) {
			const candidate = await fetchImpl(currentUrl, {
				method: 'GET',
				redirect: 'manual',
				signal: controller.signal,
				headers: {
					Accept: UPSTREAM_ACCEPT_HEADER
				}
			});

			if (REDIRECT_STATUS_CODES.has(candidate.status)) {
				const location = candidate.headers.get('location');
				await safeCancelBody(candidate);
				if (!location || hop >= MAX_PRODUCT_IMAGE_REDIRECTS) {
					return buildErrorResponse(502, 'Upstream redirect disallowed.');
				}

				let resolvedLocation: string;
				try {
					resolvedLocation = new URL(location, currentUrl).toString();
				} catch {
					return buildErrorResponse(502, 'Upstream redirect disallowed.');
				}

				const validatedNext = normalizeAllowedProductImageUrl(
					resolvedLocation,
					params.extraAllowedHosts
				);
				if (!validatedNext) {
					return buildErrorResponse(502, 'Upstream redirect disallowed.');
				}

				currentUrl = validatedNext;
				continue;
			}

			upstream = candidate;
			break;
		}

		if (!upstream) {
			return buildErrorResponse(502, 'Upstream redirect disallowed.');
		}

		if (upstream.status === 404 || upstream.status === 410) {
			await safeCancelBody(upstream);
			return buildErrorResponse(404, 'Image not found.');
		}

		if (!upstream.ok) {
			await safeCancelBody(upstream);
			return buildErrorResponse(502, 'Upstream image fetch failed.');
		}

		const mimeType = normalizeProductImageMimeType(upstream.headers.get('content-type'));
		if (!mimeType) {
			await safeCancelBody(upstream);
			return buildErrorResponse(502, 'Upstream did not return a supported image.');
		}

		const declaredLengthHeader = upstream.headers.get('content-length');
		if (declaredLengthHeader !== null && declaredLengthHeader.trim() !== '') {
			const declaredLength = Number(declaredLengthHeader);
			if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
				await safeCancelBody(upstream);
				return buildErrorResponse(502, 'Upstream image exceeds size limit.');
			}
		}

		const readResult = await readBoundedBytes(upstream, maxBytes);
		if (!readResult.ok) {
			return buildErrorResponse(
				502,
				readResult.reason === 'too_large'
					? 'Upstream image exceeds size limit.'
					: 'Upstream returned an empty image.'
			);
		}

		const headers = new Headers();
		headers.set('Content-Type', mimeType);
		headers.set('Content-Length', String(readResult.bytes.byteLength));
		headers.set('Cache-Control', PRODUCT_IMAGE_CACHE_CONTROL);
		headers.set('CDN-Cache-Control', PRODUCT_IMAGE_CDN_CACHE_CONTROL);
		headers.set('Cross-Origin-Resource-Policy', 'cross-origin');
		headers.set('X-Content-Type-Options', 'nosniff');
		headers.set('Content-Disposition', 'inline');

		const etag = upstream.headers.get('etag');
		if (etag) headers.set('ETag', etag);

		const lastModified = upstream.headers.get('last-modified');
		if (lastModified) headers.set('Last-Modified', lastModified);

		const response = new Response(readResult.bytes, { status: 200, headers });

		if (params.cache) {
			try {
				await params.cache.put(cacheKey, response.clone());
			} catch {
				// Best-effort edge cache write
			}
		}

		if (matchesIfNoneMatch(ifNoneMatch, etag)) {
			return buildNotModifiedResponse(headers);
		}

		return response;
	} catch {
		return buildErrorResponse(502, 'Upstream image fetch failed.');
	} finally {
		clearTimeout(timeoutId);
	}
}
