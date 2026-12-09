import type { SupabaseClient } from '@supabase/supabase-js';
import { createDefaultCompanyProfile } from '#lib/company-profile.ts';
import type { Database } from '#lib/database.types.ts';
import { toEmailCompanyBranding, type EmailCompanyBranding } from '#lib/orders/email-branding.ts';
import { getCompanyProfile } from './company-profile.ts';
import { buildInlineCompanyLogoImage } from './email-inline-images.ts';
import type { EmailAttachment } from './microsoft-graph-email.ts';

export interface LoadedCompanyEmailBranding {
	branding: EmailCompanyBranding;
	attachment: EmailAttachment | null;
	byteLength: number;
}

export async function loadCompanyEmailBranding(
	supabase?: SupabaseClient<Database> | null,
	options: { inlineLogo?: boolean } = {}
): Promise<LoadedCompanyEmailBranding> {
	const profile = await getCompanyProfile(supabase).catch(() => createDefaultCompanyProfile());
	const baseBranding = toEmailCompanyBranding(profile);

	if (!options.inlineLogo || !baseBranding.logoUrl) {
		return {
			branding: baseBranding,
			attachment: null,
			byteLength: 0
		};
	}

	const inline = await buildInlineCompanyLogoImage(baseBranding.logoUrl);
	return {
		branding: inline.logoCid ? { ...baseBranding, logoCid: inline.logoCid } : baseBranding,
		attachment: inline.attachment,
		byteLength: inline.byteLength
	};
}
