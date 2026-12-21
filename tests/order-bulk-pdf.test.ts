import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { PDFDocument } from 'pdf-lib';
import {
	buildBulkOrderPdfFilename,
	buildOrderPdfDocument,
	type OrderPdfSourceLine,
	type OrderPdfSourceOrder
} from '../src/lib/orders/order-pdf.ts';
import { mergeOrderPdfBytes, renderOrderPdfBytes } from '../src/lib/orders/order-pdf-renderer.ts';
import {
	buildZipArchive,
	computeCrc32,
	deduplicateZipFilenames
} from '../src/lib/orders/zip-builder.ts';

function makeOrder(id: number, orderNumber: string, lineCount = 1): {
	order: OrderPdfSourceOrder;
	lines: OrderPdfSourceLine[];
} {
	const lines: OrderPdfSourceLine[] = Array.from({ length: lineCount }, (_, idx) => ({
		sku: `SKU-${id}-${idx + 1}`,
		name: `Test Cleaning Product ${id}-${idx + 1}`,
		qty: idx + 1,
		unit_price: 25,
		discount_type: 'percent',
		discount_percent: 0,
		discount_amount: 0,
		coupon_discount: 0,
		line_total: (idx + 1) * 25,
		image_url: null
	}));

	const subtotal = lines.reduce((sum, l) => sum + Number(l.line_total), 0);
	const tax = subtotal * 0.1;

	return {
		order: {
			id,
			order_number: orderNumber,
			maropost_order_id: null,
			order_type: id % 2 === 0 ? 'Sales Order' : 'Quote',
			status: id % 2 === 0 ? 'New' : 'Quote Sent',
			created_at: '2026-12-20T01:30:00.000Z',
			date_required: null,
			purchase_order_number: `PO-${id}`,
			shipping_option: 'North',
			customer_instructions: null,
			billing_company: `Company ${id}`,
			billing_first_name: 'Jane',
			billing_last_name: 'Doe',
			billing_street_address: '10 Main St',
			billing_street_address_2: null,
			billing_suburb_city: 'Wollongong',
			billing_state: 'NSW',
			billing_postal_code: '2500',
			billing_country: 'Australia',
			billing_phone: '02 4227 0000',
			billing_email: `customer${id}@example.com`,
			shipping_company: `Company ${id}`,
			shipping_first_name: 'Jane',
			shipping_last_name: 'Doe',
			shipping_street_address: '10 Main St',
			shipping_street_address_2: null,
			shipping_suburb_city: 'Wollongong',
			shipping_state: 'NSW',
			shipping_postal_code: '2500',
			shipping_country: 'Australia',
			shipping_phone: '02 4227 0000',
			tax_inclusive: false,
			tax_rate: 10,
			product_subtotal: subtotal,
			discount_subtotal: 0,
			shipping_cost: 0,
			surcharge_amount: 0,
			tax_amount: tax,
			grand_total: subtotal + tax
		},
		lines
	};
}

describe('zero-dependency ZIP builder', () => {
	it('computes standard IEEE CRC-32 checksums', () => {
		const encoder = new TextEncoder();
		assert.equal(computeCrc32(new Uint8Array(0)), 0x00000000);
		assert.equal(computeCrc32(encoder.encode('123456789')), 0xcbf43926);
	});

	it('deduplicates, sanitizes, and preserves extensions on ZIP filenames', () => {
		assert.deepEqual(
			deduplicateZipFilenames([
				'Quote-ORD-1.pdf',
				'quote-ord-1.pdf',
				'Quote-ORD-1.pdf',
				'folder/sub\\Quote-ORD-2.pdf',
				'   ',
				'README',
				'readme'
			]),
			[
				'Quote-ORD-1.pdf',
				'quote-ord-1-(2).pdf',
				'Quote-ORD-1-(3).pdf',
				'folder-sub-Quote-ORD-2.pdf',
				'order.pdf',
				'README',
				'readme-(2)'
			]
		);
	});

	it('builds a valid PKZIP STORE archive with UTF-8 flags and matching CRC-32', () => {
		const encoder = new TextEncoder();
		const decoder = new TextDecoder();
		const firstData = encoder.encode('Hello PDF 1');
		const secondData = encoder.encode('Café — second payload');
		const archive = buildZipArchive([
			{ filename: 'Quote-SO-001.pdf', data: firstData, modifiedAt: new Date('2026-12-22T06:00:00Z') },
			{ filename: 'Sales-Order-SO-002.pdf', data: secondData, modifiedAt: new Date('2026-12-22T06:05:00Z') }
		]);

		const view = new DataView(archive.buffer, archive.byteOffset, archive.byteLength);

		// End of Central Directory sits at tail (22 bytes, no comment)
		const eocdOffset = archive.byteLength - 22;
		assert.equal(view.getUint32(eocdOffset, true), 0x06054b50);
		assert.equal(view.getUint16(eocdOffset + 8, true), 2);
		assert.equal(view.getUint16(eocdOffset + 10, true), 2);
		const centralDirSize = view.getUint32(eocdOffset + 12, true);
		const centralDirOffset = view.getUint32(eocdOffset + 16, true);
		assert.equal(centralDirOffset + centralDirSize, eocdOffset);

		// First local header
		assert.equal(view.getUint32(0, true), 0x04034b50);
		assert.equal(view.getUint16(6, true), 0x0800); // UTF-8 bit
		assert.equal(view.getUint16(8, true), 0); // STORE
		assert.equal(view.getUint32(14, true), computeCrc32(firstData));
		assert.equal(view.getUint32(18, true), firstData.byteLength);
		assert.equal(view.getUint32(22, true), firstData.byteLength);
		const firstNameLen = view.getUint16(26, true);
		assert.equal(decoder.decode(archive.subarray(30, 30 + firstNameLen)), 'Quote-SO-001.pdf');
		assert.deepEqual(
			archive.subarray(30 + firstNameLen, 30 + firstNameLen + firstData.byteLength),
			firstData
		);

		// Central directory signatures & second entry filename/CRC
		assert.equal(view.getUint32(centralDirOffset, true), 0x02014b50);
		const firstCdNameLen = view.getUint16(centralDirOffset + 28, true);
		const secondCdOffset = centralDirOffset + 46 + firstCdNameLen;
		assert.equal(view.getUint32(secondCdOffset, true), 0x02014b50);
		assert.equal(view.getUint16(secondCdOffset + 8, true), 0x0800);
		assert.equal(view.getUint32(secondCdOffset + 16, true), computeCrc32(secondData));
		const secondCdNameLen = view.getUint16(secondCdOffset + 28, true);
		assert.equal(
			decoder.decode(archive.subarray(secondCdOffset + 46, secondCdOffset + 46 + secondCdNameLen)),
			'Sales-Order-SO-002.pdf'
		);
	});
});

describe('bulk PDF filenames & merging', () => {
	it('builds single-order passthrough and multi-order combined/zip filenames', () => {
		const fixedNow = new Date('2026-12-22T02:00:00.000Z'); // 2026-12-22 in Australia/Sydney

		assert.equal(
			buildBulkOrderPdfFilename({
				format: 'combined',
				count: 1,
				singleOrderFilename: 'Quote-ORD-00042.pdf',
				now: fixedNow
			}),
			'Quote-ORD-00042.pdf'
		);
		assert.equal(
			buildBulkOrderPdfFilename({
				format: 'combined',
				count: 4,
				now: fixedNow
			}),
			'Orders-Combined-2026-12-22-4.pdf'
		);
		assert.equal(
			buildBulkOrderPdfFilename({
				format: 'zip',
				count: 4,
				now: fixedNow
			}),
			'Orders-PDFs-2026-12-22-4.zip'
		);
		assert.equal(
			buildBulkOrderPdfFilename({
				format: 'zip',
				count: 1,
				singleOrderFilename: 'Quote-ORD-00042.pdf',
				now: fixedNow
			}),
			'Orders-PDFs-2026-12-22-1.zip'
		);
	});

	it('merges multiple rendered order PDFs preserving total page count, passes through single PDF, and rejects empty input', async () => {
		const orderA = makeOrder(1, 'ORD-00001', 2);
		const orderB = makeOrder(2, 'ORD-00002', 20);

		const docA = buildOrderPdfDocument({
			order: orderA.order,
			lines: orderA.lines
		});
		const docB = buildOrderPdfDocument({
			order: orderB.order,
			lines: orderB.lines
		});

		const bytesA = await renderOrderPdfBytes(docA, { logo: null, lineImagesByUrl: {} });
		const bytesB = await renderOrderPdfBytes(docB, { logo: null, lineImagesByUrl: {} });

		const loadedA = await PDFDocument.load(bytesA);
		const loadedB = await PDFDocument.load(bytesB);
		const expectedTotal = loadedA.getPageCount() + loadedB.getPageCount();
		assert.ok(loadedB.getPageCount() >= 2, 'expected second order PDF to span multiple pages');

		const mergedBytes = await mergeOrderPdfBytes([bytesA, bytesB], {
			title: 'Orders-Combined-Test'
		});
		const mergedDoc = await PDFDocument.load(mergedBytes);
		assert.equal(mergedDoc.getPageCount(), expectedTotal);

		const passthrough = await mergeOrderPdfBytes([bytesA]);
		assert.equal(passthrough, bytesA);

		await assert.rejects(() => mergeOrderPdfBytes([]), /At least one PDF document/);
	});
});
