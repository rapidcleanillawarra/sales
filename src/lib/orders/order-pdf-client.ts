import {
	buildBulkOrderPdfFilename,
	type BulkOrderPdfExportFormat,
	type OrderPdfDataResponse
} from './order-pdf.ts';
import {
	mergeOrderPdfBytes,
	renderOrderPdfBytes,
	type ResolvedPdfImageAsset,
	type ResolvedPdfImages
} from './order-pdf-renderer.ts';
import { buildZipArchive } from './zip-builder.ts';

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

export interface ResolveOrderPdfImagesOptions {
	cachedLogo?: ResolvedPdfImageAsset | null;
	lineImageCache?: Map<string, ResolvedPdfImageAsset | null>;
}

export async function resolveOrderPdfImages(
	images: OrderPdfDataResponse['images'],
	options?: ResolveOrderPdfImagesOptions
): Promise<ResolvedPdfImages> {
	const logoPromise = images.logoDataUrl
		? convertDataUrlToPdfImage(images.logoDataUrl, { maxDimension: 360 })
		: Promise.resolve(options?.cachedLogo ?? null);

	const lineEntries = Object.entries(images.lineImageDataUrls ?? {});
	const lineImageCache = options?.lineImageCache;
	const linePromises = lineEntries.map(async ([url, dataUrl]) => {
		if (lineImageCache?.has(url)) {
			return [url, lineImageCache.get(url) ?? null] as const;
		}
		const asset = await convertDataUrlToPdfImage(dataUrl, { maxDimension: 128 });
		if (lineImageCache) {
			lineImageCache.set(url, asset);
		}
		return [url, asset] as const;
	});

	const [logo, resolvedLineEntries] = await Promise.all([logoPromise, Promise.all(linePromises)]);
	const lineImagesByUrl: Record<string, ResolvedPdfImageAsset> = {};
	for (const [url, asset] of resolvedLineEntries) {
		if (asset) {
			lineImagesByUrl[url] = asset;
		}
	}

	return {
		logo,
		lineImagesByUrl
	};
}

function triggerBlobDownload(blob: Blob, filename: string): void {
	const objectUrl = URL.createObjectURL(blob);

	const link = document.createElement('a');
	link.href = objectUrl;
	link.download = filename;
	link.rel = 'noopener';
	document.body.appendChild(link);
	link.click();
	link.remove();

	setTimeout(() => {
		URL.revokeObjectURL(objectUrl);
	}, 10_000);
}

function delayCancellable(ms: number, signal?: AbortSignal): Promise<boolean> {
	if (signal?.aborted) return Promise.resolve(false);
	return new Promise((resolve) => {
		const timer = setTimeout(() => {
			if (signal) signal.removeEventListener('abort', onAbort);
			resolve(true);
		}, ms);
		const onAbort = () => {
			clearTimeout(timer);
			resolve(false);
		};
		if (signal) {
			signal.addEventListener('abort', onAbort, { once: true });
		}
	});
}

function isAbortError(err: unknown): boolean {
	return err instanceof DOMException
		? err.name === 'AbortError'
		: err instanceof Error && err.name === 'AbortError';
}

export async function downloadOrderPdf(payload: OrderPdfDataResponse): Promise<void> {
	const resolvedImages = await resolveOrderPdfImages(payload.images);
	const pdfBytes = await renderOrderPdfBytes(payload.document, resolvedImages);
	triggerBlobDownload(new Blob([new Uint8Array(pdfBytes)], { type: 'application/pdf' }), payload.filename);
}

export interface BulkPdfExportTarget {
	id: number;
	order_number: string;
}

export interface BulkPdfExportProgress {
	phase: 'fetching' | 'packaging';
	completed: number;
	total: number;
	currentOrderNumber: string;
}

export interface BulkPdfExportFailure {
	orderId: number;
	orderNumber: string;
	error: string;
}

export interface BulkPdfExportResult {
	cancelled: boolean;
	exportedCount: number;
	filename: string | null;
	failed: BulkPdfExportFailure[];
}

export async function bulkExportOrderPdfs(params: {
	orders: readonly BulkPdfExportTarget[];
	format: BulkOrderPdfExportFormat;
	signal?: AbortSignal;
	onProgress?: (progress: BulkPdfExportProgress) => void;
	concurrency?: number;
}): Promise<BulkPdfExportResult> {
	const { orders, format, signal, onProgress } = params;
	if (orders.length === 0) {
		return { cancelled: false, exportedCount: 0, filename: null, failed: [] };
	}

	const total = orders.length;
	let completed = 0;
	let logoResolved = false;
	let cachedLogo: ResolvedPdfImageAsset | null = null;
	const lineImageCache = new Map<string, ResolvedPdfImageAsset | null>();

	const renderedSlots: Array<{ filename: string; pdfBytes: Uint8Array } | null> = new Array(
		total
	).fill(null);
	const failedSlots: Array<BulkPdfExportFailure | null> = new Array(total).fill(null);

	async function processOrderAt(index: number): Promise<void> {
		if (signal?.aborted) return;
		const order = orders[index];
		try {
			const query = logoResolved ? '?skipLogo=1' : '';
			const res = await fetch(`/admin/orders/${order.id}/pdf-data${query}`, {
				headers: { Accept: 'application/json' },
				signal
			});
			const payload = (await res.json().catch(() => ({}))) as
				| OrderPdfDataResponse
				| { ok?: false; error?: string };

			if (!res.ok || !payload.ok) {
				const errMsg =
					'error' in payload && typeof payload.error === 'string' && payload.error.trim()
						? payload.error
						: `HTTP ${res.status}`;
				failedSlots[index] = {
					orderId: order.id,
					orderNumber: order.order_number,
					error: errMsg
				};
				return;
			}

			if (signal?.aborted) return;

			const resolvedImages = await resolveOrderPdfImages(payload.images, {
				cachedLogo,
				lineImageCache
			});
			if (!logoResolved) {
				cachedLogo = resolvedImages.logo;
				logoResolved = true;
			}

			if (signal?.aborted) return;

			const pdfBytes = await renderOrderPdfBytes(payload.document, resolvedImages);
			renderedSlots[index] = {
				filename: payload.filename,
				pdfBytes
			};
		} catch (err) {
			if (signal?.aborted || isAbortError(err)) {
				return;
			}
			failedSlots[index] = {
				orderId: order.id,
				orderNumber: order.order_number,
				error: err instanceof Error ? err.message : 'Unable to generate PDF.'
			};
		} finally {
			if (!signal?.aborted) {
				completed += 1;
				onProgress?.({
					phase: 'fetching',
					completed,
					total,
					currentOrderNumber: order.order_number
				});
			}
		}
	}

	// Process the first order first so company logo is resolved once before parallel fetches.
	await processOrderAt(0);

	if (!signal?.aborted && total > 1) {
		const workerCount = Math.min(Math.max(1, Math.trunc(params.concurrency ?? 3)), total - 1);
		let nextIndex = 1;
		const workers = Array.from({ length: workerCount }, async () => {
			while (!signal?.aborted) {
				const currentIndex = nextIndex++;
				if (currentIndex >= total) break;
				await processOrderAt(currentIndex);
			}
		});
		await Promise.all(workers);
	}

	if (signal?.aborted) {
		return { cancelled: true, exportedCount: 0, filename: null, failed: [] };
	}

	const succeeded: Array<{ filename: string; pdfBytes: Uint8Array }> = [];
	const failed: BulkPdfExportFailure[] = [];

	for (let i = 0; i < total; i++) {
		const rendered = renderedSlots[i];
		if (rendered) {
			succeeded.push(rendered);
		}
		const failure = failedSlots[i];
		if (failure) {
			failed.push(failure);
		}
	}

	if (succeeded.length === 0) {
		return { cancelled: false, exportedCount: 0, filename: null, failed };
	}

	onProgress?.({
		phase: 'packaging',
		completed: total,
		total,
		currentOrderNumber: ''
	});

	if (format === 'combined') {
		const filename = buildBulkOrderPdfFilename({
			format: 'combined',
			count: succeeded.length,
			singleOrderFilename: succeeded.length === 1 ? succeeded[0].filename : null
		});
		const mergedBytes = await mergeOrderPdfBytes(
			succeeded.map((entry) => entry.pdfBytes),
			{ title: filename.replace(/\.pdf$/i, '') }
		);
		if (signal?.aborted) {
			return { cancelled: true, exportedCount: 0, filename: null, failed: [] };
		}
		triggerBlobDownload(new Blob([new Uint8Array(mergedBytes)], { type: 'application/pdf' }), filename);
		return {
			cancelled: false,
			exportedCount: succeeded.length,
			filename,
			failed
		};
	}

	if (format === 'zip') {
		const filename = buildBulkOrderPdfFilename({
			format: 'zip',
			count: succeeded.length
		});
		const zipBytes = buildZipArchive(
			succeeded.map((entry) => ({
				filename: entry.filename,
				data: entry.pdfBytes
			}))
		);
		if (signal?.aborted) {
			return { cancelled: true, exportedCount: 0, filename: null, failed: [] };
		}
		triggerBlobDownload(new Blob([new Uint8Array(zipBytes)], { type: 'application/zip' }), filename);
		return {
			cancelled: false,
			exportedCount: succeeded.length,
			filename,
			failed
		};
	}

	// Individual direct PDF downloads (no ZIP)
	for (let i = 0; i < succeeded.length; i++) {
		if (signal?.aborted) {
			return { cancelled: true, exportedCount: i, filename: null, failed };
		}
		const entry = succeeded[i];
		triggerBlobDownload(
			new Blob([new Uint8Array(entry.pdfBytes)], { type: 'application/pdf' }),
			entry.filename
		);
		if (i < succeeded.length - 1) {
			const shouldContinue = await delayCancellable(150, signal);
			if (!shouldContinue) {
				return { cancelled: true, exportedCount: i + 1, filename: null, failed };
			}
		}
	}

	return {
		cancelled: false,
		exportedCount: succeeded.length,
		filename: succeeded.length === 1 ? succeeded[0].filename : null,
		failed
	};
}
