export const QUOTE_ATTACHMENT_FIELD_NAME = 'attachments';
export const QUOTE_ATTACHMENT_MAX_FILES = 10;
export const QUOTE_ATTACHMENT_MAX_SINGLE_BYTES = 2.5 * 1024 * 1024;
export const QUOTE_ATTACHMENT_MAX_TOTAL_BYTES = 2.5 * 1024 * 1024;
export const QUOTE_EMAIL_MAX_COMBINED_ATTACHMENT_BYTES = 2_850_000;

export const QUOTE_ATTACHMENT_ACCEPT =
	'.pdf,.jpg,.jpeg,.png,.webp,.gif,.bmp,.tif,.tiff,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.csv,.txt,.rtf,.odt,.ods,.zip';

export const QUOTE_ATTACHMENT_SUPPORTED_LABEL =
	'PDF, images (JPG, PNG, WebP, GIF), Office docs (DOCX, XLSX, PPTX), CSV, TXT, ZIP';

export interface QuoteAttachmentFileLike {
	name: string;
	type: string;
	size: number;
}

export interface ValidatedQuoteAttachmentMeta {
	sanitizedName: string;
	contentType: string;
	extension: string;
	size: number;
}

export interface QuoteAttachmentHistoryItem {
	name: string;
	contentType: string;
	size: number;
}

const MAX_ATTACHMENT_FILENAME_LENGTH = 120;

const EXTENSION_TO_MIME: Record<string, string> = {
	pdf: 'application/pdf',
	jpg: 'image/jpeg',
	jpeg: 'image/jpeg',
	png: 'image/png',
	webp: 'image/webp',
	gif: 'image/gif',
	bmp: 'image/bmp',
	tif: 'image/tiff',
	tiff: 'image/tiff',
	doc: 'application/msword',
	docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
	xls: 'application/vnd.ms-excel',
	xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
	ppt: 'application/vnd.ms-powerpoint',
	pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
	odt: 'application/vnd.oasis.opendocument.text',
	ods: 'application/vnd.oasis.opendocument.spreadsheet',
	rtf: 'application/rtf',
	csv: 'text/csv',
	txt: 'text/plain',
	zip: 'application/zip'
};

const MIME_ALIASES: Record<string, string> = {
	'image/jpg': 'image/jpeg',
	'image/pjpeg': 'image/jpeg',
	'image/x-png': 'image/png',
	'image/x-ms-bmp': 'image/bmp',
	'application/x-pdf': 'application/pdf',
	'application/x-zip-compressed': 'application/zip',
	'application/zip-compressed': 'application/zip',
	'multipart/x-zip': 'application/zip',
	'text/x-csv': 'text/csv',
	'application/csv': 'text/csv',
	'application/x-csv': 'text/csv',
	'text/comma-separated-values': 'text/csv',
	'text/rtf': 'application/rtf'
};

const MIME_TO_CANONICAL_EXTENSION: Record<string, string> = {
	'application/pdf': 'pdf',
	'image/jpeg': 'jpg',
	'image/png': 'png',
	'image/webp': 'webp',
	'image/gif': 'gif',
	'image/bmp': 'bmp',
	'image/tiff': 'tiff',
	'application/msword': 'doc',
	'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
	'application/vnd.ms-excel': 'xls',
	'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
	'application/vnd.ms-powerpoint': 'ppt',
	'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
	'application/vnd.oasis.opendocument.text': 'odt',
	'application/vnd.oasis.opendocument.spreadsheet': 'ods',
	'application/rtf': 'rtf',
	'text/csv': 'csv',
	'text/plain': 'txt',
	'application/zip': 'zip'
};

export function formatAttachmentFileSize(bytes: number): string {
	if (!Number.isFinite(bytes) || bytes <= 0) {
		return '0 B';
	}
	if (bytes < 1024) {
		return `${Math.round(bytes)} B`;
	}
	if (bytes < 1024 * 1024) {
		const kb = bytes / 1024;
		return kb < 100 ? `${kb.toFixed(1)} KB` : `${Math.round(kb)} KB`;
	}
	return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function extractRawExtension(filename: string): string {
	const base = filename.split(/[/\\]/).pop()?.trim() ?? '';
	const lastDot = base.lastIndexOf('.');
	if (lastDot <= 0 || lastDot === base.length - 1) {
		return '';
	}
	return base.slice(lastDot + 1).trim().toLowerCase();
}

function normalizeMimeType(rawType: string | null | undefined): string {
	const base = rawType?.split(';', 1)[0]?.trim().toLowerCase() ?? '';
	if (!base) return '';
	return MIME_ALIASES[base] ?? base;
}

export function sanitizeQuoteAttachmentName(rawName: string, fallbackExt: string): string {
	const safeFallbackExt = fallbackExt.replace(/[^a-z0-9]/gi, '').toLowerCase() || 'bin';
	const strippedPath = (rawName ?? '').split(/[/\\]/).pop() ?? '';
	// Strip ASCII control characters, quotes, and Windows-forbidden filename symbols
	const cleaned = strippedPath
		.replace(/[\u0000-\u001f\u007f"'<>|:*?]/g, '')
		.replace(/\s+/g, ' ')
		.trim()
		.replace(/^\.+/, '')
		.trim();

	if (!cleaned) {
		return `attachment.${safeFallbackExt}`;
	}

	const lastDot = cleaned.lastIndexOf('.');
	let stem: string;
	let ext: string;

	if (lastDot > 0 && lastDot < cleaned.length - 1) {
		stem = cleaned.slice(0, lastDot).trim();
		ext = cleaned.slice(lastDot + 1).replace(/[^a-z0-9]/gi, '').toLowerCase() || safeFallbackExt;
	} else {
		stem = cleaned.replace(/\.+$/, '').trim();
		ext = safeFallbackExt;
	}

	if (!stem) {
		stem = 'attachment';
	}

	const suffix = `.${ext}`;
	const maxStemLength = Math.max(1, MAX_ATTACHMENT_FILENAME_LENGTH - suffix.length);
	const truncatedStem = stem.slice(0, maxStemLength).trim() || 'attachment';
	return `${truncatedStem}${suffix}`;
}

export function validateQuoteAttachmentFile(
	file: QuoteAttachmentFileLike
): { ok: true; meta: ValidatedQuoteAttachmentMeta } | { ok: false; error: string } {
	const displayName = (file.name ?? '').split(/[/\\]/).pop()?.trim() || 'Selected file';

	if (!Number.isFinite(file.size) || file.size <= 0) {
		return {
			ok: false,
			error: `"${displayName}" is empty and cannot be attached.`
		};
	}

	if (file.size > QUOTE_ATTACHMENT_MAX_SINGLE_BYTES) {
		return {
			ok: false,
			error: `"${displayName}" (${formatAttachmentFileSize(file.size)}) exceeds the ${formatAttachmentFileSize(QUOTE_ATTACHMENT_MAX_SINGLE_BYTES)} per-file limit.`
		};
	}

	const rawExt = extractRawExtension(file.name ?? '');
	if (rawExt && !(rawExt in EXTENSION_TO_MIME)) {
		return {
			ok: false,
			error: `"${displayName}" has an unsupported file type (.${rawExt}). Supported types: ${QUOTE_ATTACHMENT_SUPPORTED_LABEL}.`
		};
	}

	const normalizedMime = normalizeMimeType(file.type);
	let resolvedMime = '';

	if (!normalizedMime || normalizedMime === 'application/octet-stream') {
		if (rawExt && rawExt in EXTENSION_TO_MIME) {
			resolvedMime = EXTENSION_TO_MIME[rawExt];
		}
	} else if (normalizedMime in MIME_TO_CANONICAL_EXTENSION) {
		// On Windows, browsers often report .csv files as application/vnd.ms-excel; preserve text/csv for .csv
		resolvedMime =
			rawExt === 'csv' && normalizedMime === 'application/vnd.ms-excel'
				? 'text/csv'
				: normalizedMime;
	}

	if (!resolvedMime) {
		return {
			ok: false,
			error: `"${displayName}" is not a supported file type. Supported types: ${QUOTE_ATTACHMENT_SUPPORTED_LABEL}.`
		};
	}

	const canonicalExt =
		rawExt && rawExt in EXTENSION_TO_MIME
			? rawExt
			: (MIME_TO_CANONICAL_EXTENSION[resolvedMime] ?? 'bin');

	const sanitizedName = sanitizeQuoteAttachmentName(file.name ?? '', canonicalExt);

	return {
		ok: true,
		meta: {
			sanitizedName,
			contentType: resolvedMime,
			extension: canonicalExt,
			size: file.size
		}
	};
}

export function deduplicateQuoteAttachmentNames(
	items: readonly ValidatedQuoteAttachmentMeta[]
): ValidatedQuoteAttachmentMeta[] {
	const seenCounts = new Map<string, number>();
	return items.map((item) => {
		const lower = item.sanitizedName.toLowerCase();
		const count = seenCounts.get(lower) ?? 0;
		seenCounts.set(lower, count + 1);
		if (count === 0) {
			return item;
		}

		const lastDot = item.sanitizedName.lastIndexOf('.');
		const stem = lastDot > 0 ? item.sanitizedName.slice(0, lastDot) : item.sanitizedName;
		const suffix = lastDot > 0 ? item.sanitizedName.slice(lastDot) : '';
		let candidate = `${stem} (${count + 1})${suffix}`;
		let nextCount = count + 1;
		while (seenCounts.has(candidate.toLowerCase())) {
			nextCount += 1;
			candidate = `${stem} (${nextCount})${suffix}`;
		}
		seenCounts.set(candidate.toLowerCase(), 1);
		return {
			...item,
			sanitizedName: candidate
		};
	});
}

export function validateQuoteAttachmentBatch(
	files: readonly QuoteAttachmentFileLike[]
):
	| { ok: true; items: ValidatedQuoteAttachmentMeta[]; totalBytes: number }
	| { ok: false; error: string } {
	if (files.length > QUOTE_ATTACHMENT_MAX_FILES) {
		return {
			ok: false,
			error: `You can attach at most ${QUOTE_ATTACHMENT_MAX_FILES} files per quote email.`
		};
	}

	const validated: ValidatedQuoteAttachmentMeta[] = [];
	let totalBytes = 0;

	for (const file of files) {
		const result = validateQuoteAttachmentFile(file);
		if (!result.ok) {
			return result;
		}
		totalBytes += result.meta.size;
		if (totalBytes > QUOTE_ATTACHMENT_MAX_TOTAL_BYTES) {
			return {
				ok: false,
				error: `Total attachment size (${formatAttachmentFileSize(totalBytes)}) exceeds the ${formatAttachmentFileSize(QUOTE_ATTACHMENT_MAX_TOTAL_BYTES)} limit.`
			};
		}
		validated.push(result.meta);
	}

	return {
		ok: true,
		items: deduplicateQuoteAttachmentNames(validated),
		totalBytes
	};
}
