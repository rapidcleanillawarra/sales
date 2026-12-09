export const DEFAULT_COMPANY_BRAND_NAME = 'Rapid Clean Illawarra';

export interface EmailCompanyBranding {
	companyName?: string | null;
	logoUrl?: string | null;
	website?: string | null;
	logoCid?: string | null;
}

function escapeHtml(value: string): string {
	return value
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&#39;');
}

export function resolveEmailCompanyName(companyName?: string | null): string {
	return companyName?.trim() || DEFAULT_COMPANY_BRAND_NAME;
}

export function isEmailCompatibleLogoUrl(url: string | null | undefined): string | null {
	if (typeof url !== 'string') return null;
	const trimmed = url.trim();
	if (!trimmed || trimmed.length > 1000 || !/^https?:\/\//i.test(trimmed)) {
		return null;
	}
	try {
		const parsed = new URL(trimmed);
		if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
			return null;
		}
		if (/\.svg$/i.test(parsed.pathname)) {
			return null;
		}
		return trimmed;
	} catch {
		return null;
	}
}

export function sanitizeEmailWebsiteUrl(url: string | null | undefined): string | null {
	if (typeof url !== 'string') return null;
	const trimmed = url.trim();
	if (!trimmed || trimmed.length > 500 || !/^https?:\/\//i.test(trimmed)) {
		return null;
	}
	try {
		const parsed = new URL(trimmed);
		if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
			return null;
		}
		return trimmed;
	} catch {
		return null;
	}
}

export function toEmailCompanyBranding(
	profile:
		| {
				companyName?: string | null;
				logoUrl?: string | null;
				website?: string | null;
		  }
		| null
		| undefined,
	logoCid?: string | null
): EmailCompanyBranding {
	return {
		companyName: profile?.companyName?.trim() || null,
		logoUrl: isEmailCompatibleLogoUrl(profile?.logoUrl),
		website: sanitizeEmailWebsiteUrl(profile?.website),
		logoCid: logoCid?.trim() || null
	};
}

export function resolveEmailLogoSrc(branding?: EmailCompanyBranding | null): string | null {
	const safeLogoUrl = isEmailCompatibleLogoUrl(branding?.logoUrl);
	if (!safeLogoUrl) return null;
	const cid = branding?.logoCid?.trim();
	if (cid) {
		return `cid:${cid}`;
	}
	return safeLogoUrl;
}

export function renderEmailLogoHtml(branding?: EmailCompanyBranding | null): string {
	const src = resolveEmailLogoSrc(branding);
	if (!src) return '';

	const companyName = resolveEmailCompanyName(branding?.companyName);
	const imgHtml = `<img src="${escapeHtml(src)}" alt="${escapeHtml(companyName)}" height="40" style="display:block;max-height:44px;max-width:220px;width:auto;height:auto;border:0;outline:none;text-decoration:none;" />`;
	const safeWebsite = sanitizeEmailWebsiteUrl(branding?.website);

	if (safeWebsite) {
		return `<a href="${escapeHtml(safeWebsite)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;text-decoration:none;border:0;">${imgHtml}</a>`;
	}

	return imgHtml;
}

export function renderEmailBrandBarTableRow(
	branding?: EmailCompanyBranding | null,
	options?: { padding?: string }
): string {
	const logoHtml = renderEmailLogoHtml(branding);
	if (!logoHtml) return '';

	const padding = options?.padding ?? '16px 24px';
	return [
		'<tr>',
		`<td style="background-color:#ffffff;padding:${padding};border-bottom:1px solid #e2e8f0;text-align:left;">`,
		logoHtml,
		'</td>',
		'</tr>'
	].join('\n');
}

export function renderEmailBrandBarDiv(branding?: EmailCompanyBranding | null): string {
	const logoHtml = renderEmailLogoHtml(branding);
	if (!logoHtml) return '';

	return [
		'    <div style="background-color:#ffffff;padding:16px 24px;border-bottom:1px solid #e2e8f0;text-align:left;">',
		`      ${logoHtml}`,
		'    </div>'
	].join('\n');
}
