import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
	COMPANY_LOGO_MAX_BYTES,
	COMPANY_PROFILE_FIELD_LIMITS,
	getCompanyInitials,
	isShortCompanyName,
	validateCompanyLogoContent,
	validateCompanyLogoFile,
	validateCompanyProfileDetails
} from '../src/lib/company-profile.ts';

describe('company profile helpers', () => {
	describe('validateCompanyLogoFile', () => {
		it('accepts supported MIME types within 2 MB limit', () => {
			for (const [type, expectedExt] of [
				['image/png', 'png'],
				['image/jpeg', 'jpg'],
				['image/jpg', 'jpg'],
				['image/webp', 'webp'],
				['image/svg+xml', 'svg']
			] as const) {
				const res = validateCompanyLogoFile({ type, size: 1024, name: `logo.${expectedExt}` });
				assert.equal(res.ok, true);
				if (res.ok) {
					assert.equal(res.ext, expectedExt);
				}
			}
		});

		it('falls back to filename extension when file.type is empty', () => {
			const res = validateCompanyLogoFile({ type: '', size: 2048, name: 'brand-mark.svg' });
			assert.equal(res.ok, true);
			if (res.ok) {
				assert.equal(res.ext, 'svg');
				assert.equal(res.mimeType, 'image/svg+xml');
			}
		});

		it('rejects empty files, oversized files, and unsupported MIME types', () => {
			const emptyRes = validateCompanyLogoFile({ type: 'image/png', size: 0, name: 'empty.png' });
			assert.equal(emptyRes.ok, false);

			const bigRes = validateCompanyLogoFile({
				type: 'image/png',
				size: COMPANY_LOGO_MAX_BYTES + 1,
				name: 'huge.png'
			});
			assert.equal(bigRes.ok, false);
			if (!bigRes.ok) {
				assert.match(bigRes.error, /2 MB or smaller/);
			}

			for (const [type, name] of [
				['image/gif', 'anim.gif'],
				['application/pdf', 'brand.pdf']
			]) {
				const badTypeRes = validateCompanyLogoFile({ type, size: 512, name });
				assert.equal(badTypeRes.ok, false);
				if (!badTypeRes.ok) {
					assert.match(badTypeRes.error, /Only PNG, JPG, WebP, or SVG/);
				}
			}
		});
	});

	describe('validateCompanyLogoContent', () => {
		it('accepts valid PNG, JPEG, WebP signatures and clean SVG', () => {
			const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
			assert.equal(validateCompanyLogoContent(png, 'image/png').ok, true);

			const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
			assert.equal(validateCompanyLogoContent(jpg, 'image/jpeg').ok, true);

			const webp = new TextEncoder().encode('RIFF\x00\x00\x00\x00WEBP');
			assert.equal(validateCompanyLogoContent(webp, 'image/webp').ok, true);

			const svg = new TextEncoder().encode(
				'<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" /></svg>'
			);
			assert.equal(validateCompanyLogoContent(svg, 'image/svg+xml').ok, true);
		});

		it('rejects mismatched binary signatures and unsafe SVG active content', () => {
			const fakePng = new TextEncoder().encode('not-a-png');
			assert.equal(validateCompanyLogoContent(fakePng, 'image/png').ok, false);

			const scriptSvg = new TextEncoder().encode(
				'<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'
			);
			const scriptRes = validateCompanyLogoContent(scriptSvg, 'image/svg+xml');
			assert.equal(scriptRes.ok, false);

			const onloadSvg = new TextEncoder().encode(
				'<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><circle r="5"/></svg>'
			);
			assert.equal(validateCompanyLogoContent(onloadSvg, 'image/svg+xml').ok, false);

			const jsHrefSvg = new TextEncoder().encode(
				'<svg xmlns="http://www.w3.org/2000/svg"><a href="javascript:alert(1)"><text>x</text></a></svg>'
			);
			assert.equal(validateCompanyLogoContent(jsHrefSvg, 'image/svg+xml').ok, false);

			const foreignObjSvg = new TextEncoder().encode(
				'<svg xmlns="http://www.w3.org/2000/svg"><foreignObject><div>x</div></foreignObject></svg>'
			);
			assert.equal(validateCompanyLogoContent(foreignObjSvg, 'image/svg+xml').ok, false);
		});
	});

	describe('validateCompanyProfileDetails', () => {
		it('trims values, normalizes bare website domains, and defaults empty country to Australia', () => {
			const res = validateCompanyProfileDetails({
				companyName: '  Rapid Clean Illawarra  ',
				abnAcn: ' 12 345 678 901 ',
				phone: ' (02) 4200 0000 ',
				email: ' sales@rapidcleanillawarra.com.au ',
				website: ' rapidcleanillawarra.com.au ',
				streetAddress: ' 123 Princes Hwy ',
				streetAddress2: '',
				suburbCity: ' Wollongong ',
				state: ' NSW ',
				postalCode: ' 2500 ',
				country: ''
			});

			assert.equal(res.ok, true);
			if (!res.ok) return;

			assert.equal(res.values.companyName, 'Rapid Clean Illawarra');
			assert.equal(res.values.website, 'https://rapidcleanillawarra.com.au');
			assert.equal(res.values.country, 'Australia');
			assert.equal(res.values.email, 'sales@rapidcleanillawarra.com.au');
		});

		it('rejects invalid emails, javascript website schemes, and oversized fields', () => {
			const badEmail = validateCompanyProfileDetails({
				email: 'not-an-email'
			});
			assert.equal(badEmail.ok, false);
			if (!badEmail.ok) {
				assert.ok(badEmail.fieldErrors.email);
			}

			const badWebsite = validateCompanyProfileDetails({
				website: 'javascript:alert(1)'
			});
			assert.equal(badWebsite.ok, false);
			if (!badWebsite.ok) {
				assert.ok(badWebsite.fieldErrors.website);
			}

			const tooLongName = validateCompanyProfileDetails({
				companyName: 'A'.repeat(COMPANY_PROFILE_FIELD_LIMITS.companyName + 1)
			});
			assert.equal(tooLongName.ok, false);
			if (!tooLongName.ok) {
				assert.ok(tooLongName.fieldErrors.companyName);
			}
		});
	});

	describe('getCompanyInitials and isShortCompanyName', () => {
		it('derives initials cleanly and falls back when blank', () => {
			assert.equal(getCompanyInitials('', 'SA'), 'SA');
			assert.equal(getCompanyInitials('   ', 'SA'), 'SA');
			assert.equal(getCompanyInitials('RapidClean'), 'RA');
			assert.equal(getCompanyInitials('Rapid Clean Illawarra'), 'RC');
			assert.equal(getCompanyInitials('A'), 'A');
		});

		it('identifies short vs long company names for sidebar pairing', () => {
			assert.equal(isShortCompanyName(''), false);
			assert.equal(isShortCompanyName('RapidClean'), true);
			assert.equal(isShortCompanyName('12345678901234567890'), true);
			assert.equal(isShortCompanyName('Rapid Clean Illawarra Pty Ltd'), false);
		});
	});
});
