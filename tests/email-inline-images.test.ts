import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
	buildInlineCompanyLogoImage,
	buildInlineQuoteEmailImages,
	COMPANY_LOGO_INLINE_CID
} from '../src/lib/server/email-inline-images.ts';

describe('email inline image helpers', () => {
	describe('buildInlineCompanyLogoImage', () => {
		it('embeds valid PNG/JPEG/WebP logos as inline CID attachments', async () => {
			const originalFetch = globalThis.fetch;
			const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);
			globalThis.fetch = async () =>
				new Response(pngBytes, {
					status: 200,
					headers: {
						'content-type': 'image/png',
						'content-length': String(pngBytes.byteLength)
					}
				});

			try {
				const result = await buildInlineCompanyLogoImage(
					'https://cdn.example.com/company-assets/logos/logo.png'
				);
				assert.equal(result.logoCid, COMPANY_LOGO_INLINE_CID);
				assert.equal(result.byteLength, pngBytes.byteLength);
				assert.ok(result.attachment);
				assert.equal(result.attachment.name, 'company-logo.png');
				assert.equal(result.attachment.contentType, 'image/png');
				assert.equal(result.attachment.isInline, true);
				assert.equal(result.attachment.contentId, COMPANY_LOGO_INLINE_CID);
				assert.equal(result.attachment.content, Buffer.from(pngBytes).toString('base64'));
			} finally {
				globalThis.fetch = originalFetch;
			}
		});

		it('rejects SVG URLs without calling fetch and rejects image/svg+xml responses', async () => {
			const originalFetch = globalThis.fetch;
			let fetchCount = 0;
			globalThis.fetch = async () => {
				fetchCount += 1;
				return new Response('<svg></svg>', {
					status: 200,
					headers: { 'content-type': 'image/svg+xml' }
				});
			};

			try {
				const svgUrlRes = await buildInlineCompanyLogoImage('https://cdn.example.com/logo.svg?v=1');
				assert.equal(fetchCount, 0);
				assert.equal(svgUrlRes.attachment, null);
				assert.equal(svgUrlRes.logoCid, null);
				assert.equal(svgUrlRes.byteLength, 0);

				const svgMimeRes = await buildInlineCompanyLogoImage('https://cdn.example.com/logo-asset');
				assert.equal(fetchCount, 1);
				assert.equal(svgMimeRes.attachment, null);
				assert.equal(svgMimeRes.logoCid, null);
				assert.equal(svgMimeRes.byteLength, 0);
			} finally {
				globalThis.fetch = originalFetch;
			}
		});

		it('falls back cleanly (null attachment) on HTTP error, network error, or >1MB image', async () => {
			const originalFetch = globalThis.fetch;

			try {
				globalThis.fetch = async () => new Response('Not Found', { status: 404 });
				const notFound = await buildInlineCompanyLogoImage('https://cdn.example.com/logo.png');
				assert.deepEqual(notFound, { attachment: null, logoCid: null, byteLength: 0 });

				globalThis.fetch = async () => {
					throw new Error('Network unreachable');
				};
				const netErr = await buildInlineCompanyLogoImage('https://cdn.example.com/logo.png');
				assert.deepEqual(netErr, { attachment: null, logoCid: null, byteLength: 0 });

				const oversized = new Uint8Array(1_000_001);
				globalThis.fetch = async () =>
					new Response(oversized, {
						status: 200,
						headers: {
							'content-type': 'image/png',
							'content-length': String(oversized.byteLength)
						}
					});
				const tooLarge = await buildInlineCompanyLogoImage('https://cdn.example.com/logo.png');
				assert.deepEqual(tooLarge, { attachment: null, logoCid: null, byteLength: 0 });
			} finally {
				globalThis.fetch = originalFetch;
			}
		});
	});

	describe('buildInlineQuoteEmailImages with reservedBytes', () => {
		it('budgets reservedBytes first so logo + thumbnails stay within 2.4MB', async () => {
			const originalFetch = globalThis.fetch;
			const thumbBytes = new Uint8Array(450_000);
			globalThis.fetch = async () =>
				new Response(thumbBytes, {
					status: 200,
					headers: {
						'content-type': 'image/jpeg',
						'content-length': String(thumbBytes.byteLength)
					}
				});

			try {
				// Reserve 1,800,000 bytes -> remaining budget is 600,000 -> only 1 of 2 450KB thumbnails fits
				const result = await buildInlineQuoteEmailImages(
					['https://cdn.example.com/a.jpg', 'https://cdn.example.com/b.jpg'],
					{ reservedBytes: 1_800_000 }
				);
				assert.equal(result.attachments.length, 1);
				assert.equal(Object.keys(result.cidByUrl).length, 1);
				assert.ok(result.cidByUrl['https://cdn.example.com/a.jpg']);
				assert.equal(result.cidByUrl['https://cdn.example.com/b.jpg'], undefined);
			} finally {
				globalThis.fetch = originalFetch;
			}
		});

		it('supports maxTotalBytes override and short-circuits without fetching when reservedBytes reaches maxTotalBytes', async () => {
			const originalFetch = globalThis.fetch;
			let fetchCount = 0;
			const thumbBytes = new Uint8Array(400_000);
			globalThis.fetch = async () => {
				fetchCount += 1;
				return new Response(thumbBytes, {
					status: 200,
					headers: {
						'content-type': 'image/jpeg',
						'content-length': String(thumbBytes.byteLength)
					}
				});
			};

			try {
				// Reserve 2,400,000 bytes against a 2,850,000 maxTotalBytes -> 450,000 left -> 1 thumbnail fits
				const partial = await buildInlineQuoteEmailImages(
					['https://cdn.example.com/a.jpg', 'https://cdn.example.com/b.jpg'],
					{ reservedBytes: 2_400_000, maxTotalBytes: 2_850_000 }
				);
				assert.equal(fetchCount, 2);
				assert.equal(partial.attachments.length, 1);

				// Reserve >= maxTotalBytes -> zero network fetches
				fetchCount = 0;
				const skipped = await buildInlineQuoteEmailImages(
					['https://cdn.example.com/a.jpg'],
					{ reservedBytes: 2_850_000, maxTotalBytes: 2_850_000 }
				);
				assert.equal(fetchCount, 0);
				assert.equal(skipped.attachments.length, 0);
				assert.deepEqual(skipped.cidByUrl, {});
			} finally {
				globalThis.fetch = originalFetch;
			}
		});
	});
});
