import { json } from '@sveltejs/kit';
import { validateLineImageFile } from '#lib/orders/line-images.ts';
import { requireRole } from '#lib/server/auth.ts';
import { MaropostApiError } from '#lib/server/maropost.ts';
import { createMaropostProduct } from '#lib/server/maropost-products.ts';
import {
	cleanupUploadedOrderLineImages,
	uploadOrderLineImages
} from '#lib/server/order-line-images.ts';
import { getSupabaseAdminClient } from '#lib/server/supabase-admin.ts';
import { recordOrderHistoryEvent, resolveHistoryActor } from '#lib/server/order-history.ts';
import type { RequestHandler } from './$types';

function readText(value: unknown): string {
	return typeof value === 'string' ? value.trim() : '';
}

function readBoolean(value: unknown): boolean {
	if (typeof value === 'boolean') return value;
	if (typeof value === 'string') {
		const normalized = value.trim().toLowerCase();
		return normalized === 'true' || normalized === '1' || normalized === 'on';
	}
	return false;
}

function readNumber(value: unknown): number {
	if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
	if (typeof value === 'string') {
		const trimmed = value.trim();
		if (!trimmed) return 0;
		const parsed = Number(trimmed);
		return Number.isFinite(parsed) ? parsed : 0;
	}
	return 0;
}

function readOptionalPositiveInt(value: unknown): number | null {
	if (typeof value === 'number') {
		return Number.isSafeInteger(value) && value > 0 ? value : null;
	}
	if (typeof value === 'string') {
		const trimmed = value.trim();
		if (!/^\d+$/.test(trimmed)) return null;
		const parsed = Number.parseInt(trimmed, 10);
		return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
	}
	return null;
}

export const POST: RequestHandler = async ({ request, locals, url, fetch }) => {
	const { user, role } = await requireRole(locals, url, ['superadmin']);
	const readClient = locals.supabase!;
	const writeClient = getSupabaseAdminClient() ?? readClient;

	let sku = '';
	let name = '';
	let brand = '';
	let supplier_id = '';
	let supplier_name = '';
	let buy_price = 0;
	let unit_price = 0;
	let tax_free = false;
	let image_url: string | null = null;
	let order_id: number | null = null;
	let order_line_id: number | null = null;
	let uploadedImageFile: File | null = null;

	const contentType = request.headers.get('content-type') ?? '';

	if (contentType.includes('multipart/form-data')) {
		let formData: FormData;
		try {
			formData = await request.formData();
		} catch {
			return json({ error: 'Invalid form submission.' }, { status: 400 });
		}

		sku = readText(formData.get('sku'));
		name = readText(formData.get('name'));
		brand = readText(formData.get('brand'));
		supplier_id = readText(formData.get('supplier_id'));
		supplier_name = readText(formData.get('supplier_name'));
		buy_price = readNumber(formData.get('buy_price'));
		unit_price = readNumber(formData.get('unit_price'));
		tax_free = readBoolean(formData.get('tax_free'));
		order_id = readOptionalPositiveInt(formData.get('order_id'));
		order_line_id = readOptionalPositiveInt(formData.get('order_line_id'));
		const rawImageUrl = readText(formData.get('image_url'));
		image_url = rawImageUrl || null;

		const rawImage = formData.get('image');
		if (rawImage instanceof File && rawImage.size > 0) {
			uploadedImageFile = rawImage;
		}
	} else {
		let body: Record<string, unknown>;
		try {
			body = (await request.json()) as Record<string, unknown>;
		} catch {
			return json({ error: 'Invalid JSON request body.' }, { status: 400 });
		}

		sku = readText(body.sku);
		name = readText(body.name);
		brand = readText(body.brand);
		supplier_id = readText(body.supplier_id);
		supplier_name = readText(body.supplier_name);
		buy_price = readNumber(body.buy_price);
		unit_price = readNumber(body.unit_price);
		tax_free = readBoolean(body.tax_free);
		order_id = readOptionalPositiveInt(body.order_id);
		order_line_id = readOptionalPositiveInt(body.order_line_id);
		const rawImageUrl = readText(body.image_url);
		image_url = rawImageUrl || null;
	}

	let uploadedPaths: string[] = [];

	if (uploadedImageFile) {
		const validation = validateLineImageFile({
			type: uploadedImageFile.type,
			size: uploadedImageFile.size,
			name: uploadedImageFile.name
		});
		if (!validation.ok) {
			return json({ error: validation.error }, { status: 400 });
		}

		const uploadMap = new Map([
			[
				'create-line',
				{
					file: uploadedImageFile,
					mimeType: validation.mimeType,
					ext: validation.ext
				}
			]
		]);

		const uploadResult = await uploadOrderLineImages(writeClient, uploadMap);
		if (!uploadResult.ok) {
			return json({ error: uploadResult.error }, { status: 500 });
		}

		uploadedPaths = uploadResult.uploadedPaths;
		image_url = uploadResult.urlsByClientKey.get('create-line') ?? image_url;
	}

	try {
		const result = await createMaropostProduct({
			writeClient,
			fetch,
			supplierName: supplier_name,
			orderId: order_id,
			orderLineId: order_line_id,
			createdBy: user.id,
			input: {
				sku,
				name,
				brand,
				supplier_id,
				buy_price,
				unit_price,
				tax_free,
				image_url
			}
		});

		if (!result.ok) {
			await cleanupUploadedOrderLineImages(writeClient, uploadedPaths);
			return json(
				{
					error: result.error,
					...(result.alreadyExists ? { alreadyExists: true } : {})
				},
				{ status: result.status }
			);
		}

		if (order_id) {
			const actor = await resolveHistoryActor(readClient, user, role);
			await recordOrderHistoryEvent(readClient, {
				orderId: order_id,
				eventType: 'maropost_product_created',
				category: 'maropost',
				severity: 'info',
				title: 'Created product in Maropost',
				description: `${sku} — ${name}`,
				actor,
				metadata: {
					sku,
					model: name,
					brand,
					supplierName: supplier_name || null,
					maropostInventoryId: result.inventoryId ?? null
				}
			});
		}

		return json(result);
	} catch (err) {
		await cleanupUploadedOrderLineImages(writeClient, uploadedPaths);
		const message =
			err instanceof MaropostApiError || err instanceof Error
				? err.message
				: 'Failed to create product in Maropost.';
		const status = err instanceof MaropostApiError ? 502 : 500;
		return json({ error: message }, { status });
	}
};
