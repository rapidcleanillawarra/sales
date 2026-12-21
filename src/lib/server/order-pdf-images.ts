import { validateCompanyLogoContent } from '#lib/company-profile.ts';
import { sanitizePdfHttpUrl } from '#lib/orders/order-pdf.ts';

const FETCH_TIMEOUT_MS = 4000;
const MAX_LINE_IMAGE_BYTES = 500_000;
const MAX_LOGO_BYTES = 1_000_000;
const MAX_TOTAL_BYTES = 4_000_000;

const ALLOWED_PRODUCT_MIME_TYPES = new Set([
	'image/png',
	'image/jpeg',
	'image/webp',
	'image/gif',
	'image/avif'
]);

interface FetchedPdfImage {
	url: string;
	mimeType: string;
	bytes: Uint8Array;
	dataUrl: string;
}

function normalizeImageMimeType(raw: string | null, allowSvg: boolean): string | null {
	if (!raw) return null;
	const base = raw.split(';', 1)[0]?.trim().toLowerCase() ?? '';
	if (base === 'image/jpg') return 'image/jpeg';
	if (ALLOWED_PRODUCT_MIME_TYPES.has(base)) return base;
	if (allowSvg && base === 'image/svg+xml') return 'image/svg+xml';
	return null;
}

function bytesToBase64(bytes: Uint8Array): string {
	const chunkSize = 0x8000;
	let binary = '';
	for (let i = 0; i < bytes.length; i += chunkSize) {
		const chunk = bytes.subarray(i, i + chunkSize);
		binary += String.fromCharCode(...chunk);
	}
	return btoa(binary);
}

async function fetchSinglePdfImage(
	rawUrl: string | null | undefined,
	options: { maxBytes: number; allowSvg: boolean }
): Promise<FetchedPdfImage | null> {
	const safeUrl = sanitizePdfHttpUrl(rawUrl);
	if (!safeUrl) return null;

	const controller = new AbortController();
	const timeoutId = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

	try {
		const response = await fetch(safeUrl, {
			method: 'GET',
			redirect: 'follow',
			signal: controller.signal
		});
		if (!response.ok) return null;

		const mimeType = normalizeImageMimeType(
			response.headers.get('content-type'),
			options.allowSvg
		);
		if (!mimeType) return null;

		const contentLengthHeader = response.headers.get('content-length');
		if (contentLengthHeader) {
			const declaredSize = Number(contentLengthHeader);
			if (Number.isFinite(declaredSize) && declaredSize > options.maxBytes) {
				return null;
			}
		}

		const arrayBuffer = await response.arrayBuffer();
		if (arrayBuffer.byteLength === 0 || arrayBuffer.byteLength > options.maxBytes) {
			return null;
		}

		const bytes = new Uint8Array(arrayBuffer);
		if (mimeType === 'image/svg+xml') {
			const svgCheck = validateCompanyLogoContent(bytes, 'image/svg+xml');
			if (!svgCheck.ok) {
				return null;
			}
		}

		return {
			url: safeUrl,
			mimeType,
			bytes,
			dataUrl: `data:${mimeType};base64,${bytesToBase64(bytes)}`
		};
	} catch {
		return null;
	} finally {
		clearTimeout(timeoutId);
	}
}

export async function fetchOrderPdfImages(params: {
	logoUrl: string | null | undefined;
	lineImageUrls: ReadonlyArray<string | null | undefined>;
}): Promise<{
	logoDataUrl: string | null;
	lineImageDataUrls: Record<string, string>;
}> {
	const uniqueLineUrls = [
		...new Set(
			params.lineImageUrls
				.map((url) => sanitizePdfHttpUrl(url))
				.filter((url): url is string => Boolean(url))
		)
	];

	const [logoResult, lineResults] = await Promise.all([
		params.logoUrl
			? fetchSinglePdfImage(params.logoUrl, {
					maxBytes: MAX_LOGO_BYTES,
					allowSvg: true
				})
			: Promise.resolve(null),
		Promise.allSettled(
			uniqueLineUrls.map((url) =>
				fetchSinglePdfImage(url, {
					maxBytes: MAX_LINE_IMAGE_BYTES,
					allowSvg: false
				})
			)
		)
	]);

	let totalBytes = 0;
	let logoDataUrl: string | null = null;
	if (logoResult && totalBytes + logoResult.bytes.byteLength <= MAX_TOTAL_BYTES) {
		logoDataUrl = logoResult.dataUrl;
		totalBytes += logoResult.bytes.byteLength;
	}

	const lineImageDataUrls: Record<string, string> = {};
	for (const result of lineResults) {
		if (result.status !== 'fulfilled' || !result.value) continue;
		if (totalBytes + result.value.bytes.byteLength > MAX_TOTAL_BYTES) continue;
		lineImageDataUrls[result.value.url] = result.value.dataUrl;
		totalBytes += result.value.bytes.byteLength;
	}

	return {
		logoDataUrl,
		lineImageDataUrls
	};
}
