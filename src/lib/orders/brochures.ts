import {
	QUOTE_ATTACHMENT_MAX_TOTAL_BYTES,
	formatAttachmentFileSize,
	sanitizeQuoteAttachmentName
} from './quote-attachments.ts';

export const BROCHURES_STORAGE_BUCKET = 'brochures';
export const BROCHURE_MAX_FILE_BYTES = 25 * 1024 * 1024;
export const BROCHURE_MAX_THUMBNAIL_BYTES = 2 * 1024 * 1024;
export const BROCHURE_MAX_TAGS = 15;
export const BROCHURE_MAX_TAG_LENGTH = 40;
export const BROCHURE_MAX_SKUS = 50;
export const BROCHURE_MAX_SKU_LENGTH = 64;
export const BROCHURE_TITLE_MAX_LENGTH = 180;
export const BROCHURE_DESCRIPTION_MAX_LENGTH = 2000;
export const BROCHURE_CATEGORY_MAX_LENGTH = 80;
export const BROCHURE_BRAND_MAX_LENGTH = 100;

export const BROCHURE_PRESET_CATEGORIES = [
	'Product Catalogue',
	'Spec Sheet',
	'Safety Data Sheet (SDS)',
	'Price List',
	'Promotional Flyer',
	'User Manual',
	'Company Profile'
] as const;

export const BROCHURE_FILE_ACCEPT = '.pdf,.jpg,.jpeg,.png,.webp,.doc,.docx,.ppt,.pptx,.xls,.xlsx';
export const BROCHURE_SUPPORTED_FILES_LABEL =
	'PDF, images (JPG, PNG, WebP), Word (DOC/DOCX), PowerPoint (PPT/PPTX), Excel (XLS/XLSX)';
export const BROCHURE_THUMBNAIL_ACCEPT = 'image/jpeg,image/png,image/webp';

export interface BrochureFileLike {
	name: string;
	type: string;
	size: number;
}

export interface ValidatedBrochureFileMeta {
	sanitizedName: string;
	contentType: string;
	extension: string;
	size: number;
}

export interface BrochureRecord {
	id: number;
	title: string;
	description: string;
	category: string;
	brand: string;
	tags: string[];
	linkedSkus: string[];
	fileName: string;
	filePath: string;
	fileUrl: string;
	contentType: string;
	fileSize: number;
	thumbnailPath: string | null;
	thumbnailUrl: string | null;
	isActive: boolean;
	uploadedBy: string | null;
	uploadedByName: string | null;
	createdAt: string;
	updatedAt: string;
}

export interface QuoteBrochureSelection {
	brochureId: number;
	forceLink?: boolean;
}

export type QuoteBrochureDeliveryMode = 'attachment' | 'link';

export interface QuoteBrochureSnapshot {
	id: number;
	title: string;
	fileName: string;
	fileUrl: string;
	contentType: string;
	fileSize: number;
	category: string;
	thumbnailUrl: string | null;
	deliveryMode: QuoteBrochureDeliveryMode;
}

export interface BrochureDeliveryPlanItem {
	brochure: BrochureRecord;
	deliveryMode: QuoteBrochureDeliveryMode;
	autoLinkedDueToSize: boolean;
	forceLink: boolean;
	canAttachAsFile: boolean;
}

const BROCHURE_EXT_TO_MIME: Record<string, string> = {
	pdf: 'application/pdf',
	jpg: 'image/jpeg',
	jpeg: 'image/jpeg',
	png: 'image/png',
	webp: 'image/webp',
	doc: 'application/msword',
	docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
	ppt: 'application/vnd.ms-powerpoint',
	pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
	xls: 'application/vnd.ms-excel',
	xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
};

const BROCHURE_MIME_TO_EXT: Record<string, string> = {
	'application/pdf': 'pdf',
	'image/jpeg': 'jpg',
	'image/png': 'png',
	'image/webp': 'webp',
	'application/msword': 'doc',
	'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
	'application/vnd.ms-powerpoint': 'ppt',
	'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
	'application/vnd.ms-excel': 'xls',
	'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx'
};

const THUMBNAIL_EXT_TO_MIME: Record<string, string> = {
	jpg: 'image/jpeg',
	jpeg: 'image/jpeg',
	png: 'image/png',
	webp: 'image/webp'
};

const THUMBNAIL_MIME_TO_EXT: Record<string, string> = {
	'image/jpeg': 'jpg',
	'image/png': 'png',
	'image/webp': 'webp'
};

const MIME_ALIASES: Record<string, string> = {
	'image/jpg': 'image/jpeg',
	'image/pjpeg': 'image/jpeg',
	'image/x-png': 'image/png',
	'application/x-pdf': 'application/pdf'
};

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

function validateAgainstAllowlist(params: {
	file: BrochureFileLike;
	maxBytes: number;
	extToMime: Record<string, string>;
	mimeToExt: Record<string, string>;
	supportedLabel: string;
}): { ok: true; meta: ValidatedBrochureFileMeta } | { ok: false; error: string } {
	const { file, maxBytes, extToMime, mimeToExt, supportedLabel } = params;
	const displayName = (file.name ?? '').split(/[/\\]/).pop()?.trim() || 'Selected file';

	if (!Number.isFinite(file.size) || file.size <= 0) {
		return {
			ok: false,
			error: `"${displayName}" is empty and cannot be uploaded.`
		};
	}

	if (file.size > maxBytes) {
		return {
			ok: false,
			error: `"${displayName}" (${formatAttachmentFileSize(file.size)}) exceeds the ${formatAttachmentFileSize(maxBytes)} limit.`
		};
	}

	const rawExt = extractRawExtension(file.name ?? '');
	if (rawExt && !(rawExt in extToMime)) {
		return {
			ok: false,
			error: `"${displayName}" has an unsupported file type (.${rawExt}). Supported types: ${supportedLabel}.`
		};
	}

	const normalizedMime = normalizeMimeType(file.type);
	let resolvedMime = '';

	if (!normalizedMime || normalizedMime === 'application/octet-stream') {
		if (rawExt && rawExt in extToMime) {
			resolvedMime = extToMime[rawExt];
		}
	} else if (normalizedMime in mimeToExt) {
		resolvedMime = normalizedMime;
	}

	if (!resolvedMime) {
		return {
			ok: false,
			error: `"${displayName}" is not a supported file type. Supported types: ${supportedLabel}.`
		};
	}

	const canonicalExt =
		rawExt && rawExt in extToMime ? rawExt : (mimeToExt[resolvedMime] ?? 'bin');

	return {
		ok: true,
		meta: {
			sanitizedName: sanitizeQuoteAttachmentName(file.name ?? '', canonicalExt),
			contentType: resolvedMime,
			extension: canonicalExt,
			size: file.size
		}
	};
}

export function validateBrochureFile(
	file: BrochureFileLike
): { ok: true; meta: ValidatedBrochureFileMeta } | { ok: false; error: string } {
	return validateAgainstAllowlist({
		file,
		maxBytes: BROCHURE_MAX_FILE_BYTES,
		extToMime: BROCHURE_EXT_TO_MIME,
		mimeToExt: BROCHURE_MIME_TO_EXT,
		supportedLabel: BROCHURE_SUPPORTED_FILES_LABEL
	});
}

export function validateBrochureThumbnailFile(
	file: BrochureFileLike
): { ok: true; meta: ValidatedBrochureFileMeta } | { ok: false; error: string } {
	return validateAgainstAllowlist({
		file,
		maxBytes: BROCHURE_MAX_THUMBNAIL_BYTES,
		extToMime: THUMBNAIL_EXT_TO_MIME,
		mimeToExt: THUMBNAIL_MIME_TO_EXT,
		supportedLabel: 'JPG, PNG, or WebP images'
	});
}

export function parseBrochureTagsInput(
	raw: string | readonly string[] | null | undefined
): string[] {
	const items = Array.isArray(raw)
		? raw
		: typeof raw === 'string'
			? raw.split(/[,\r\n]+/)
			: [];

	const seen = new Set<string>();
	const result: string[] = [];

	for (const entry of items) {
		if (typeof entry !== 'string') continue;
		const cleaned = entry.replace(/\s+/g, ' ').trim();
		if (!cleaned) continue;
		const clipped = cleaned.slice(0, BROCHURE_MAX_TAG_LENGTH).trim();
		if (!clipped) continue;
		const key = clipped.toLowerCase();
		if (seen.has(key)) continue;
		seen.add(key);
		result.push(clipped);
		if (result.length >= BROCHURE_MAX_TAGS) break;
	}

	return result;
}

export function parseBrochureSkusInput(
	raw: string | readonly string[] | null | undefined
): string[] {
	const items = Array.isArray(raw)
		? raw
		: typeof raw === 'string'
			? raw.split(/[,\r\n]+/)
			: [];

	const seen = new Set<string>();
	const result: string[] = [];

	for (const entry of items) {
		if (typeof entry !== 'string') continue;
		const cleaned = entry.trim().toUpperCase().slice(0, BROCHURE_MAX_SKU_LENGTH).trim();
		if (!cleaned || seen.has(cleaned)) continue;
		seen.add(cleaned);
		result.push(cleaned);
		if (result.length >= BROCHURE_MAX_SKUS) break;
	}

	return result;
}

export interface ValidatedBrochureMetadata {
	title: string;
	description: string;
	category: string;
	brand: string;
	tags: string[];
	linkedSkus: string[];
	isActive: boolean;
}

export function validateBrochureMetadata(input: {
	title?: string | null;
	description?: string | null;
	category?: string | null;
	brand?: string | null;
	tags?: string | readonly string[] | null;
	linkedSkus?: string | readonly string[] | null;
	isActive?: boolean | null;
}):
	| { ok: true; values: ValidatedBrochureMetadata }
	| { ok: false; fieldErrors: Record<string, string>; error: string } {
	const fieldErrors: Record<string, string> = {};

	const title = (input.title ?? '').replace(/\s+/g, ' ').trim();
	const description = (input.description ?? '').trim();
	const rawCategory = (input.category ?? '').replace(/\s+/g, ' ').trim();
	const category = rawCategory || BROCHURE_PRESET_CATEGORIES[0];
	const brand = (input.brand ?? '').replace(/\s+/g, ' ').trim();
	const tags = parseBrochureTagsInput(input.tags);
	const linkedSkus = parseBrochureSkusInput(input.linkedSkus);
	const isActive = input.isActive ?? true;

	if (!title) {
		fieldErrors.title = 'Brochure title is required.';
	} else if (title.length > BROCHURE_TITLE_MAX_LENGTH) {
		fieldErrors.title = `Title must be ${BROCHURE_TITLE_MAX_LENGTH} characters or fewer.`;
	}

	if (description.length > BROCHURE_DESCRIPTION_MAX_LENGTH) {
		fieldErrors.description = `Description must be ${BROCHURE_DESCRIPTION_MAX_LENGTH} characters or fewer.`;
	}

	if (category.length > BROCHURE_CATEGORY_MAX_LENGTH) {
		fieldErrors.category = `Category must be ${BROCHURE_CATEGORY_MAX_LENGTH} characters or fewer.`;
	}

	if (brand.length > BROCHURE_BRAND_MAX_LENGTH) {
		fieldErrors.brand = `Brand must be ${BROCHURE_BRAND_MAX_LENGTH} characters or fewer.`;
	}

	const firstError = Object.values(fieldErrors)[0];
	if (firstError) {
		return { ok: false, fieldErrors, error: firstError };
	}

	return {
		ok: true,
		values: {
			title,
			description,
			category,
			brand,
			tags,
			linkedSkus,
			isActive
		}
	};
}

export function isBrochurePreviewable(contentType: string | null | undefined): 'pdf' | 'image' | null {
	const normalized = normalizeMimeType(contentType);
	if (normalized === 'application/pdf') return 'pdf';
	if (normalized === 'image/jpeg' || normalized === 'image/png' || normalized === 'image/webp') {
		return 'image';
	}
	return null;
}

export function getBrochureFileTypeBadge(
	contentType: string | null | undefined,
	fileName?: string | null
): { label: string; colorClass: string } {
	const normalized = normalizeMimeType(contentType);
	const ext = fileName ? extractRawExtension(fileName) : '';
	const resolvedExt = BROCHURE_MIME_TO_EXT[normalized] ?? ext;

	switch (resolvedExt) {
		case 'pdf':
			return { label: 'PDF', colorClass: 'border-red-200 bg-red-50 text-red-700' };
		case 'jpg':
		case 'jpeg':
		case 'png':
		case 'webp':
			return { label: 'IMG', colorClass: 'border-emerald-200 bg-emerald-50 text-emerald-700' };
		case 'doc':
		case 'docx':
			return { label: 'DOC', colorClass: 'border-blue-200 bg-blue-50 text-blue-700' };
		case 'ppt':
		case 'pptx':
			return { label: 'PPT', colorClass: 'border-orange-200 bg-orange-50 text-orange-700' };
		case 'xls':
		case 'xlsx':
			return { label: 'XLS', colorClass: 'border-teal-200 bg-teal-50 text-teal-700' };
		default:
			return { label: 'FILE', colorClass: 'border-slate-200 bg-slate-100 text-slate-700' };
	}
}

function sanitizeSafeHttpUrl(url: unknown): string | null {
	if (typeof url !== 'string') return null;
	const trimmed = url.trim();
	if (!trimmed || trimmed.length > 1000) return null;
	return /^https?:\/\//i.test(trimmed) ? trimmed : null;
}

export function normalizeQuoteBrochureSnapshots(raw: unknown): QuoteBrochureSnapshot[] {
	if (!Array.isArray(raw)) return [];

	const normalized: QuoteBrochureSnapshot[] = [];
	for (const entry of raw) {
		if (!entry || typeof entry !== 'object') continue;
		const item = entry as Record<string, unknown>;
		const id = Number(item.id);
		const title = typeof item.title === 'string' ? item.title.trim() : '';
		const fileName = typeof item.fileName === 'string' ? item.fileName.trim() : '';
		const fileUrl = sanitizeSafeHttpUrl(item.fileUrl);
		const contentType = typeof item.contentType === 'string' ? item.contentType.trim() : '';
		const fileSize = Number(item.fileSize);
		const category = typeof item.category === 'string' ? item.category.trim() : '';
		const thumbnailUrl = sanitizeSafeHttpUrl(item.thumbnailUrl);
		const deliveryMode: QuoteBrochureDeliveryMode =
			item.deliveryMode === 'attachment' ? 'attachment' : 'link';

		if (!Number.isSafeInteger(id) || id <= 0 || !title || !fileName || !fileUrl) continue;

		normalized.push({
			id,
			title,
			fileName,
			fileUrl,
			contentType: contentType || 'application/octet-stream',
			fileSize: Number.isFinite(fileSize) && fileSize >= 0 ? fileSize : 0,
			category,
			thumbnailUrl,
			deliveryMode
		});
	}

	return normalized;
}

export function partitionSuggestedBrochures(
	brochures: readonly BrochureRecord[],
	orderSkus: readonly string[]
): {
	suggested: BrochureRecord[];
	other: BrochureRecord[];
	matchedSkusByBrochureId: Record<number, string[]>;
} {
	const orderSkuSet = new Set(
		orderSkus.map((sku) => sku.trim().toUpperCase()).filter(Boolean)
	);

	if (orderSkuSet.size === 0) {
		return {
			suggested: [],
			other: [...brochures],
			matchedSkusByBrochureId: {}
		};
	}

	const matchedSkusByBrochureId: Record<number, string[]> = {};
	const suggestedWithCount: Array<{ brochure: BrochureRecord; matchCount: number }> = [];
	const other: BrochureRecord[] = [];

	for (const brochure of brochures) {
		const matched: string[] = [];
		for (const rawSku of brochure.linkedSkus) {
			const normalizedSku = rawSku.trim().toUpperCase();
			if (normalizedSku && orderSkuSet.has(normalizedSku) && !matched.includes(normalizedSku)) {
				matched.push(normalizedSku);
			}
		}

		if (matched.length > 0) {
			matchedSkusByBrochureId[brochure.id] = matched;
			suggestedWithCount.push({ brochure, matchCount: matched.length });
		} else {
			other.push(brochure);
		}
	}

	suggestedWithCount.sort((a, b) => {
		if (b.matchCount !== a.matchCount) {
			return b.matchCount - a.matchCount;
		}
		return b.brochure.createdAt.localeCompare(a.brochure.createdAt);
	});

	return {
		suggested: suggestedWithCount.map((item) => item.brochure),
		other,
		matchedSkusByBrochureId
	};
}

export function resolveQuoteBrochureDeliveryPlan(params: {
	selectedBrochures: ReadonlyArray<{ brochure: BrochureRecord; forceLink?: boolean }>;
	localAttachmentsTotalBytes: number;
	maxEmailAttachmentBytes?: number;
}): {
	items: BrochureDeliveryPlanItem[];
	attachedBrochures: BrochureDeliveryPlanItem[];
	linkedBrochures: BrochureDeliveryPlanItem[];
	totalAttachmentBytes: number;
	remainingAttachmentBytes: number;
} {
	const maxBytes = Math.max(0, params.maxEmailAttachmentBytes ?? QUOTE_ATTACHMENT_MAX_TOTAL_BYTES);
	let usedBytes = Math.max(0, params.localAttachmentsTotalBytes);

	const items: BrochureDeliveryPlanItem[] = [];
	const attachedBrochures: BrochureDeliveryPlanItem[] = [];
	const linkedBrochures: BrochureDeliveryPlanItem[] = [];

	for (const entry of params.selectedBrochures) {
		const brochure = entry.brochure;
		const forceLink = Boolean(entry.forceLink);
		const fitsRemaining = brochure.fileSize > 0 && usedBytes + brochure.fileSize <= maxBytes;

		let deliveryMode: QuoteBrochureDeliveryMode;
		let autoLinkedDueToSize = false;

		if (!forceLink && fitsRemaining) {
			deliveryMode = 'attachment';
			usedBytes += brochure.fileSize;
		} else {
			deliveryMode = 'link';
			autoLinkedDueToSize = !forceLink && !fitsRemaining;
		}

		const planItem: BrochureDeliveryPlanItem = {
			brochure,
			deliveryMode,
			autoLinkedDueToSize,
			forceLink,
			canAttachAsFile: fitsRemaining
		};

		items.push(planItem);
		if (deliveryMode === 'attachment') {
			attachedBrochures.push(planItem);
		} else {
			linkedBrochures.push(planItem);
		}
	}

	return {
		items,
		attachedBrochures,
		linkedBrochures,
		totalAttachmentBytes: usedBytes,
		remainingAttachmentBytes: Math.max(0, maxBytes - usedBytes)
	};
}
