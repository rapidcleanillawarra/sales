import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
	BROCHURE_MAX_FILE_BYTES,
	BROCHURE_MAX_THUMBNAIL_BYTES,
	normalizeQuoteBrochureSnapshots,
	parseBrochureSkusInput,
	parseBrochureTagsInput,
	partitionSuggestedBrochures,
	resolveQuoteBrochureDeliveryPlan,
	validateBrochureFile,
	validateBrochureMetadata,
	validateBrochureThumbnailFile,
	type BrochureRecord
} from '../src/lib/orders/brochures.ts';

function makeBrochure(overrides: Partial<BrochureRecord> = {}): BrochureRecord {
	return {
		id: 1,
		title: 'Scrubber Catalogue',
		description: 'Floor care range',
		category: 'Product Catalogue',
		brand: 'Nilfisk',
		tags: ['floor care'],
		linkedSkus: [],
		fileName: 'scrubber-catalogue.pdf',
		filePath: 'files/abc.pdf',
		fileUrl: 'https://cdn.example.com/storage/v1/object/public/brochures/files/abc.pdf',
		contentType: 'application/pdf',
		fileSize: 500_000,
		thumbnailPath: null,
		thumbnailUrl: null,
		isActive: true,
		uploadedBy: null,
		uploadedByName: 'Sales User',
		createdAt: '2026-12-15T00:00:00Z',
		updatedAt: '2026-12-15T00:00:00Z',
		...overrides
	};
}

describe('brochures domain helpers', () => {
	describe('validateBrochureFile & validateBrochureThumbnailFile', () => {
		it('accepts supported PDF, image, and Office formats up to 25 MB', () => {
			const cases = [
				{ name: 'catalog.pdf', type: 'application/pdf', size: 1024 },
				{ name: 'flyer.jpg', type: 'image/jpeg', size: 2048 },
				{ name: 'flyer.png', type: 'image/png', size: 2048 },
				{ name: 'flyer.webp', type: 'image/webp', size: 2048 },
				{
					name: 'spec.docx',
					type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
					size: 4096
				},
				{
					name: 'deck.pptx',
					type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
					size: 4096
				},
				{
					name: 'pricelist.xlsx',
					type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
					size: BROCHURE_MAX_FILE_BYTES
				}
			];

			for (const entry of cases) {
				const res = validateBrochureFile(entry);
				assert.equal(res.ok, true, `Expected ${entry.name} to be valid`);
			}
		});

		it('infers MIME type from extension when browser gives empty type or octet-stream', () => {
			const res = validateBrochureFile({
				name: 'manual.pdf',
				type: 'application/octet-stream',
				size: 1234
			});
			assert.equal(res.ok, true);
			if (res.ok) {
				assert.equal(res.meta.contentType, 'application/pdf');
				assert.equal(res.meta.extension, 'pdf');
			}
		});

		it('rejects empty, oversized (>25 MB), and dangerous/spoofed brochure files', () => {
			assert.equal(
				validateBrochureFile({ name: 'empty.pdf', type: 'application/pdf', size: 0 }).ok,
				false
			);
			assert.equal(
				validateBrochureFile({
					name: 'huge.pdf',
					type: 'application/pdf',
					size: BROCHURE_MAX_FILE_BYTES + 1
				}).ok,
				false
			);
			assert.equal(
				validateBrochureFile({ name: 'evil.exe', type: 'application/pdf', size: 100 }).ok,
				false
			);
			assert.equal(
				validateBrochureFile({ name: 'vector.svg', type: 'image/svg+xml', size: 100 }).ok,
				false
			);
			assert.equal(
				validateBrochureFile({ name: 'page.html', type: 'text/html', size: 100 }).ok,
				false
			);
		});

		it('validates optional cover thumbnails (JPG/PNG/WebP up to 2 MB)', () => {
			assert.equal(
				validateBrochureThumbnailFile({
					name: 'cover.png',
					type: 'image/png',
					size: BROCHURE_MAX_THUMBNAIL_BYTES
				}).ok,
				true
			);
			assert.equal(
				validateBrochureThumbnailFile({
					name: 'cover.png',
					type: 'image/png',
					size: BROCHURE_MAX_THUMBNAIL_BYTES + 1
				}).ok,
				false
			);
			assert.equal(
				validateBrochureThumbnailFile({
					name: 'cover.pdf',
					type: 'application/pdf',
					size: 1024
				}).ok,
				false
			);
		});
	});

	describe('metadata, tags, and SKU parsing', () => {
		it('parses deduplicated tags and uppercased SKUs', () => {
			assert.deepEqual(
				parseBrochureTagsInput(' Floor Care, battery , floor care,\n2026 Promo '),
				['Floor Care', 'battery', '2026 Promo']
			);
			assert.deepEqual(parseBrochureSkusInput('ktl-m, KTL-M\n abc-123 '), [
				'KTL-M',
				'ABC-123'
			]);
		});

		it('validates brochure metadata and defaults blank category', () => {
			const invalid = validateBrochureMetadata({ title: '   ' });
			assert.equal(invalid.ok, false);

			const valid = validateBrochureMetadata({
				title: '  Nilfisk   SC250 Spec  ',
				description: 'Compact scrubber',
				category: '',
				brand: 'Nilfisk',
				tags: 'scrubber, compact',
				linkedSkus: 'sc250, SC250'
			});
			assert.equal(valid.ok, true);
			if (valid.ok) {
				assert.equal(valid.values.title, 'Nilfisk SC250 Spec');
				assert.equal(valid.values.category, 'Product Catalogue');
				assert.deepEqual(valid.values.linkedSkus, ['SC250']);
				assert.deepEqual(valid.values.tags, ['scrubber', 'compact']);
			}
		});
	});

	describe('partitionSuggestedBrochures', () => {
		it('matches SKUs case-insensitively and sorts by match count descending', () => {
			const b1 = makeBrochure({ id: 1, title: 'One Match', linkedSkus: ['SKU-A'] });
			const b2 = makeBrochure({ id: 2, title: 'Two Matches', linkedSkus: ['SKU-A', 'SKU-B'] });
			const b3 = makeBrochure({ id: 3, title: 'Unrelated', linkedSkus: ['SKU-Z'] });

			const partitioned = partitionSuggestedBrochures([b1, b2, b3], ['sku-a', 'sku-b']);
			assert.deepEqual(
				partitioned.suggested.map((b) => b.id),
				[2, 1]
			);
			assert.deepEqual(
				partitioned.other.map((b) => b.id),
				[3]
			);
			assert.deepEqual(partitioned.matchedSkusByBrochureId[2], ['SKU-A', 'SKU-B']);
		});
	});

	describe('resolveQuoteBrochureDeliveryPlan', () => {
		it('attaches small brochures under 2.5 MB, auto-links overflowing ones, and honors forceLink', () => {
			const small = makeBrochure({ id: 1, title: 'Small Sheet', fileSize: 800_000 });
			const medium = makeBrochure({ id: 2, title: 'Medium Sheet', fileSize: 500_000 });
			const large = makeBrochure({ id: 3, title: 'Big Catalogue', fileSize: 5_000_000 });

			const plan = resolveQuoteBrochureDeliveryPlan({
				selectedBrochures: [
					{ brochure: small, forceLink: false },
					{ brochure: medium, forceLink: true },
					{ brochure: large, forceLink: false }
				],
				localAttachmentsTotalBytes: 1_200_000,
				maxEmailAttachmentBytes: 2_621_440
			});

			assert.equal(plan.attachedBrochures.length, 1);
			assert.equal(plan.attachedBrochures[0].brochure.id, 1);
			assert.equal(plan.linkedBrochures.length, 2);

			const mediumItem = plan.items.find((item) => item.brochure.id === 2)!;
			assert.equal(mediumItem.deliveryMode, 'link');
			assert.equal(mediumItem.forceLink, true);
			assert.equal(mediumItem.autoLinkedDueToSize, false);
			assert.equal(mediumItem.canAttachAsFile, true);

			const largeItem = plan.items.find((item) => item.brochure.id === 3)!;
			assert.equal(largeItem.deliveryMode, 'link');
			assert.equal(largeItem.autoLinkedDueToSize, true);
			assert.equal(largeItem.canAttachAsFile, false);
			assert.equal(plan.totalAttachmentBytes, 2_000_000);
		});
	});

	describe('normalizeQuoteBrochureSnapshots', () => {
		it('parses valid snapshot entries and filters invalid/unsafe ones', () => {
			const parsed = normalizeQuoteBrochureSnapshots([
				{
					id: 5,
					title: 'Safety Data Sheet',
					fileName: 'sds.pdf',
					fileUrl: 'https://cdn.example.com/sds.pdf',
					contentType: 'application/pdf',
					fileSize: 42000,
					category: 'Safety Data Sheet (SDS)',
					thumbnailUrl: null,
					deliveryMode: 'attachment'
				},
				{
					id: 6,
					title: 'Bad URL',
					fileName: 'bad.pdf',
					fileUrl: 'javascript:alert(1)',
					contentType: 'application/pdf',
					fileSize: 100
				}
			]);

			assert.equal(parsed.length, 1);
			assert.equal(parsed[0].id, 5);
			assert.equal(parsed[0].deliveryMode, 'attachment');
		});
	});
});
