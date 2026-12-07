import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database, Json } from '#lib/database.types.ts';
import { calculateLineMetrics, calculateOrderTotals } from '#lib/orders/calculations.ts';
import { ORDER_FIELD_LIMITS, type ProductSearchOption } from '#lib/orders/constants.ts';
import {
	normalizeMaropostStockResults,
	type ProductStockInfo
} from '#lib/orders/product-stock.ts';
import {
	buildMaropostAddItemPayload,
	buildMaropostCreatedProductLogRecord,
	extractMaropostCustomerGroupIds,
	getMissingMaropostProductFields,
	normalizeMaropostHttpImageUrl,
	normalizeMaropostSkuCheckResults,
	type CreateMaropostProductFields,
	type MaropostSkuConflict
} from '#lib/orders/requested-product-meta.ts';
import {
	addMaropostItem,
	getMaropostConfig,
	getMaropostItems,
	type MaropostItem
} from './maropost.ts';

async function fetchMaropostItemsBySkuBatches(params: {
	fetch: typeof fetch;
	skus: readonly string[];
	maxSkus: number;
	outputSelector: string[];
}): Promise<{
	configured: boolean;
	items: MaropostItem[];
}> {
	if (!getMaropostConfig().isConfigured) {
		return {
			configured: false,
			items: []
		};
	}

	const uniqueByLower = new Map<string, string>();
	for (const rawSku of params.skus) {
		if (typeof rawSku !== 'string') continue;
		const trimmed = rawSku.trim();
		if (!trimmed) continue;
		const lower = trimmed.toLowerCase();
		if (!uniqueByLower.has(lower)) {
			uniqueByLower.set(lower, trimmed);
			if (uniqueByLower.size >= params.maxSkus) break;
		}
	}

	const deduplicated = [...uniqueByLower.values()];
	if (deduplicated.length === 0) {
		return {
			configured: true,
			items: []
		};
	}

	const allItems: MaropostItem[] = [];
	const chunkSize = 50;
	for (let i = 0; i < deduplicated.length; i += chunkSize) {
		const chunk = deduplicated.slice(i, i + chunkSize);
		const response = await getMaropostItems(
			{
				SKU: chunk,
				Limit: Math.max(chunk.length, 50),
				OutputSelector: params.outputSelector
			},
			{ fetch: params.fetch }
		);
		if (Array.isArray(response.Item) && response.Item.length > 0) {
			allItems.push(...response.Item);
		}
	}

	return {
		configured: true,
		items: allItems
	};
}

export async function checkMaropostSkusExist(params: {
	fetch: typeof fetch;
	skus: readonly string[];
}): Promise<{
	configured: boolean;
	existing: Record<string, MaropostSkuConflict>;
}> {
	const result = await fetchMaropostItemsBySkuBatches({
		fetch: params.fetch,
		skus: params.skus,
		maxSkus: 100,
		outputSelector: ['InventoryID', 'SKU', 'Model', 'IsActive']
	});

	if (!result.configured) {
		return {
			configured: false,
			existing: {}
		};
	}

	return {
		configured: true,
		existing: normalizeMaropostSkuCheckResults(result.items)
	};
}

export async function fetchMaropostProductStock(params: {
	fetch: typeof fetch;
	skus: readonly string[];
}): Promise<{
	configured: boolean;
	stockBySku: Record<string, ProductStockInfo>;
}> {
	const result = await fetchMaropostItemsBySkuBatches({
		fetch: params.fetch,
		skus: params.skus,
		maxSkus: 200,
		outputSelector: [
			'SKU',
			'Virtual',
			'AvailableSellQuantity',
			'CommittedQuantity',
			'PreOrderQuantity',
			'WarehouseQuantity'
		]
	});

	if (!result.configured) {
		return {
			configured: false,
			stockBySku: {}
		};
	}

	return {
		configured: true,
		stockBySku: normalizeMaropostStockResults(result.items)
	};
}

export type CreateMaropostProductResult =
	| {
			ok: true;
			product: ProductSearchOption;
			inventoryId: string | null;
			imageUrl: string | null;
			logId: number | null;
			catalogWarning?: string;
			logWarning?: string;
			orderSyncWarning?: string;
	  }
	| {
			ok: false;
			status: number;
			error: string;
			alreadyExists?: boolean;
	  };

export async function fetchMaropostCustomerGroupIds(params: {
	fetch: typeof fetch;
}): Promise<string[]> {
	const response = await getMaropostItems(
		{
			SKU: ['customer_groups'],
			OutputSelector: ['PriceGroups']
		},
		{ fetch: params.fetch }
	);

	return extractMaropostCustomerGroupIds(response.Item ?? []);
}

async function syncOrderLineWithCreatedProduct(params: {
	writeClient: SupabaseClient<Database>;
	orderId: number;
	orderLineId: number;
	sku: string;
	name: string;
	buyPrice: number;
	unitPrice: number;
	taxFree: boolean;
	imageUrl: string | null;
}): Promise<string | null> {
	const [orderRes, linesRes] = await Promise.all([
		params.writeClient
			.from('orders')
			.select(
				'id, tax_inclusive, tax_rate, shipping_cost, shipping_discount_amount, tax_free_shipping, surcharge_percent, amount_paid'
			)
			.eq('id', params.orderId)
			.maybeSingle(),
		params.writeClient
			.from('order_lines')
			.select(
				'id, qty, unit_price, discount_type, discount_percent, discount_amount, coupon_discount, tax_free'
			)
			.eq('order_id', params.orderId)
	]);

	if (orderRes.error) {
		return `Created in Maropost, but failed to load order for line sync: ${orderRes.error.message}`;
	}
	if (linesRes.error) {
		return `Created in Maropost, but failed to load order lines for sync: ${linesRes.error.message}`;
	}
	if (!orderRes.data) {
		return null;
	}

	const dbLines = linesRes.data ?? [];
	const targetLine = dbLines.find((row) => row.id === params.orderLineId);
	if (!targetLine) {
		return null;
	}

	const targetDiscountType = targetLine.discount_type === 'amount' ? 'amount' : 'percent';
	const updatedLineMetrics = calculateLineMetrics({
		qty: targetLine.qty,
		unit_price: params.unitPrice,
		discount_type: targetDiscountType,
		discount_percent: targetLine.discount_percent,
		discount_amount: targetLine.discount_amount,
		coupon_discount: targetLine.coupon_discount,
		tax_free: params.taxFree
	});

	const { error: lineUpdateError } = await params.writeClient
		.from('order_lines')
		.update({
			sku: params.sku,
			name: params.name,
			buy_price: params.buyPrice,
			unit_price: params.unitPrice,
			tax_free: params.taxFree,
			image_url: params.imageUrl,
			line_total: updatedLineMetrics.lineTotal
		})
		.eq('id', params.orderLineId)
		.eq('order_id', params.orderId);

	if (lineUpdateError) {
		return `Created in Maropost, but failed to update order line: ${lineUpdateError.message}`;
	}

	const totals = calculateOrderTotals(
		dbLines.map((row) =>
			row.id === params.orderLineId
				? {
						qty: row.qty,
						unit_price: params.unitPrice,
						discount_type: targetDiscountType,
						discount_percent: row.discount_percent,
						discount_amount: row.discount_amount,
						coupon_discount: row.coupon_discount,
						tax_free: params.taxFree
					}
				: {
						qty: row.qty,
						unit_price: row.unit_price,
						discount_type: row.discount_type === 'amount' ? 'amount' : 'percent',
						discount_percent: row.discount_percent,
						discount_amount: row.discount_amount,
						coupon_discount: row.coupon_discount,
						tax_free: row.tax_free
					}
		),
		{
			taxInclusive: orderRes.data.tax_inclusive,
			taxRate: orderRes.data.tax_rate,
			shippingCost: orderRes.data.shipping_cost,
			shippingDiscountAmount: orderRes.data.shipping_discount_amount,
			taxFreeShipping: orderRes.data.tax_free_shipping,
			surchargePercent: orderRes.data.surcharge_percent,
			amountPaid: orderRes.data.amount_paid
		}
	);

	const { error: orderUpdateError } = await params.writeClient
		.from('orders')
		.update({
			product_subtotal: totals.productSubtotal,
			shipping_subtotal: totals.shippingSubtotal,
			discount_subtotal: totals.discountSubtotal,
			surcharge_amount: totals.surchargeAmount,
			tax_amount: totals.taxAmount,
			grand_total: totals.grandTotal,
			amount_owed: totals.amountOwed
		})
		.eq('id', params.orderId);

	if (orderUpdateError) {
		return `Created in Maropost, but failed to recalculate order totals: ${orderUpdateError.message}`;
	}

	return null;
}

export async function createMaropostProduct(params: {
	writeClient: SupabaseClient<Database>;
	fetch: typeof fetch;
	input: CreateMaropostProductFields;
	supplierName?: string;
	orderId?: number | null;
	orderLineId?: number | null;
	createdBy?: string | null;
}): Promise<CreateMaropostProductResult> {
	if (!getMaropostConfig().isConfigured) {
		return {
			ok: false,
			status: 503,
			error: 'Maropost API is not configured.'
		};
	}

	const sku = params.input.sku.trim();
	const name = params.input.name.trim();
	const brand = params.input.brand.trim();
	const supplier_id = params.input.supplier_id.trim();
	const buy_price = params.input.buy_price;
	const unit_price = params.input.unit_price;
	const tax_free = Boolean(params.input.tax_free);
	const normalizedImageUrl = normalizeMaropostHttpImageUrl(params.input.image_url);

	const missing = getMissingMaropostProductFields({
		sku,
		name,
		buy_price,
		unit_price,
		brand,
		supplier_id
	});
	if (missing.length > 0) {
		return {
			ok: false,
			status: 400,
			error: `Missing required fields: ${missing.join(', ')}.`
		};
	}

	if (sku.length > ORDER_FIELD_LIMITS.sku) {
		return {
			ok: false,
			status: 400,
			error: `SKU must be ${ORDER_FIELD_LIMITS.sku} characters or fewer.`
		};
	}

	if (name.length > ORDER_FIELD_LIMITS.line_name) {
		return {
			ok: false,
			status: 400,
			error: `Product Name must be ${ORDER_FIELD_LIMITS.line_name} characters or fewer.`
		};
	}

	const addItemPayload = buildMaropostAddItemPayload({
		sku,
		name,
		brand,
		supplier_id,
		buy_price,
		unit_price,
		tax_free,
		image_url: normalizedImageUrl
	});

	const maropostResponse = await addMaropostItem(addItemPayload, { fetch: params.fetch });
	const warnings = maropostResponse.Warnings ?? [];
	const warningMessages = warnings
		.map((entry) => entry.Description || entry.Message || '')
		.filter(Boolean);

	const alreadyExistsWarning = warningMessages.some((msg) => /sku already exists/i.test(msg));
	const createdItems = maropostResponse.Item ?? [];

	if (createdItems.length === 0) {
		if (alreadyExistsWarning) {
			return {
				ok: false,
				status: 409,
				alreadyExists: true,
				error: `SKU "${sku}" already exists in Maropost.`
			};
		}

		return {
			ok: false,
			status: 502,
			error:
				warningMessages.join('; ') || 'Maropost AddItem did not return a created item.'
		};
	}

	const matchedItem =
		createdItems.find(
			(item) => typeof item.SKU === 'string' && item.SKU.trim().toLowerCase() === sku.toLowerCase()
		) ?? createdItems[0];

	const createdSku = (
		typeof matchedItem.SKU === 'string' && matchedItem.SKU.trim() ? matchedItem.SKU.trim() : sku
	).slice(0, ORDER_FIELD_LIMITS.sku);

	const inventoryId =
		matchedItem.InventoryID !== undefined && matchedItem.InventoryID !== null
			? String(matchedItem.InventoryID).trim() || null
			: null;

	const defaultPrice = addItemPayload.PriceGroups.PriceGroup[0]?.Price ?? unit_price;
	const defaultPurchasePrice = addItemPayload.DefaultPurchasePrice;
	const syncedAt = new Date().toISOString();

	const { data: upsertedRow, error: upsertError } = await params.writeClient
		.from('products')
		.upsert(
			{
				maropost_inventory_id: inventoryId,
				sku: createdSku,
				model: name,
				is_active: true,
				default_price: defaultPrice,
				default_purchase_price: defaultPurchasePrice,
				tax_free,
				image_url: normalizedImageUrl,
				synced_at: syncedAt
			},
			{ onConflict: 'sku' }
		)
		.select('id, sku, model, default_price, default_purchase_price, tax_free, image_url')
		.single();

	const catalogWarning =
		upsertError || !upsertedRow
			? (upsertError?.message ??
				'Product was created in Maropost, but failed to sync to the local catalog.')
			: undefined;

	const product: ProductSearchOption = upsertedRow
		? {
				id: upsertedRow.id,
				sku: upsertedRow.sku,
				model: upsertedRow.model,
				default_price: Number(upsertedRow.default_price ?? defaultPrice),
				default_purchase_price: Number(
					upsertedRow.default_purchase_price ?? defaultPurchasePrice
				),
				tax_free: Boolean(upsertedRow.tax_free),
				image_url: upsertedRow.image_url ?? normalizedImageUrl
			}
		: {
				id: -1,
				sku: createdSku,
				model: name,
				default_price: defaultPrice,
				default_purchase_price: defaultPurchasePrice,
				tax_free,
				image_url: normalizedImageUrl
			};

	const resolvedImageUrl = product.image_url ?? normalizedImageUrl;
	const safeOrderId =
		typeof params.orderId === 'number' && Number.isSafeInteger(params.orderId) && params.orderId > 0
			? params.orderId
			: null;
	const safeOrderLineId =
		typeof params.orderLineId === 'number' &&
		Number.isSafeInteger(params.orderLineId) &&
		params.orderLineId > 0
			? params.orderLineId
			: null;

	const logRecord = buildMaropostCreatedProductLogRecord({
		orderId: safeOrderId,
		orderLineId: safeOrderLineId,
		productId: product.id > 0 ? product.id : null,
		inventoryId,
		supplierName: params.supplierName ?? '',
		createdBy: params.createdBy ?? null,
		payload: { ...addItemPayload, SKU: createdSku },
		response: maropostResponse as unknown as Record<string, unknown>,
		imageUrl: resolvedImageUrl
	});

	let logId: number | null = null;
	let logWarning: string | undefined;

	const { data: logRow, error: logError } = await params.writeClient
		.from('maropost_created_products')
		.insert({
			...logRecord,
			maropost_payload: logRecord.maropost_payload as unknown as NonNullable<Json>,
			maropost_response: logRecord.maropost_response as unknown as NonNullable<Json>
		})
		.select('id')
		.single();

	if (logError || !logRow) {
		logWarning =
			logError?.message ??
			'Product was created in Maropost, but failed to write creation log.';
	} else {
		logId = logRow.id;
	}

	let orderSyncWarning: string | undefined;
	if (safeOrderId !== null && safeOrderLineId !== null) {
		const syncErr = await syncOrderLineWithCreatedProduct({
			writeClient: params.writeClient,
			orderId: safeOrderId,
			orderLineId: safeOrderLineId,
			sku: createdSku,
			name,
			buyPrice: defaultPurchasePrice,
			unitPrice: defaultPrice,
			taxFree: tax_free,
			imageUrl: resolvedImageUrl
		});
		if (syncErr) {
			orderSyncWarning = syncErr;
		}
	}

	return {
		ok: true,
		inventoryId,
		imageUrl: resolvedImageUrl,
		logId,
		product,
		...(catalogWarning ? { catalogWarning } : {}),
		...(logWarning ? { logWarning } : {}),
		...(orderSyncWarning ? { orderSyncWarning } : {})
	};
}
