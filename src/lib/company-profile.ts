export const COMPANY_ASSETS_BUCKET = 'company-assets';
export const COMPANY_LOGO_MAX_BYTES = 2 * 1024 * 1024;
export const COMPANY_LOGO_ALLOWED_MIME_TYPES = [
	'image/png',
	'image/jpeg',
	'image/webp',
	'image/svg+xml'
] as const;
export const COMPANY_LOGO_ACCEPT = COMPANY_LOGO_ALLOWED_MIME_TYPES.join(',');
export const SHORT_COMPANY_NAME_MAX_LENGTH = 20;

export const COMPANY_PROFILE_FIELD_LIMITS = {
	companyName: 150,
	abnAcn: 60,
	phone: 40,
	email: 320,
	website: 255,
	streetAddress: 120,
	streetAddress2: 120,
	suburbCity: 80,
	state: 50,
	postalCode: 20,
	country: 80
} as const;

export type CompanyLogoMimeType = (typeof COMPANY_LOGO_ALLOWED_MIME_TYPES)[number];

export interface CompanyProfileDetailsInput {
	companyName: string;
	abnAcn: string;
	phone: string;
	email: string;
	website: string;
	streetAddress: string;
	streetAddress2: string;
	suburbCity: string;
	state: string;
	postalCode: string;
	country: string;
}

export interface CompanyProfile extends CompanyProfileDetailsInput {
	logoPath: string | null;
	logoUrl: string | null;
	updatedAt: string | null;
}

export type CompanyLogoValidationResult =
	| {
			ok: true;
			ext: 'png' | 'jpg' | 'webp' | 'svg';
			mimeType: CompanyLogoMimeType;
	  }
	| {
			ok: false;
			error: string;
	  };

export type CompanyProfileDetailsValidationResult =
	| {
			ok: true;
			values: CompanyProfileDetailsInput;
	  }
	| {
			ok: false;
			error: string;
			fieldErrors: Record<string, string>;
			values: CompanyProfileDetailsInput;
	  };

const MIME_TYPE_TO_EXT: Record<CompanyLogoMimeType, 'png' | 'jpg' | 'webp' | 'svg'> = {
	'image/png': 'png',
	'image/jpeg': 'jpg',
	'image/webp': 'webp',
	'image/svg+xml': 'svg'
};

const EXT_TO_MIME_TYPE: Record<string, CompanyLogoMimeType> = {
	png: 'image/png',
	jpg: 'image/jpeg',
	jpeg: 'image/jpeg',
	webp: 'image/webp',
	svg: 'image/svg+xml'
};

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function createDefaultCompanyProfile(): CompanyProfile {
	return {
		companyName: '',
		abnAcn: '',
		phone: '',
		email: '',
		website: '',
		streetAddress: '',
		streetAddress2: '',
		suburbCity: '',
		state: '',
		postalCode: '',
		country: 'Australia',
		logoPath: null,
		logoUrl: null,
		updatedAt: null
	};
}

export function validateCompanyLogoFile(file: {
	type: string;
	size: number;
	name?: string;
}): CompanyLogoValidationResult {
	if (!Number.isFinite(file.size) || file.size <= 0) {
		return { ok: false, error: 'Selected logo file is empty.' };
	}

	if (file.size > COMPANY_LOGO_MAX_BYTES) {
		return {
			ok: false,
			error: 'Company logo must be 2 MB or smaller.'
		};
	}

	const normalizedType = file.type.trim().toLowerCase();
	let mimeType: CompanyLogoMimeType | undefined;

	if (normalizedType === 'image/jpg') {
		mimeType = 'image/jpeg';
	} else if (COMPANY_LOGO_ALLOWED_MIME_TYPES.includes(normalizedType as CompanyLogoMimeType)) {
		mimeType = normalizedType as CompanyLogoMimeType;
	} else if (!normalizedType && file.name) {
		const rawExt = file.name.split('.').pop()?.trim().toLowerCase() ?? '';
		mimeType = EXT_TO_MIME_TYPE[rawExt];
	}

	if (!mimeType) {
		return {
			ok: false,
			error: 'Only PNG, JPG, WebP, or SVG images are supported.'
		};
	}

	return {
		ok: true,
		ext: MIME_TYPE_TO_EXT[mimeType],
		mimeType
	};
}

function bytesMatchAscii(bytes: Uint8Array, offset: number, ascii: string): boolean {
	if (bytes.length < offset + ascii.length) return false;
	for (let i = 0; i < ascii.length; i++) {
		if (bytes[offset + i] !== ascii.charCodeAt(i)) {
			return false;
		}
	}
	return true;
}

export function validateCompanyLogoContent(
	bytesInput: ArrayBuffer | Uint8Array,
	mimeType: CompanyLogoMimeType
): { ok: true } | { ok: false; error: string } {
	const bytes = bytesInput instanceof Uint8Array ? bytesInput : new Uint8Array(bytesInput);
	if (bytes.length === 0) {
		return { ok: false, error: 'Selected logo file is empty.' };
	}

	if (mimeType === 'image/png') {
		if (
			bytes.length >= 4 &&
			bytes[0] === 0x89 &&
			bytes[1] === 0x50 &&
			bytes[2] === 0x4e &&
			bytes[3] === 0x47
		) {
			return { ok: true };
		}
		return { ok: false, error: 'Uploaded file is not a valid PNG image.' };
	}

	if (mimeType === 'image/jpeg') {
		if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
			return { ok: true };
		}
		return { ok: false, error: 'Uploaded file is not a valid JPG/JPEG image.' };
	}

	if (mimeType === 'image/webp') {
		if (
			bytes.length >= 12 &&
			bytesMatchAscii(bytes, 0, 'RIFF') &&
			bytesMatchAscii(bytes, 8, 'WEBP')
		) {
			return { ok: true };
		}
		return { ok: false, error: 'Uploaded file is not a valid WebP image.' };
	}

	if (mimeType === 'image/svg+xml') {
		const rawText = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
		const cleaned = rawText
			.replace(/^\uFEFF/, '')
			.replace(/^\s*(?:<\?xml[\s\S]*?\?>|<!DOCTYPE[\s\S]*?>|<!--[\s\S]*?-->)\s*/gi, '')
			.trim();

		if (!/^<svg[\s>]/i.test(cleaned) || !/<\/svg>\s*$/i.test(cleaned)) {
			return { ok: false, error: 'Uploaded file is not a valid SVG image.' };
		}

		if (
			/<script\b/i.test(rawText) ||
			/<foreignObject\b/i.test(rawText) ||
			/javascript\s*:/i.test(rawText) ||
			/\bon[a-z]+\s*=/i.test(rawText)
		) {
			return {
				ok: false,
				error: 'SVG logo contains disallowed active content (scripts or event handlers).'
			};
		}

		return { ok: true };
	}

	return { ok: false, error: 'Unsupported logo format.' };
}

function normalizeText(value: unknown): string {
	return typeof value === 'string' ? value.trim() : '';
}

function normalizeAndValidateWebsite(rawWebsite: string): { ok: true; value: string } | { ok: false; error: string } {
	const trimmed = rawWebsite.trim();
	if (!trimmed) {
		return { ok: true, value: '' };
	}

	if (/^(javascript|data|vbscript|file):/i.test(trimmed)) {
		return { ok: false, error: 'Website URL must use http:// or https://.' };
	}

	const hasScheme = /^[a-z][a-z0-9+.-]*:/i.test(trimmed);
	const candidate = hasScheme ? trimmed : `https://${trimmed}`;

	if (candidate.length > COMPANY_PROFILE_FIELD_LIMITS.website) {
		return {
			ok: false,
			error: `Website must be ${COMPANY_PROFILE_FIELD_LIMITS.website} characters or fewer.`
		};
	}

	try {
		const parsed = new URL(candidate);
		if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
			return { ok: false, error: 'Website URL must use http:// or https://.' };
		}
		if (!parsed.hostname || (!parsed.hostname.includes('.') && parsed.hostname !== 'localhost')) {
			return { ok: false, error: 'Enter a valid website URL (for example, https://company.com.au).' };
		}
		return { ok: true, value: candidate };
	} catch {
		return { ok: false, error: 'Enter a valid website URL (for example, https://company.com.au).' };
	}
}

export function validateCompanyProfileDetails(
	raw: Partial<CompanyProfileDetailsInput>
): CompanyProfileDetailsValidationResult {
	const values: CompanyProfileDetailsInput = {
		companyName: normalizeText(raw.companyName),
		abnAcn: normalizeText(raw.abnAcn),
		phone: normalizeText(raw.phone),
		email: normalizeText(raw.email),
		website: normalizeText(raw.website),
		streetAddress: normalizeText(raw.streetAddress),
		streetAddress2: normalizeText(raw.streetAddress2),
		suburbCity: normalizeText(raw.suburbCity),
		state: normalizeText(raw.state),
		postalCode: normalizeText(raw.postalCode),
		country: normalizeText(raw.country) || 'Australia'
	};

	const fieldErrors: Record<string, string> = {};

	const lengthChecks: Array<[keyof CompanyProfileDetailsInput, string, number]> = [
		['companyName', 'Company name', COMPANY_PROFILE_FIELD_LIMITS.companyName],
		['abnAcn', 'ABN / ACN', COMPANY_PROFILE_FIELD_LIMITS.abnAcn],
		['phone', 'Phone', COMPANY_PROFILE_FIELD_LIMITS.phone],
		['email', 'Email', COMPANY_PROFILE_FIELD_LIMITS.email],
		['website', 'Website', COMPANY_PROFILE_FIELD_LIMITS.website],
		['streetAddress', 'Street address', COMPANY_PROFILE_FIELD_LIMITS.streetAddress],
		['streetAddress2', 'Street address 2', COMPANY_PROFILE_FIELD_LIMITS.streetAddress2],
		['suburbCity', 'Suburb / City', COMPANY_PROFILE_FIELD_LIMITS.suburbCity],
		['state', 'State', COMPANY_PROFILE_FIELD_LIMITS.state],
		['postalCode', 'Postcode', COMPANY_PROFILE_FIELD_LIMITS.postalCode],
		['country', 'Country', COMPANY_PROFILE_FIELD_LIMITS.country]
	];

	for (const [key, label, max] of lengthChecks) {
		if (values[key].length > max) {
			fieldErrors[key] = `${label} must be ${max} characters or fewer.`;
		}
	}

	if (values.email && !EMAIL_REGEX.test(values.email)) {
		fieldErrors.email = 'Enter a valid company email address or leave it blank.';
	}

	if (!fieldErrors.website && values.website) {
		const websiteResult = normalizeAndValidateWebsite(values.website);
		if (!websiteResult.ok) {
			fieldErrors.website = websiteResult.error;
		} else {
			values.website = websiteResult.value;
		}
	}

	const firstError = Object.values(fieldErrors)[0];
	if (firstError) {
		return {
			ok: false,
			error: firstError,
			fieldErrors,
			values
		};
	}

	return {
		ok: true,
		values
	};
}

export function getCompanyInitials(
	companyName: string | null | undefined,
	fallback = 'SA'
): string {
	const trimmed = typeof companyName === 'string' ? companyName.trim() : '';
	if (!trimmed) return fallback;

	const words = trimmed
		.split(/[\s\-_/&]+/)
		.map((part) => part.replace(/[^A-Za-z0-9]/g, ''))
		.filter(Boolean);

	if (words.length === 0) return fallback;
	if (words.length === 1) {
		return words[0].slice(0, 2).toUpperCase();
	}
	return `${words[0][0]}${words[1][0]}`.toUpperCase();
}

export function isShortCompanyName(companyName: string | null | undefined): boolean {
	const trimmed = typeof companyName === 'string' ? companyName.trim() : '';
	return trimmed.length > 0 && trimmed.length <= SHORT_COMPANY_NAME_MAX_LENGTH;
}
