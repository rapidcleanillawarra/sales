export const ORDER_LINE_IMAGE_BUCKET = 'order-line-images';
export const ORDER_LINE_IMAGE_MAX_BYTES = 5 * 1024 * 1024;
export const ORDER_LINE_IMAGE_ALLOWED_MIME_TYPES = [
	'image/jpeg',
	'image/png',
	'image/webp',
	'image/gif'
] as const;
export const ORDER_LINE_IMAGE_ACCEPT = ORDER_LINE_IMAGE_ALLOWED_MIME_TYPES.join(',');
export const ORDER_LINE_IMAGE_FIELD_PREFIX = 'line_image__';

const MIME_TYPE_TO_EXT: Record<string, string> = {
	'image/jpeg': 'jpg',
	'image/jpg': 'jpg',
	'image/png': 'png',
	'image/webp': 'webp',
	'image/gif': 'gif'
};

const EXT_TO_MIME_TYPE: Record<string, (typeof ORDER_LINE_IMAGE_ALLOWED_MIME_TYPES)[number]> = {
	jpg: 'image/jpeg',
	jpeg: 'image/jpeg',
	png: 'image/png',
	webp: 'image/webp',
	gif: 'image/gif'
};

export function buildLineImageFieldName(clientKey: string): string {
	return `${ORDER_LINE_IMAGE_FIELD_PREFIX}${clientKey}`;
}

export type LineImageValidationResult =
	| {
			ok: true;
			ext: string;
			mimeType: (typeof ORDER_LINE_IMAGE_ALLOWED_MIME_TYPES)[number];
	  }
	| {
			ok: false;
			error: string;
	  };

export function validateLineImageFile(file: {
	type: string;
	size: number;
	name?: string;
}): LineImageValidationResult {
	if (!Number.isFinite(file.size) || file.size <= 0) {
		return { ok: false, error: 'Selected image file is empty.' };
	}

	if (file.size > ORDER_LINE_IMAGE_MAX_BYTES) {
		return {
			ok: false,
			error: 'Product image must be 5 MB or smaller.'
		};
	}

	const normalizedType = file.type.trim().toLowerCase();
	let mimeType: (typeof ORDER_LINE_IMAGE_ALLOWED_MIME_TYPES)[number] | undefined;

	if (normalizedType === 'image/jpg') {
		mimeType = 'image/jpeg';
	} else if (
		ORDER_LINE_IMAGE_ALLOWED_MIME_TYPES.includes(
			normalizedType as (typeof ORDER_LINE_IMAGE_ALLOWED_MIME_TYPES)[number]
		)
	) {
		mimeType = normalizedType as (typeof ORDER_LINE_IMAGE_ALLOWED_MIME_TYPES)[number];
	} else if (!normalizedType && file.name) {
		const rawExt = file.name.split('.').pop()?.trim().toLowerCase() ?? '';
		mimeType = EXT_TO_MIME_TYPE[rawExt];
	}

	if (!mimeType) {
		return {
			ok: false,
			error: 'Only JPG, PNG, WebP, or GIF images are supported.'
		};
	}

	const ext = MIME_TYPE_TO_EXT[mimeType] ?? 'png';
	return { ok: true, ext, mimeType };
}

export interface ValidatedLineImageUpload {
	file: File;
	ext: string;
	mimeType: string;
}

export function extractAndValidateLineImageUploads(
	formData: FormData,
	lines: ReadonlyArray<{ clientKey: string }>
):
	| { ok: true; filesByClientKey: Map<string, ValidatedLineImageUpload> }
	| { ok: false; error: string } {
	const filesByClientKey = new Map<string, ValidatedLineImageUpload>();

	for (let i = 0; i < lines.length; i++) {
		const line = lines[i];
		const entry = formData.get(buildLineImageFieldName(line.clientKey));
		if (entry === null || typeof entry === 'string') {
			continue;
		}
		if (typeof File !== 'undefined' && !(entry instanceof File)) {
			continue;
		}
		if (entry.size === 0 && !entry.name) {
			continue;
		}

		const validated = validateLineImageFile({
			type: entry.type,
			size: entry.size,
			name: entry.name
		});
		if (!validated.ok) {
			return {
				ok: false,
				error: `Order line #${i + 1}: ${validated.error}`
			};
		}

		filesByClientKey.set(line.clientKey, {
			file: entry,
			ext: validated.ext,
			mimeType: validated.mimeType
		});
	}

	return { ok: true, filesByClientKey };
}
