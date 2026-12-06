import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
	ORDER_LINE_IMAGE_MAX_BYTES,
	buildLineImageFieldName,
	extractAndValidateLineImageUploads,
	validateLineImageFile
} from '../src/lib/orders/line-images.ts';

describe('requested product line images', () => {
	describe('validateLineImageFile', () => {
		it('accepts supported image mime types within 5 MB limit', () => {
			for (const [type, expectedExt] of [
				['image/jpeg', 'jpg'],
				['image/jpg', 'jpg'],
				['image/png', 'png'],
				['image/webp', 'webp'],
				['image/gif', 'gif']
			] as const) {
				const res = validateLineImageFile({ type, size: 1024, name: `photo.${expectedExt}` });
				assert.equal(res.ok, true);
				if (res.ok) {
					assert.equal(res.ext, expectedExt);
				}
			}
		});

		it('falls back to filename extension when browser leaves file.type empty', () => {
			const res = validateLineImageFile({ type: '', size: 2048, name: 'requested.webp' });
			assert.equal(res.ok, true);
			if (res.ok) {
				assert.equal(res.ext, 'webp');
				assert.equal(res.mimeType, 'image/webp');
			}
		});

		it('rejects empty files, oversized files, and unsupported types', () => {
			const emptyRes = validateLineImageFile({ type: 'image/png', size: 0, name: 'empty.png' });
			assert.equal(emptyRes.ok, false);

			const bigRes = validateLineImageFile({
				type: 'image/png',
				size: ORDER_LINE_IMAGE_MAX_BYTES + 1,
				name: 'huge.png'
			});
			assert.equal(bigRes.ok, false);
			if (!bigRes.ok) {
				assert.match(bigRes.error, /5 MB or smaller/);
			}

			const svgRes = validateLineImageFile({
				type: 'image/svg+xml',
				size: 512,
				name: 'vector.svg'
			});
			assert.equal(svgRes.ok, false);
			if (!svgRes.ok) {
				assert.match(svgRes.error, /Only JPG, PNG, WebP, or GIF/);
			}
		});
	});

	describe('extractAndValidateLineImageUploads', () => {
		it('extracts valid uploaded files matched by line clientKey and ignores unrelated fields', () => {
			const fd = new FormData();
			const pngFile = new File([new Uint8Array([137, 80, 78, 71])], 'sample.png', {
				type: 'image/png'
			});
			fd.set(buildLineImageFieldName('line-1'), pngFile);
			fd.set(buildLineImageFieldName('orphan-line'), pngFile);

			const result = extractAndValidateLineImageUploads(fd, [
				{ clientKey: 'line-1' },
				{ clientKey: 'line-2' }
			]);
			assert.equal(result.ok, true);
			if (!result.ok) return;

			assert.equal(result.filesByClientKey.size, 1);
			const line1Upload = result.filesByClientKey.get('line-1');
			assert.ok(line1Upload);
			assert.equal(line1Upload.ext, 'png');
			assert.equal(line1Upload.mimeType, 'image/png');
			assert.equal(result.filesByClientKey.has('orphan-line'), false);
		});

		it('returns a line-numbered error when an invalid file is submitted', () => {
			const fd = new FormData();
			const badFile = new File([new Uint8Array([1, 2, 3])], 'doc.pdf', {
				type: 'application/pdf'
			});
			fd.set(buildLineImageFieldName('line-2'), badFile);

			const result = extractAndValidateLineImageUploads(fd, [
				{ clientKey: 'line-1' },
				{ clientKey: 'line-2' }
			]);
			assert.equal(result.ok, false);
			if (result.ok) return;

			assert.match(result.error, /^Order line #2:/);
		});
	});
});
