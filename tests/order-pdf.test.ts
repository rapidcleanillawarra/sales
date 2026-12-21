import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { PDFDocument } from 'pdf-lib';
import { ORDER_STATUS_OPTIONS } from '../src/lib/orders/constants.ts';
import {
	buildOrderPdfDocument,
	buildOrderPdfFilename,
	formatOrderLineDiscount,
	resolveOrderPdfHeaderMeta,
	sanitizePdfText,
	type OrderPdfSourceLine,
	type OrderPdfSourceOrder
} from '../src/lib/orders/order-pdf.ts';
import { renderOrderPdfBytes } from '../src/lib/orders/order-pdf-renderer.ts';

// Minimal valid 1x1 PNG (emerald pixel)
const SAMPLE_PNG_BYTES = Buffer.from(
	'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
	'base64'
);

// Minimal valid 1x1 JPEG
const SAMPLE_JPEG_BYTES = Buffer.from(
	'/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=',
	'base64'
);

function createBaseOrder(overrides?: Partial<OrderPdfSourceOrder>): OrderPdfSourceOrder {
	return {
		id: 42,
		order_number: 'ORD-00042',
		maropost_order_id: null,
		order_type: 'Quote',
		status: 'Quote Sent',
		created_at: '2026-12-20T01:30:00.000Z',
		date_required: '2026-12-28',
		purchase_order_number: 'PO-9001',
		shipping_option: 'North',
		customer_instructions: 'Please deliver to rear loading dock.',
		billing_company: 'Harbour Cleaning Co',
		billing_first_name: 'Jane',
		billing_last_name: 'Smith',
		billing_street_address: '10 Crown Street',
		billing_street_address_2: 'Suite 4',
		billing_suburb_city: 'Wollongong',
		billing_state: 'NSW',
		billing_postal_code: '2500',
		billing_country: 'Australia',
		billing_phone: '02 4227 1111',
		billing_email: 'accounts@harbourcleaning.example',
		shipping_company: 'Harbour Cleaning Co',
		shipping_first_name: 'John',
		shipping_last_name: 'Doe',
		shipping_street_address: '15 Warehouse Rd',
		shipping_street_address_2: null,
		shipping_suburb_city: 'Unanderra',
		shipping_state: 'NSW',
		shipping_postal_code: '2526',
		shipping_country: 'Australia',
		shipping_phone: '0400 123 456',
		tax_inclusive: false,
		tax_rate: 10,
		product_subtotal: 245,
		discount_subtotal: 25,
		shipping_cost: 20,
		surcharge_amount: 0,
		tax_amount: 24,
		grand_total: 264,
		...overrides
	};
}

function createSampleLines(): OrderPdfSourceLine[] {
	return [
		{
			sku: 'CLN-001',
			name: 'Heavy Duty Floor Cleaner 5L',
			qty: 2,
			unit_price: 50,
			discount_type: 'percent',
			discount_percent: 10,
			discount_amount: 0,
			coupon_discount: 0,
			line_total: 90,
			image_url: 'https://cdn.example.com/cleaner.png'
		},
		{
			sku: 'MOP-002',
			name: 'Commercial Microfibre Mop Head',
			qty: 3,
			unit_price: 50,
			discount_type: 'amount',
			discount_percent: 0,
			discount_amount: 10,
			coupon_discount: 5,
			line_total: 135,
			image_url: null
		}
	];
}

describe('order PDF helpers', () => {
	describe('resolveOrderPdfHeaderMeta', () => {
		it('maps all 15 ORDER_STATUS_OPTIONS correctly', () => {
			const hiddenBadgeQuoteStatuses = [
				'For Review',
				'Under Review',
				'Quote Ready',
				'Quote',
				'Quote Sent',
				'Quote Adjustment'
			];

			for (const status of ORDER_STATUS_OPTIONS) {
				const meta = resolveOrderPdfHeaderMeta({ orderType: 'Sales Order', status });

				if (hiddenBadgeQuoteStatuses.includes(status)) {
					assert.equal(meta.documentTitle, 'QUOTE', `Expected QUOTE for ${status}`);
					assert.equal(meta.referenceLabel, 'Quote Ref');
					assert.equal(meta.dateLabel, 'Quote Date');
					assert.equal(meta.statusBadge, null, `Expected hidden badge for ${status}`);
					assert.equal(meta.isCancelled, false);
				} else if (status === 'Quote Approved') {
					assert.equal(meta.documentTitle, 'QUOTE');
					assert.deepEqual(meta.statusBadge, { label: 'APPROVED', tone: 'emerald' });
					assert.equal(meta.isCancelled, false);
				} else if (status === 'Cancelled') {
					assert.equal(meta.documentTitle, 'SALES ORDER');
					assert.deepEqual(meta.statusBadge, { label: 'CANCELLED', tone: 'red' });
					assert.equal(meta.isCancelled, true);
				} else if (status === 'Backorder') {
					assert.equal(meta.documentTitle, 'SALES ORDER');
					assert.deepEqual(meta.statusBadge, { label: 'BACKORDER', tone: 'amber' });
					assert.equal(meta.isCancelled, false);
				} else if (status === 'Completed' || status === 'Dispatched') {
					assert.equal(meta.documentTitle, 'SALES ORDER');
					assert.deepEqual(meta.statusBadge, {
						label: status.toUpperCase(),
						tone: 'emerald'
					});
					assert.equal(meta.isCancelled, false);
				} else {
					assert.equal(meta.documentTitle, 'SALES ORDER');
					assert.deepEqual(meta.statusBadge, {
						label: status.toUpperCase(),
						tone: 'slate'
					});
					assert.equal(meta.isCancelled, false);
				}
			}

			const cancelledQuote = resolveOrderPdfHeaderMeta({
				orderType: 'Quote',
				status: 'Cancelled'
			});
			assert.equal(cancelledQuote.documentTitle, 'QUOTE');
			assert.equal(cancelledQuote.referenceLabel, 'Quote Ref');
			assert.equal(cancelledQuote.isCancelled, true);
		});
	});

	describe('buildOrderPdfFilename', () => {
		it('builds clean filenames for Quote, Sales Order, Maropost IDs, and special characters', () => {
			assert.equal(
				buildOrderPdfFilename({
					orderId: 42,
					displayOrderNumber: 'ORD-00042',
					headerMeta: resolveOrderPdfHeaderMeta({ orderType: 'Quote', status: 'For Review' })
				}),
				'Quote-ORD-00042.pdf'
			);
			assert.equal(
				buildOrderPdfFilename({
					orderId: 42,
					displayOrderNumber: 'N12345',
					headerMeta: resolveOrderPdfHeaderMeta({ orderType: 'Sales Order', status: 'Dispatched' })
				}),
				'Sales-Order-N12345.pdf'
			);
			assert.equal(
				buildOrderPdfFilename({
					orderId: 7,
					displayOrderNumber: 'ORD / 2026: *test*?',
					headerMeta: resolveOrderPdfHeaderMeta({ orderType: 'Sales Order', status: 'New' })
				}),
				'Sales-Order-ORD-2026-test.pdf'
			);
			assert.equal(
				buildOrderPdfFilename({
					orderId: 99,
					displayOrderNumber: '///',
					headerMeta: resolveOrderPdfHeaderMeta({ orderType: 'Quote', status: 'Quote' })
				}),
				'Order-99.pdf'
			);
		});
	});

	describe('sanitizePdfText', () => {
		it('normalizes whitespace/symbols and strips non-WinAnsi emojis safely', () => {
			const input = '📦 Deliver\u00a0here\t→ Dock A ✓\u200b (2×5L − $5) — “Urgent”\r\nLine 2 😀';
			const result = sanitizePdfText(input);

			assert.equal(result.includes('📦'), false);
			assert.equal(result.includes('😀'), false);
			assert.equal(result.includes('\u200b'), false);
			assert.equal(result.includes('\t'), false);
			assert.equal(result.includes('\r'), false);
			assert.equal(result, ' Deliver here -> Dock A OK (2x5L - $5) — “Urgent”\nLine 2 ');
		});
	});

	describe('formatOrderLineDiscount', () => {
		it('handles percent, fixed amount, coupon, and combined discounts', () => {
			assert.deepEqual(
				formatOrderLineDiscount({ discount_type: 'percent', discount_percent: 12.5 }),
				{ label: '12.5%', hasDiscount: true }
			);
			assert.deepEqual(
				formatOrderLineDiscount({ discount_type: 'amount', discount_amount: 15 }),
				{ label: '-$15.00', hasDiscount: true }
			);
			assert.deepEqual(
				formatOrderLineDiscount({
					discount_type: 'percent',
					discount_percent: 10,
					coupon_discount: 5
				}),
				{ label: '10% + -$5.00', hasDiscount: true }
			);
			assert.deepEqual(formatOrderLineDiscount({}), { label: '—', hasDiscount: false });
		});
	});

	describe('buildOrderPdfDocument', () => {
		it('uses fallback catalog images and excludes all internal-only fields', () => {
			const orderWithInternal = {
				...createBaseOrder({ maropost_order_id: 'N7788' }),
				internal_notes: 'SECRET INTERNAL NOTE',
				amount_paid: 100,
				amount_owed: 164
			};
			const linesWithInternal = createSampleLines().map((line) => ({
				...line,
				buy_price: 12.34,
				line_note: 'Internal warehouse note',
				warehouse: 'Rapidclean',
				status: 'Backorder'
			}));
			const catalogImages = new Map<string, string | null>([
				['mop-002', 'https://cdn.example.com/mop.jpg']
			]);

			const doc = buildOrderPdfDocument({
				order: orderWithInternal,
				lines: linesWithInternal,
				catalogImageBySku: catalogImages,
				companyProfile: {
					companyName: 'RapidClean Illawarra',
					abnAcn: '12 345 678 901',
					phone: '(02) 4227 2833',
					email: 'orders@rapidcleanillawarra.com.au',
					website: 'https://rapidcleanillawarra.com.au',
					streetAddress: '112a Industrial Road',
					suburbCity: 'Oak Flats',
					state: 'NSW',
					postalCode: '2529',
					country: 'Australia',
					logoUrl: 'https://cdn.example.com/logo.png'
				}
			});

			assert.equal(doc.displayOrderNumber, 'N7788');
			assert.equal(doc.lines[1].imageUrl, 'https://cdn.example.com/mop.jpg');
			assert.equal(doc.hasDiscounts, true);
			assert.equal(doc.grandTotalTaxLabel, 'incl. GST');

			const rawJson = JSON.stringify(doc);
			assert.equal(rawJson.includes('SECRET INTERNAL NOTE'), false);
			assert.equal(rawJson.includes('Internal warehouse note'), false);
			assert.equal(rawJson.includes('buy_price'), false);
			assert.equal(rawJson.includes('buyPrice'), false);
			assert.equal(rawJson.includes('internal_notes'), false);
			assert.equal(rawJson.includes('internalNotes'), false);
			assert.equal(rawJson.includes('line_note'), false);
			assert.equal(rawJson.includes('lineNote'), false);
			assert.equal(rawJson.includes('warehouse'), false);
			assert.equal(rawJson.includes('amount_paid'), false);
			assert.equal(rawJson.includes('amountPaid'), false);
			assert.equal(rawJson.includes('amount_owed'), false);
			assert.equal(rawJson.includes('amountOwed'), false);
			assert.equal(rawJson.includes('backorders'), false);
		});
	});
});

describe('renderOrderPdfBytes', () => {
	it('generates a valid 1-page Quote PDF', async () => {
		const doc = buildOrderPdfDocument({
			order: createBaseOrder({ status: 'For Review' }),
			lines: createSampleLines(),
			companyProfile: { companyName: 'RapidClean Illawarra', phone: '(02) 4227 2833' }
		});
		const bytes = await renderOrderPdfBytes(doc);
		assert.ok(bytes.byteLength > 500);

		const parsed = await PDFDocument.load(bytes);
		assert.equal(parsed.getPageCount(), 1);
		assert.equal(parsed.getTitle(), 'QUOTE ORD-00042');
	});

	it('embeds PNG logo and JPEG product thumbnails on a Sales Order PDF', async () => {
		const doc = buildOrderPdfDocument({
			order: createBaseOrder({
				order_type: 'Sales Order',
				status: 'Dispatched',
				maropost_order_id: 'N12345'
			}),
			lines: [
				{
					sku: 'CLN-001',
					name: 'Floor Cleaner',
					qty: 1,
					unit_price: 100,
					line_total: 100,
					image_url: 'https://cdn.example.com/cleaner.jpg'
				}
			],
			companyProfile: {
				companyName: 'RapidClean Illawarra',
				logoUrl: 'https://cdn.example.com/logo.png'
			}
		});

		const bytes = await renderOrderPdfBytes(doc, {
			logo: { format: 'png', bytes: SAMPLE_PNG_BYTES },
			lineImagesByUrl: {
				'https://cdn.example.com/cleaner.jpg': { format: 'jpg', bytes: SAMPLE_JPEG_BYTES }
			}
		});
		const parsed = await PDFDocument.load(bytes);
		assert.equal(parsed.getPageCount(), 1);
		assert.equal(parsed.getTitle(), 'SALES ORDER N12345');
	});

	it('renders Cancelled and empty-lines orders cleanly', async () => {
		const doc = buildOrderPdfDocument({
			order: createBaseOrder({
				order_type: 'Quote',
				status: 'Cancelled',
				product_subtotal: 0,
				discount_subtotal: 0,
				shipping_cost: 0,
				tax_amount: 0,
				grand_total: 0
			}),
			lines: [],
			companyProfile: { companyName: 'RapidClean Illawarra' }
		});
		const bytes = await renderOrderPdfBytes(doc);
		const parsed = await PDFDocument.load(bytes);
		assert.equal(parsed.getPageCount(), 1);
	});

	it('paginates cleanly across multiple pages with Unicode emojis and long instructions', async () => {
		const manyLines: OrderPdfSourceLine[] = Array.from({ length: 35 }, (_, idx) => ({
			sku: `SKU-${String(idx + 1).padStart(3, '0')}`,
			name: `Commercial Cleaning Product #${idx + 1} → Heavy Duty ✓ 📦`,
			qty: idx + 1,
			unit_price: 25.5,
			discount_type: idx % 3 === 0 ? 'percent' : 'amount',
			discount_percent: idx % 3 === 0 ? 5 : 0,
			discount_amount: idx % 3 === 0 ? 0 : 2,
			line_total: Number(((idx + 1) * 25.5).toFixed(2)),
			image_url: null
		}));

		const longInstructions = Array.from(
			{ length: 20 },
			(_, idx) => `Note ${idx + 1}: Deliver to bay → B${idx + 1} ✓ Please call ahead! 📞`
		).join('\n');

		const doc = buildOrderPdfDocument({
			order: createBaseOrder({
				order_type: 'Sales Order',
				status: 'Completed',
				customer_instructions: longInstructions
			}),
			lines: manyLines,
			companyProfile: {
				companyName: 'RapidClean Illawarra',
				abnAcn: '12 345 678 901',
				phone: '(02) 4227 2833',
				email: 'orders@rapidcleanillawarra.com.au',
				website: 'https://rapidcleanillawarra.com.au'
			}
		});

		const bytes = await renderOrderPdfBytes(doc);
		const parsed = await PDFDocument.load(bytes);
		assert.ok(parsed.getPageCount() > 1, `Expected multiple pages, got ${parsed.getPageCount()}`);
	});
});
