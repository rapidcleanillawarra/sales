import type { OrderPdfDataResponse } from './order-pdf.ts';
import {
	renderOrderPdfBytes,
	type ResolvedPdfImageAsset,
	type ResolvedPdfImages
} from './order-pdf-renderer.ts';

function decodeBase64ToBytes(base64: string): Uint8Array {
	const binary = atob(base64);
	const bytes = new Uint8Array(binary.length);
	for (let i = 0; i < binary.length; i++) {
		bytes[i] = binary.charCodeAt(i);
	}
	return bytes;
}

function parseDataUrl(dataUrl: string): { mimeType: string; base64: string } | null {
	const match = /^data:([^;,]+);base64,([A-Za-z0-9+/=\s]+)$/.exec(dataUrl.trim());
	if (!match) return null;
	return {
		mimeType: match[1].trim().toLowerCase(),
		base64: match[2].replace(/\s+/g, '')
	};
}

function rasterizeDataUrlToPng(
	dataUrl: string,
	maxDimension: number
): Promise<ResolvedPdfImageAsset | null> {
	return new Promise((resolve) => {
		const img = new Image();
		img.onload = () => {
			try {
				const rawW = img.naturalWidth || img.width;
				const rawH = img.naturalHeight || img.height;
				if (!rawW || !rawH || rawW <= 0 || rawH <= 0) {
					resolve(null);
					return;
				}
				const scale = Math.min(maxDimension / rawW, maxDimension / rawH, 2);
				const targetW = Math.max(1, Math.round(rawW * scale));
				const targetH = Math.max(1, Math.round(rawH * scale));

				const canvas = document.createElement('canvas');
				canvas.width = targetW;
				canvas.height = targetH;
				const ctx = canvas.getContext('2d');
				if (!ctx) {
					resolve(null);
					return;
				}
				ctx.drawImage(img, 0, 0, targetW, targetH);
				const pngDataUrl = canvas.toDataURL('image/png');
				const parsedPng = parseDataUrl(pngDataUrl);
				if (!parsedPng || parsedPng.mimeType !== 'image/png') {
					resolve(null);
					return;
				}
				resolve({
					format: 'png',
					bytes: decodeBase64ToBytes(parsedPng.base64)
				});
			} catch {
				resolve(null);
			}
		};
		img.onerror = () => resolve(null);
		img.src = dataUrl;
	});
}

export async function convertDataUrlToPdfImage(
	dataUrl: string | null | undefined,
	options?: { maxDimension?: number }
): Promise<ResolvedPdfImageAsset | null> {
	if (!dataUrl || typeof dataUrl !== 'string') return null;
	const parsed = parseDataUrl(dataUrl);
	if (!parsed) return null;

	try {
		if (parsed.mimeType === 'image/png') {
			return { format: 'png', bytes: decodeBase64ToBytes(parsed.base64) };
		}
		if (parsed.mimeType === 'image/jpeg' || parsed.mimeType === 'image/jpg') {
			return { format: 'jpg', bytes: decodeBase64ToBytes(parsed.base64) };
		}
		if (
			parsed.mimeType === 'image/webp' ||
			parsed.mimeType === 'image/svg+xml' ||
			parsed.mimeType === 'image/gif' ||
			parsed.mimeType === 'image/avif'
		) {
			return await rasterizeDataUrlToPng(dataUrl, options?.maxDimension ?? 128);
		}
		return null;
	} catch {
		return null;
	}
}

export async function downloadOrderPdf(payload: OrderPdfDataResponse): Promise<void> {
	const logoPromise = convertDataUrlToPdfImage(payload.images.logoDataUrl, { maxDimension: 360 });
	const lineEntries = Object.entries(payload.images.lineImageDataUrls ?? {});
	const linePromises = lineEntries.map(async ([url, dataUrl]) => {
		const asset = await convertDataUrlToPdfImage(dataUrl, { maxDimension: 128 });
		return [url, asset] as const;
	});

	const [logo, resolvedLineEntries] = await Promise.all([logoPromise, Promise.all(linePromises)]);
	const lineImagesByUrl: Record<string, ResolvedPdfImageAsset> = {};
	for (const [url, asset] of resolvedLineEntries) {
		if (asset) {
			lineImagesByUrl[url] = asset;
		}
	}

	const resolvedImages: ResolvedPdfImages = {
		logo,
		lineImagesByUrl
	};

	const pdfBytes = await renderOrderPdfBytes(payload.document, resolvedImages);
	const blob = new Blob([new Uint8Array(pdfBytes)], { type: 'application/pdf' });
	const objectUrl = URL.createObjectURL(blob);

	const link = document.createElement('a');
	link.href = objectUrl;
	link.download = payload.filename;
	link.rel = 'noopener';
	document.body.appendChild(link);
	link.click();
	link.remove();

	setTimeout(() => {
		URL.revokeObjectURL(objectUrl);
	}, 10_000);
}
