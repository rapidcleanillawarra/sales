import type { SupabaseClient } from '@supabase/supabase-js';
import {
	COMPANY_ASSETS_BUCKET,
	createDefaultCompanyProfile,
	validateCompanyLogoContent,
	validateCompanyLogoFile,
	validateCompanyProfileDetails,
	type CompanyProfile,
	type CompanyProfileDetailsInput
} from '#lib/company-profile.ts';
import type { Database } from '#lib/database.types.ts';
import { getSupabaseAdminClient } from './supabase-admin.ts';

type CompanyProfileRow = Database['public']['Tables']['company_profile']['Row'];

const COMPANY_PROFILE_SELECT =
	'company_name, abn_acn, phone, email, website, street_address, street_address_2, suburb_city, state, postal_code, country, logo_path, logo_url, updated_at';

function mapRowToCompanyProfile(row: Partial<CompanyProfileRow> | null | undefined): CompanyProfile {
	if (!row) return createDefaultCompanyProfile();

	return {
		companyName: row.company_name ?? '',
		abnAcn: row.abn_acn ?? '',
		phone: row.phone ?? '',
		email: row.email ?? '',
		website: row.website ?? '',
		streetAddress: row.street_address ?? '',
		streetAddress2: row.street_address_2 ?? '',
		suburbCity: row.suburb_city ?? '',
		state: row.state ?? '',
		postalCode: row.postal_code ?? '',
		country: row.country?.trim() || 'Australia',
		logoPath: row.logo_path ?? null,
		logoUrl: row.logo_url ?? null,
		updatedAt: row.updated_at ?? null
	};
}

async function cleanupCompanyAssetPaths(
	supabase: SupabaseClient<Database>,
	paths: Array<string | null | undefined>
): Promise<void> {
	const filtered = paths.filter((p): p is string => Boolean(p && p.trim()));
	if (filtered.length === 0) return;

	const storageClient = getSupabaseAdminClient() ?? supabase;
	try {
		await storageClient.storage.from(COMPANY_ASSETS_BUCKET).remove(filtered);
	} catch {
		// Best-effort cleanup
	}
}

export async function getCompanyProfile(
	supabase?: SupabaseClient<Database> | null
): Promise<CompanyProfile> {
	const client = supabase ?? getSupabaseAdminClient();
	if (!client) {
		return createDefaultCompanyProfile();
	}

	const { data, error } = await client
		.from('company_profile')
		.select(COMPANY_PROFILE_SELECT)
		.eq('id', true)
		.maybeSingle();

	if (error) {
		throw new Error(`Failed to load company profile: ${error.message}`);
	}

	return mapRowToCompanyProfile(data);
}

export async function saveCompanyProfileDetails(
	supabase: SupabaseClient<Database>,
	input: CompanyProfileDetailsInput & { updatedBy?: string | null }
): Promise<CompanyProfile> {
	const validated = validateCompanyProfileDetails(input);
	if (!validated.ok) {
		throw new Error(validated.error);
	}

	const v = validated.values;
	const { data, error } = await supabase
		.from('company_profile')
		.upsert(
			{
				id: true,
				company_name: v.companyName,
				abn_acn: v.abnAcn,
				phone: v.phone,
				email: v.email,
				website: v.website,
				street_address: v.streetAddress,
				street_address_2: v.streetAddress2,
				suburb_city: v.suburbCity,
				state: v.state,
				postal_code: v.postalCode,
				country: v.country,
				updated_by: input.updatedBy ?? null
			},
			{ onConflict: 'id' }
		)
		.select(COMPANY_PROFILE_SELECT)
		.single();

	if (error) {
		throw new Error(`Failed to save company details: ${error.message}`);
	}

	return mapRowToCompanyProfile(data);
}

export async function uploadCompanyLogo(
	supabase: SupabaseClient<Database>,
	params: {
		file: File;
		updatedBy?: string | null;
	}
): Promise<
	| { ok: true; profile: CompanyProfile }
	| { ok: false; error: string; status: 400 | 500 }
> {
	const fileValidation = validateCompanyLogoFile({
		type: params.file.type,
		size: params.file.size,
		name: params.file.name
	});
	if (!fileValidation.ok) {
		return { ok: false, error: fileValidation.error, status: 400 };
	}

	const bytes = await params.file.arrayBuffer();
	const contentValidation = validateCompanyLogoContent(bytes, fileValidation.mimeType);
	if (!contentValidation.ok) {
		return { ok: false, error: contentValidation.error, status: 400 };
	}

	let previousLogoPath: string | null = null;
	try {
		const { data: existing } = await supabase
			.from('company_profile')
			.select('logo_path')
			.eq('id', true)
			.maybeSingle();
		previousLogoPath = existing?.logo_path ?? null;
	} catch {
		previousLogoPath = null;
	}

	const storageClient = getSupabaseAdminClient() ?? supabase;
	const objectPath = `logos/${crypto.randomUUID()}.${fileValidation.ext}`;

	const { error: uploadError } = await storageClient.storage
		.from(COMPANY_ASSETS_BUCKET)
		.upload(objectPath, bytes, {
			contentType: fileValidation.mimeType,
			cacheControl: '31536000',
			upsert: false
		});

	if (uploadError) {
		return {
			ok: false,
			error: `Failed to upload company logo: ${uploadError.message}`,
			status: 500
		};
	}

	const { data: publicUrlData } = storageClient.storage
		.from(COMPANY_ASSETS_BUCKET)
		.getPublicUrl(objectPath);

	const { data: savedRow, error: saveError } = await supabase
		.from('company_profile')
		.upsert(
			{
				id: true,
				logo_path: objectPath,
				logo_url: publicUrlData.publicUrl,
				updated_by: params.updatedBy ?? null
			},
			{ onConflict: 'id' }
		)
		.select(COMPANY_PROFILE_SELECT)
		.single();

	if (saveError) {
		await cleanupCompanyAssetPaths(supabase, [objectPath]);
		return {
			ok: false,
			error: `Failed to save uploaded logo: ${saveError.message}`,
			status: 500
		};
	}

	if (previousLogoPath && previousLogoPath !== objectPath) {
		await cleanupCompanyAssetPaths(supabase, [previousLogoPath]);
	}

	return {
		ok: true,
		profile: mapRowToCompanyProfile(savedRow)
	};
}

export async function removeCompanyLogo(
	supabase: SupabaseClient<Database>,
	params: {
		updatedBy?: string | null;
	}
): Promise<{ ok: true; profile: CompanyProfile } | { ok: false; error: string }> {
	let previousLogoPath: string | null = null;
	try {
		const { data: existing } = await supabase
			.from('company_profile')
			.select('logo_path')
			.eq('id', true)
			.maybeSingle();
		previousLogoPath = existing?.logo_path ?? null;
	} catch {
		previousLogoPath = null;
	}

	const { data: savedRow, error: updateError } = await supabase
		.from('company_profile')
		.upsert(
			{
				id: true,
				logo_path: null,
				logo_url: null,
				updated_by: params.updatedBy ?? null
			},
			{ onConflict: 'id' }
		)
		.select(COMPANY_PROFILE_SELECT)
		.single();

	if (updateError) {
		return {
			ok: false,
			error: `Failed to remove company logo: ${updateError.message}`
		};
	}

	if (previousLogoPath) {
		await cleanupCompanyAssetPaths(supabase, [previousLogoPath]);
	}

	return {
		ok: true,
		profile: mapRowToCompanyProfile(savedRow)
	};
}
