import { sanitizeEmailImageUrl } from '#lib/orders/customer-quote-email.ts';
import { isEmailCompatibleLogoUrl } from '#lib/orders/email-branding.ts';
import type { EmailAttachment } from './microsoft-graph-email.ts';

const FETCH_TIMEOUT_MS = 4000;
const MAX_SINGLE_INLINE_IMAGE_BYTES = 500_000;
const MAX_COMPANY_LOGO_INLINE_BYTES = 1_000_000;
const MAX_TOTAL_INLINE_IMAGES_BYTES = 2_400_000;
export const COMPANY_LOGO_INLINE_CID = 'company-logo@rapidclean.local';

const CONTENT_TYPE_EXTENSIONS: Record<string, string> = {
	'image/png': 'png',
	'image/jpeg': 'jpg',
	'image/jpg': 'jpg',
	'image/webp': 'webp',
	'image/gif': 'gif',
	'image/bmp': 'bmp',
	'image/avif': 'avif'
};

interface FetchedInlineImage {
	url: string;
	contentType: string;
	extension: string;
	buffer: Buffer;
}

function normalizeImageContentType(raw: string | null): string | null {
	if (!raw) return null;
	const base = raw.split(';', 1)[0]?.trim().toLowerCase() ?? '';
	if (!base.startsWith('image/') || base.includes('svg')) {
		return null;
	}
	return base;
}

async function fetchInlineImageCandidate(
	url: string,
	maxBytes = MAX_SINGLE_INLINE_IMAGE_BYTES
): Promise<FetchedInlineImage | null> {
	const controller = new AbortController();
	const timeoutId = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

	try {
		const response = await fetch(url, {
			method: 'GET',
			redirect: 'follow',
			signal: controller.signal
		});
		if (!response.ok) {
			return null;
		}

		const contentType = normalizeImageContentType(response.headers.get('content-type'));
		if (!contentType) {
			return null;
		}

		const contentLengthHeader = response.headers.get('content-length');
		if (contentLengthHeader) {
			const declaredSize = Number(contentLengthHeader);
			if (Number.isFinite(declaredSize) && declaredSize > maxBytes) {
				return null;
			}
		}

		const arrayBuffer = await response.arrayBuffer();
		if (arrayBuffer.byteLength === 0 || arrayBuffer.byteLength > maxBytes) {
			return null;
		}

		return {
			url,
			contentType,
			extension: CONTENT_TYPE_EXTENSIONS[contentType] ?? 'img',
			buffer: Buffer.from(arrayBuffer)
		};
	} catch {
		return null;
	} finally {
		clearTimeout(timeoutId);
	}
}

/**
 * Fetches an email-compatible raster company logo URL and embeds it as an inline CID attachment,
 * returning null on SVG/invalid URLs, network failures, or oversized images so callers fall back to HTTPS.
 */
export async function buildInlineCompanyLogoImage(
	logoUrl: string | null | undefined
): Promise<{
	attachment: EmailAttachment | null;
	logoCid: string | null;
	byteLength: number;
}> {
	const safeUrl = isEmailCompatibleLogoUrl(logoUrl);
	if (!safeUrl) {
		return { attachment: null, logoCid: null, byteLength: 0 };
	}

	const fetched = await fetchInlineImageCandidate(safeUrl, MAX_COMPANY_LOGO_INLINE_BYTES);
	if (!fetched) {
		return { attachment: null, logoCid: null, byteLength: 0 };
	}

	return {
		attachment: {
			name: `company-logo.${fetched.extension}`,
			contentType: fetched.contentType,
			content: fetched.buffer.toString('base64'),
			isInline: true,
			contentId: COMPANY_LOGO_INLINE_CID
		},
		logoCid: COMPANY_LOGO_INLINE_CID,
		byteLength: fetched.buffer.byteLength
	};
}

/**
 * Fetches unique HTTP(S) product thumbnail URLs and embeds them as inline CID attachments
 * under Microsoft Graph's 3 MB limit, leaving oversized or unreachable URLs on HTTPS fallback.
 */
export async function buildInlineQuoteEmailImages(
	imageUrls: Array<string | null | undefined>,
	options?: { reservedBytes?: number; maxTotalBytes?: number }
): Promise<{
	attachments: EmailAttachment[];
	cidByUrl: Record<string, string>;
}> {
	const maxTotalBytes = Math.max(0, options?.maxTotalBytes ?? MAX_TOTAL_INLINE_IMAGES_BYTES);
	let totalBytes = Math.max(0, options?.reservedBytes ?? 0);

	if (totalBytes >= maxTotalBytes) {
		return { attachments: [], cidByUrl: {} };
	}

	const uniqueSafeUrls: string[] = [];
	const seen = new Set<string>();

	for (const rawUrl of imageUrls) {
		const safeUrl = sanitizeEmailImageUrl(rawUrl);
		if (!safeUrl || seen.has(safeUrl)) continue;
		seen.add(safeUrl);
		uniqueSafeUrls.push(safeUrl);
	}

	if (uniqueSafeUrls.length === 0) {
		return { attachments: [], cidByUrl: {} };
	}

	const fetchedResults = await Promise.all(
		uniqueSafeUrls.map((url) => fetchInlineImageCandidate(url))
	);

	const attachments: EmailAttachment[] = [];
	const cidByUrl: Record<string, string> = {};

	for (const item of fetchedResults) {
		if (!item) continue;
		if (totalBytes + item.buffer.byteLength > maxTotalBytes) {
			continue;
		}

		totalBytes += item.buffer.byteLength;
		const index = attachments.length + 1;
		const contentId = `quote-item-${index}@rapidclean.local`;
		cidByUrl[item.url] = contentId;
		attachments.push({
			name: `quote-item-${index}.${item.extension}`,
			contentType: item.contentType,
			content: item.buffer.toString('base64'),
			isInline: true,
			contentId
		});
	}

	return { attachments, cidByUrl };
}
