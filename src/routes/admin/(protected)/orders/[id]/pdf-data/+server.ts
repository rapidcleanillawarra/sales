import { json } from '@sveltejs/kit';
import { createDefaultCompanyProfile } from '#lib/company-profile.ts';
import {
	buildOrderPdfDocument,
	buildOrderPdfFilename,
	type OrderPdfDataResponse
} from '#lib/orders/order-pdf.ts';
import { requireAdmin } from '#lib/server/auth.ts';
import { getCompanyProfile } from '#lib/server/company-profile.ts';
import { lookupCatalogImagesBySkus } from '#lib/server/customer-quote.ts';
import { fetchOrderPdfImages } from '#lib/server/order-pdf-images.ts';
import type { RequestHandler } from './$types';

function parseOrderId(raw: string): number | null {
	if (!/^\d+$/.test(raw)) return null;
	const parsed = Number.parseInt(raw, 10);
	return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

export const GET: RequestHandler = async ({ locals, params, url }) => {
	await requireAdmin(locals, url);
	const supabase = locals.supabase!;

	const orderId = parseOrderId(params.id);
	if (!orderId) {
		return json({ ok: false, error: 'Order not found.' }, { status: 404 });
	}

	const [orderRes, linesRes, companyProfile] = await Promise.all([
		supabase.from('orders').select('*').eq('id', orderId).maybeSingle(),
		supabase
			.from('order_lines')
			.select(
				'sku, name, qty, unit_price, discount_type, discount_percent, discount_amount, coupon_discount, line_total, image_url'
			)
			.eq('order_id', orderId)
			.order('sort_order', { ascending: true })
			.order('id', { ascending: true }),
		getCompanyProfile(supabase).catch(() => createDefaultCompanyProfile())
	]);

	if (orderRes.error) {
		return json({ ok: false, error: orderRes.error.message }, { status: 500 });
	}
	if (!orderRes.data) {
		return json({ ok: false, error: 'Order not found.' }, { status: 404 });
	}
	if (linesRes.error) {
		return json({ ok: false, error: linesRes.error.message }, { status: 500 });
	}

	const lines = linesRes.data ?? [];
	const missingImageSkus = [
		...new Set(
			lines
				.filter((line) => !line.image_url?.trim())
				.map((line) => line.sku?.trim() ?? '')
				.filter(Boolean)
		)
	];

	const catalogImageBySku =
		missingImageSkus.length > 0
			? await lookupCatalogImagesBySkus(supabase, missingImageSkus)
			: new Map<string, string | null>();

	const document = buildOrderPdfDocument({
		order: orderRes.data,
		lines,
		catalogImageBySku,
		companyProfile
	});
	const filename = buildOrderPdfFilename(document);
	const skipLogo = url.searchParams.get('skipLogo') === '1';
	const images = await fetchOrderPdfImages({
		logoUrl: skipLogo ? null : document.company.logoUrl,
		lineImageUrls: document.lines.map((line) => line.imageUrl)
	});

	const payload: OrderPdfDataResponse = {
		ok: true,
		document,
		filename,
		images
	};

	return json(payload, {
		headers: {
			'Cache-Control': 'no-store'
		}
	});
};
