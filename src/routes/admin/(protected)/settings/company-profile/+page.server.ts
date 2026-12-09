import { fail } from '@sveltejs/kit';
import {
	createDefaultCompanyProfile,
	validateCompanyProfileDetails,
	type CompanyProfile,
	type CompanyProfileDetailsInput
} from '#lib/company-profile.ts';
import { requireRole } from '#lib/server/auth.ts';
import {
	getCompanyProfile,
	removeCompanyLogo,
	saveCompanyProfileDetails,
	uploadCompanyLogo
} from '#lib/server/company-profile.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, url }) => {
	await requireRole(locals, url, ['superadmin']);

	let profile: CompanyProfile = createDefaultCompanyProfile();
	let loadError: string | null = null;

	try {
		profile = await getCompanyProfile(locals.supabase);
	} catch (err) {
		loadError = err instanceof Error ? err.message : 'Failed to load company profile.';
	}

	return {
		profile,
		loadError
	};
};

function readDetailsFromFormData(formData: FormData): CompanyProfileDetailsInput {
	return {
		companyName: String(formData.get('company_name') ?? ''),
		abnAcn: String(formData.get('abn_acn') ?? ''),
		phone: String(formData.get('phone') ?? ''),
		email: String(formData.get('email') ?? ''),
		website: String(formData.get('website') ?? ''),
		streetAddress: String(formData.get('street_address') ?? ''),
		streetAddress2: String(formData.get('street_address_2') ?? ''),
		suburbCity: String(formData.get('suburb_city') ?? ''),
		state: String(formData.get('state') ?? ''),
		postalCode: String(formData.get('postal_code') ?? ''),
		country: String(formData.get('country') ?? '')
	};
}

export const actions: Actions = {
	uploadLogo: async ({ locals, url, request }) => {
		const admin = await requireRole(locals, url, ['superadmin']);

		if (!locals.supabase) {
			return fail(500, {
				action: 'uploadLogo' as const,
				uploadSuccess: false as const,
				uploadError: 'Database client is unavailable.'
			});
		}

		const formData = await request.formData();
		const entry = formData.get('company_logo');

		if (
			entry === null ||
			typeof entry === 'string' ||
			(typeof File !== 'undefined' && !(entry instanceof File)) ||
			(entry.size === 0 && !entry.name)
		) {
			return fail(400, {
				action: 'uploadLogo' as const,
				uploadSuccess: false as const,
				uploadError: 'Select an image file to upload.'
			});
		}

		const result = await uploadCompanyLogo(locals.supabase, {
			file: entry,
			updatedBy: admin.user.id
		});

		if (!result.ok) {
			return fail(result.status, {
				action: 'uploadLogo' as const,
				uploadSuccess: false as const,
				uploadError: result.error
			});
		}

		return {
			action: 'uploadLogo' as const,
			uploadSuccess: true as const,
			logoUrl: result.profile.logoUrl,
			updatedAt: result.profile.updatedAt
		};
	},

	removeLogo: async ({ locals, url }) => {
		const admin = await requireRole(locals, url, ['superadmin']);

		if (!locals.supabase) {
			return fail(500, {
				action: 'removeLogo' as const,
				removeSuccess: false as const,
				removeError: 'Database client is unavailable.'
			});
		}

		const result = await removeCompanyLogo(locals.supabase, {
			updatedBy: admin.user.id
		});

		if (!result.ok) {
			return fail(500, {
				action: 'removeLogo' as const,
				removeSuccess: false as const,
				removeError: result.error
			});
		}

		return {
			action: 'removeLogo' as const,
			removeSuccess: true as const,
			updatedAt: result.profile.updatedAt
		};
	},

	saveDetails: async ({ locals, url, request }) => {
		const admin = await requireRole(locals, url, ['superadmin']);
		const formData = await request.formData();
		const rawDetails = readDetailsFromFormData(formData);
		const validation = validateCompanyProfileDetails(rawDetails);

		if (!validation.ok) {
			return fail(400, {
				action: 'saveDetails' as const,
				saveSuccess: false as const,
				saveError: validation.error,
				fieldErrors: validation.fieldErrors,
				values: validation.values
			});
		}

		if (!locals.supabase) {
			return fail(500, {
				action: 'saveDetails' as const,
				saveSuccess: false as const,
				saveError: 'Database client is unavailable.',
				fieldErrors: {} as Record<string, string>,
				values: validation.values
			});
		}

		try {
			const saved = await saveCompanyProfileDetails(locals.supabase, {
				...validation.values,
				updatedBy: admin.user.id
			});

			return {
				action: 'saveDetails' as const,
				saveSuccess: true as const,
				profile: saved
			};
		} catch (err) {
			const message = err instanceof Error ? err.message : 'Failed to save company details.';
			return fail(500, {
				action: 'saveDetails' as const,
				saveSuccess: false as const,
				saveError: message,
				fieldErrors: {} as Record<string, string>,
				values: validation.values
			});
		}
	}
};
