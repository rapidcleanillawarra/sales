import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
	QUOTE_ATTACHMENT_MAX_FILES,
	QUOTE_ATTACHMENT_MAX_SINGLE_BYTES,
	QUOTE_ATTACHMENT_MAX_TOTAL_BYTES,
	deduplicateQuoteAttachmentNames,
	formatAttachmentFileSize,
	sanitizeQuoteAttachmentName,
	validateQuoteAttachmentBatch,
	validateQuoteAttachmentFile
} from '../src/lib/orders/quote-attachments.ts';

describe('quote-attachments', () => {
	describe('formatAttachmentFileSize', () => {
		it('formats bytes, kilobytes, and megabytes cleanly', () => {
			assert.equal(formatAttachmentFileSize(0), '0 B');
			assert.equal(formatAttachmentFileSize(512), '512 B');
			assert.equal(formatAttachmentFileSize(1536), '1.5 KB');
			assert.equal(formatAttachmentFileSize(150 * 1024), '150 KB');
			assert.equal(formatAttachmentFileSize(1.5 * 1024 * 1024), '1.50 MB');
		});
	});

	describe('sanitizeQuoteAttachmentName', () => {
		it('strips directory paths, control chars, quotes, and caps length while preserving extension', () => {
			assert.equal(
				sanitizeQuoteAttachmentName('C:\\fakepath\\My "Quote"\nSpec.PDF', 'pdf'),
				'My QuoteSpec.pdf'
			);
			assert.equal(sanitizeQuoteAttachmentName('../secret/notes.txt', 'txt'), 'notes.txt');
			assert.equal(sanitizeQuoteAttachmentName('...   ', 'pdf'), 'attachment.pdf');

			const longStem = 'a'.repeat(150);
			const truncated = sanitizeQuoteAttachmentName(`${longStem}.docx`, 'docx');
			assert.ok(truncated.length <= 120);
			assert.ok(truncated.endsWith('.docx'));
		});
	});

	describe('validateQuoteAttachmentFile', () => {
		it('accepts PDFs, images, Office documents, CSV, TXT, and ZIP', () => {
			const cases = [
				{ name: 'brochure.pdf', type: 'application/pdf', size: 1024, expectedType: 'application/pdf' },
				{ name: 'photo.jpg', type: 'image/jpeg', size: 2048, expectedType: 'image/jpeg' },
				{ name: 'photo.png', type: 'image/png', size: 2048, expectedType: 'image/png' },
				{ name: 'photo.webp', type: 'image/webp', size: 2048, expectedType: 'image/webp' },
				{ name: 'anim.gif', type: 'image/gif', size: 2048, expectedType: 'image/gif' },
				{
					name: 'proposal.docx',
					type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
					size: 4096,
					expectedType:
						'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
				},
				{
					name: 'pricing.xlsx',
					type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
					size: 4096,
					expectedType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
				},
				{
					name: 'deck.pptx',
					type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
					size: 4096,
					expectedType:
						'application/vnd.openxmlformats-officedocument.presentationml.presentation'
				},
				{ name: 'items.csv', type: 'text/csv', size: 512, expectedType: 'text/csv' },
				{ name: 'notes.txt', type: 'text/plain; charset=utf-8', size: 128, expectedType: 'text/plain' },
				{ name: 'bundle.zip', type: 'application/x-zip-compressed', size: 4096, expectedType: 'application/zip' }
			];

			for (const testCase of cases) {
				const result = validateQuoteAttachmentFile({
					name: testCase.name,
					type: testCase.type,
					size: testCase.size
				});
				assert.equal(result.ok, true, `Expected ${testCase.name} to be valid`);
				if (result.ok) {
					assert.equal(result.meta.contentType, testCase.expectedType);
					assert.equal(result.meta.size, testCase.size);
				}
			}
		});

		it('infers MIME type from extension when browser provides empty string or application/octet-stream', () => {
			const emptyMime = validateQuoteAttachmentFile({
				name: 'spec.pdf',
				type: '',
				size: 1000
			});
			assert.equal(emptyMime.ok, true);
			if (emptyMime.ok) {
				assert.equal(emptyMime.meta.contentType, 'application/pdf');
			}

			const octetMime = validateQuoteAttachmentFile({
				name: 'sheet.xlsx',
				type: 'application/octet-stream',
				size: 2000
			});
			assert.equal(octetMime.ok, true);
			if (octetMime.ok) {
				assert.equal(
					octetMime.meta.contentType,
					'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
				);
			}

			const windowsCsv = validateQuoteAttachmentFile({
				name: 'export.csv',
				type: 'application/vnd.ms-excel',
				size: 300
			});
			assert.equal(windowsCsv.ok, true);
			if (windowsCsv.ok) {
				assert.equal(windowsCsv.meta.contentType, 'text/csv');
			}
		});

		it('rejects empty files, oversized files, and disallowed or spoofed extensions', () => {
			const emptyRes = validateQuoteAttachmentFile({
				name: 'empty.pdf',
				type: 'application/pdf',
				size: 0
			});
			assert.equal(emptyRes.ok, false);

			const oversizedRes = validateQuoteAttachmentFile({
				name: 'huge.pdf',
				type: 'application/pdf',
				size: QUOTE_ATTACHMENT_MAX_SINGLE_BYTES + 1
			});
			assert.equal(oversizedRes.ok, false);
			if (!oversizedRes.ok) {
				assert.match(oversizedRes.error, /2\.50 MB/);
			}

			for (const bad of [
				{ name: 'payload.exe', type: 'application/x-msdownload', size: 100 },
				{ name: 'spoofed.exe', type: 'text/plain', size: 100 },
				{ name: 'script.js', type: 'text/javascript', size: 100 },
				{ name: 'page.html', type: 'text/html', size: 100 },
				{ name: 'vector.svg', type: 'image/svg+xml', size: 100 }
			]) {
				const res = validateQuoteAttachmentFile(bad);
				assert.equal(res.ok, false, `Expected ${bad.name} (${bad.type}) to be rejected`);
			}
		});
	});

	describe('validateQuoteAttachmentBatch & deduplicateQuoteAttachmentNames', () => {
		it('enforces max file count and total combined byte limit', () => {
			const tooManyFiles = Array.from({ length: QUOTE_ATTACHMENT_MAX_FILES + 1 }, (_, idx) => ({
				name: `doc-${idx}.pdf`,
				type: 'application/pdf',
				size: 1024
			}));
			const countRes = validateQuoteAttachmentBatch(tooManyFiles);
			assert.equal(countRes.ok, false);
			if (!countRes.ok) {
				assert.match(countRes.error, /at most 10 files/i);
			}

			const halfPlusOne = Math.floor(QUOTE_ATTACHMENT_MAX_TOTAL_BYTES / 2) + 10;
			const tooHeavyBatch = validateQuoteAttachmentBatch([
				{ name: 'a.pdf', type: 'application/pdf', size: halfPlusOne },
				{ name: 'b.pdf', type: 'application/pdf', size: halfPlusOne }
			]);
			assert.equal(tooHeavyBatch.ok, false);
			if (!tooHeavyBatch.ok) {
				assert.match(tooHeavyBatch.error, /exceeds/i);
			}
		});

		it('disambiguates duplicate sanitized filenames case-insensitively', () => {
			const deduped = deduplicateQuoteAttachmentNames([
				{ sanitizedName: 'spec.pdf', contentType: 'application/pdf', extension: 'pdf', size: 100 },
				{ sanitizedName: 'Spec.PDF', contentType: 'application/pdf', extension: 'pdf', size: 200 },
				{ sanitizedName: 'spec.pdf', contentType: 'application/pdf', extension: 'pdf', size: 300 }
			]);
			assert.deepEqual(
				deduped.map((item) => item.sanitizedName),
				['spec.pdf', 'Spec (2).PDF', 'spec (3).pdf']
			);

			const batchRes = validateQuoteAttachmentBatch([
				{ name: 'folder1/quote.pdf', type: 'application/pdf', size: 500 },
				{ name: 'folder2/quote.pdf', type: 'application/pdf', size: 600 }
			]);
			assert.equal(batchRes.ok, true);
			if (batchRes.ok) {
				assert.equal(batchRes.totalBytes, 1100);
				assert.deepEqual(
					batchRes.items.map((item) => item.sanitizedName),
					['quote.pdf', 'quote (2).pdf']
				);
			}
		});
	});
});
