export const USER_PROFILE_FIELD_LIMITS = {
	fullName: 120,
	contactNumber: 40,
	position: 100
} as const;

export interface NormalizedUserProfileFields {
	fullName: string | null;
	contactNumber: string | null;
	position: string | null;
}

export type UserProfileFieldsValidationResult =
	| {
			ok: true;
			values: NormalizedUserProfileFields;
	  }
	| {
			ok: false;
			error: string;
	  };

const CONTACT_NUMBER_PATTERN = /^[0-9+\-().\s/]+(?:\s*(?:ext\.?|x)\s*[0-9]+)?$/i;

function normalizeText(value: unknown): string {
	return typeof value === 'string' ? value.trim() : '';
}

export function validateUserProfileFields(raw: {
	fullName?: unknown;
	contactNumber?: unknown;
	position?: unknown;
}): UserProfileFieldsValidationResult {
	const fullName = normalizeText(raw.fullName);
	const contactNumber = normalizeText(raw.contactNumber);
	const position = normalizeText(raw.position);

	if (fullName.length > USER_PROFILE_FIELD_LIMITS.fullName) {
		return {
			ok: false,
			error: `Full name cannot exceed ${USER_PROFILE_FIELD_LIMITS.fullName} characters.`
		};
	}

	if (position.length > USER_PROFILE_FIELD_LIMITS.position) {
		return {
			ok: false,
			error: `Position cannot exceed ${USER_PROFILE_FIELD_LIMITS.position} characters.`
		};
	}

	if (contactNumber.length > USER_PROFILE_FIELD_LIMITS.contactNumber) {
		return {
			ok: false,
			error: `Contact number cannot exceed ${USER_PROFILE_FIELD_LIMITS.contactNumber} characters.`
		};
	}

	if (contactNumber && (!/\d/.test(contactNumber) || !CONTACT_NUMBER_PATTERN.test(contactNumber))) {
		return {
			ok: false,
			error: 'Enter a valid contact number (digits, spaces, +, -, (), or ext).'
		};
	}

	return {
		ok: true,
		values: {
			fullName: fullName || null,
			contactNumber: contactNumber || null,
			position: position || null
		}
	};
}
