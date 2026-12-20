import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '#lib/database.types.ts';
import { calculateOrderTotals, roundTo } from '#lib/orders/calculations.ts';
import type {
	CustomerSearchOption,
	CustomerShippingAddressOption
} from '#lib/orders/constants.ts';
import type { ValidatedOrderLine, ValidatedOrderPayload } from '#lib/orders/validation.ts';
import { sanitizeSearchQuery } from './customers.ts';
import { hashCustomerPassword } from './password.ts';

type CustomerRow = Database['public']['Tables']['customers']['Row'];
type ShippingAddressRow = Database['public']['Tables']['customer_shipping_addresses']['Row'];

function mapShippingAddressOption(row: ShippingAddressRow): CustomerShippingAddressOption {
	return {
		id: row.id,
		title: row.title,
		contact_name: row.contact_name,
		street_address: row.street_address,
		street_address_2: row.street_address_2,
		suburb_city: row.suburb_city,
		state: row.state,
		postal_code: row.postal_code,
		country: row.country,
		phone: row.phone,
		fax: row.fax,
		status: row.status
	};
}

function mapCustomerSearchOption(
	customer: CustomerRow,
	addresses: ShippingAddressRow[]
): CustomerSearchOption {
	return {
		id: customer.id,
		username: customer.username,
		company: customer.company,
		first_name: customer.first_name,
		last_name: customer.last_name,
		email: customer.email,
		secondary_emails: customer.secondary_emails ?? null,
		phone: customer.phone,
		fax: customer.fax,
		user_group: customer.user_group,
		billing_street_address: customer.billing_street_address,
		billing_street_address_2: customer.billing_street_address_2,
		billing_country: customer.billing_country,
		billing_postal_code: customer.billing_postal_code,
		billing_suburb_city: customer.billing_suburb_city,
		billing_state: customer.billing_state,
		default_shipping_address_id: customer.default_shipping_address_id,
		default_document_template: customer.default_document_template,
		default_invoice_terms: customer.default_invoice_terms,
		default_discount_percentage: Number(customer.default_discount_percentage ?? 0),
		shipping_addresses: addresses.map(mapShippingAddressOption)
	};
}

export async function loadCustomerWithAddresses(
	supabase: SupabaseClient<Database>,
	customerId: number
): Promise<CustomerSearchOption | null> {
	const [customerRes, addressesRes] = await Promise.all([
		supabase.from('customers').select('*').eq('id', customerId).maybeSingle(),
		supabase
			.from('customer_shipping_addresses')
			.select('*')
			.eq('customer_id', customerId)
			.eq('status', 'active')
			.order('id', { ascending: true })
	]);

	if (customerRes.error || !customerRes.data) {
		return null;
	}

	return mapCustomerSearchOption(customerRes.data, addressesRes.data ?? []);
}

export async function searchCustomersWithAddresses(
	supabase: SupabaseClient<Database>,
	rawQuery: string,
	limit = 10
): Promise<CustomerSearchOption[]> {
	const sanitized = sanitizeSearchQuery(rawQuery);

	let query = supabase
		.from('customers')
		.select('*')
		.order('created_at', { ascending: false })
		.limit(limit);

	if (sanitized) {
		const pattern = `%${sanitized}%`;
		query = query.or(
			`first_name.ilike.${pattern},last_name.ilike.${pattern},company.ilike.${pattern},email.ilike.${pattern},username.ilike.${pattern},phone.ilike.${pattern}`
		);
	}

	const { data: customers, error } = await query;
	if (error || !customers || customers.length === 0) {
		return [];
	}

	const customerIds = customers.map((c) => c.id);
	const { data: addresses } = await supabase
		.from('customer_shipping_addresses')
		.select('*')
		.in('customer_id', customerIds)
		.eq('status', 'active')
		.order('id', { ascending: true });

	const addressesByCustomer = new Map<number, ShippingAddressRow[]>();
	for (const addr of addresses ?? []) {
		const list = addressesByCustomer.get(addr.customer_id) ?? [];
		list.push(addr);
		addressesByCustomer.set(addr.customer_id, list);
	}

	return customers.map((customer) =>
		mapCustomerSearchOption(customer, addressesByCustomer.get(customer.id) ?? [])
	);
}

async function applyCustomerBillingUpdate(
	supabase: SupabaseClient<Database>,
	customerId: number,
	payload: ValidatedOrderPayload
): Promise<string | null> {
	const updateFields: Database['public']['Tables']['customers']['Update'] = {
		first_name: payload.billing_first_name,
		last_name: payload.billing_last_name,
		company: payload.billing_company,
		billing_street_address: payload.billing_street_address,
		billing_street_address_2: payload.billing_street_address_2,
		billing_country: payload.billing_country,
		billing_postal_code: payload.billing_postal_code,
		billing_suburb_city: payload.billing_suburb_city,
		billing_state: payload.billing_state,
		phone: payload.billing_phone,
		fax: payload.billing_fax
	};

	if (payload.billing_email) {
		updateFields.email = payload.billing_email;
	}

	const { error } = await supabase.from('customers').update(updateFields).eq('id', customerId);
	return error ? error.message : null;
}

async function saveShippingAddressToBook(
	supabase: SupabaseClient<Database>,
	customerId: number,
	payload: ValidatedOrderPayload
): Promise<{ id: number | null; error: string | null }> {
	const contactName =
		[payload.shipping_first_name, payload.shipping_last_name].filter(Boolean).join(' ').trim() ||
		payload.shipping_company?.trim() ||
		'Shipping Contact';

	const title = (
		payload.shipping_company?.trim() ||
		payload.shipping_street_address?.trim() ||
		contactName
	).slice(0, 100);

	const { data, error } = await supabase
		.from('customer_shipping_addresses')
		.insert({
			customer_id: customerId,
			title,
			contact_name: contactName.slice(0, 100),
			street_address: payload.shipping_street_address,
			street_address_2: payload.shipping_street_address_2,
			suburb_city: payload.shipping_suburb_city,
			state: payload.shipping_state,
			postal_code: payload.shipping_postal_code,
			country: payload.shipping_country,
			phone: payload.shipping_phone,
			fax: payload.shipping_fax,
			status: 'active'
		})
		.select('id')
		.single();

	if (error) {
		return { id: null, error: error.message };
	}

	return { id: data.id, error: null };
}

export interface ResolvedOrderShipping {
	shippingOption: string;
	shippingCost: number;
	taxFreeShipping: boolean;
}

export function computeNetProductSubtotal(lines: readonly ValidatedOrderLine[]): number {
	return roundTo(
		lines.reduce((sum, line) => sum + line.line_total, 0),
		2
	);
}

function buildOrderWriteFields(
	payload: ValidatedOrderPayload,
	customerId: number | null,
	shippingAddressId: number | null,
	amountPaid: number,
	resolvedShipping: ResolvedOrderShipping
) {
	const totals = calculateOrderTotals(payload.lines, {
		taxInclusive: payload.tax_inclusive,
		taxRate: payload.tax_rate,
		shippingCost: resolvedShipping.shippingCost,
		shippingDiscountAmount: 0,
		taxFreeShipping: resolvedShipping.taxFreeShipping,
		surchargePercent: payload.surcharge_percent,
		amountPaid
	});

	return {
		customer_id: customerId,
		shipping_address_id: shippingAddressId,
		sales_channel: payload.sales_channel,
		order_type: payload.order_type,
		status: payload.status,
		doc_template: payload.doc_template,
		billing_first_name: payload.billing_first_name,
		billing_last_name: payload.billing_last_name,
		billing_company: payload.billing_company,
		billing_street_address: payload.billing_street_address,
		billing_street_address_2: payload.billing_street_address_2,
		billing_country: payload.billing_country,
		billing_postal_code: payload.billing_postal_code,
		billing_suburb_city: payload.billing_suburb_city,
		billing_state: payload.billing_state,
		billing_phone: payload.billing_phone,
		billing_fax: payload.billing_fax,
		billing_email: payload.billing_email,
		purchase_order_number: payload.purchase_order_number,
		date_required: payload.date_required,
		shipping_first_name: payload.shipping_first_name,
		shipping_last_name: payload.shipping_last_name,
		shipping_company: payload.shipping_company,
		shipping_street_address: payload.shipping_street_address,
		shipping_street_address_2: payload.shipping_street_address_2,
		shipping_country: payload.shipping_country,
		shipping_postal_code: payload.shipping_postal_code,
		shipping_suburb_city: payload.shipping_suburb_city,
		shipping_state: payload.shipping_state,
		shipping_phone: payload.shipping_phone,
		shipping_fax: payload.shipping_fax,
		tax_reference: payload.tax_reference,
		customer_instructions: payload.customer_instructions,
		internal_notes: payload.internal_notes,
		tax_inclusive: payload.tax_inclusive,
		tax_rate: totals.taxRate,
		shipping_weight: 0,
		shipping_option: resolvedShipping.shippingOption,
		shipping_discount_amount: 0,
		shipping_discount_percent: 0,
		shipping_cost: totals.shippingCost,
		tax_free_shipping: resolvedShipping.taxFreeShipping,
		signature_required: false,
		product_subtotal: totals.productSubtotal,
		shipping_subtotal: totals.shippingSubtotal,
		discount_subtotal: totals.discountSubtotal,
		surcharge_percent: totals.surchargePercent,
		surcharge_amount: totals.surchargeAmount,
		tax_amount: totals.taxAmount,
		grand_total: totals.grandTotal,
		amount_paid: totals.amountPaid,
		amount_owed: totals.amountOwed
	};
}

export type OrderMutationResult =
	| {
			ok: true;
			orderId: number;
			orderNumber?: string;
			grandTotal?: number;
			taxAmount?: number;
			customerId?: number | null;
			shippingAddressId?: number | null;
	  }
	| { ok: false; status: number; error: string; fieldErrors?: Record<string, string> };

type InlineCustomerCreationResult =
	| { ok: true; customerId: number }
	| { ok: false; status: number; error: string; fieldErrors?: Record<string, string> };

async function createInlineCustomerForOrder(
	supabase: SupabaseClient<Database>,
	userId: string | null,
	payload: ValidatedOrderPayload
): Promise<InlineCustomerCreationResult> {
	if (!payload.billing_email) {
		return {
			ok: false,
			status: 400,
			error: 'Billing Email Address is required when creating a new customer.',
			fieldErrors: {
				billing_email: 'Billing Email Address is required when creating a new customer.'
			}
		};
	}

	const { data: createdCustomer, error: insertError } = await supabase
		.from('customers')
		.insert({
			username: payload.new_customer_username,
			company: payload.billing_company,
			first_name: payload.billing_first_name,
			last_name: payload.billing_last_name,
			email: payload.billing_email,
			phone: payload.billing_phone,
			fax: payload.billing_fax,
			user_group: payload.new_customer_user_group,
			internal_note: payload.new_customer_internal_note,
			is_active: payload.new_customer_is_active,
			billing_street_address: payload.billing_street_address,
			billing_street_address_2: payload.billing_street_address_2,
			billing_country: payload.billing_country,
			billing_postal_code: payload.billing_postal_code,
			billing_suburb_city: payload.billing_suburb_city,
			billing_state: payload.billing_state,
			default_document_template: payload.doc_template,
			default_shipping_address_id: null,
			created_by: userId
		})
		.select('id')
		.single();

	if (insertError || !createdCustomer) {
		if (insertError?.code === '23505') {
			return {
				ok: false,
				status: 400,
				error: 'A customer with this username already exists.',
				fieldErrors: { new_customer_username: 'This username is already in use.' }
			};
		}
		return {
			ok: false,
			status: 500,
			error: insertError?.message ?? 'Failed to create customer.'
		};
	}

	const passwordHash = await hashCustomerPassword(payload.new_customer_password);
	const { error: pwdError } = await supabase.rpc('set_customer_password_hash', {
		p_customer_id: createdCustomer.id,
		p_password_hash: passwordHash
	});

	if (pwdError) {
		return {
			ok: false,
			status: 500,
			error: `Customer created, but failed to store password: ${pwdError.message}`
		};
	}

	return { ok: true, customerId: createdCustomer.id };
}

export async function createOrderWithLines(
	supabase: SupabaseClient<Database>,
	userId: string | null,
	payload: ValidatedOrderPayload,
	resolvedShipping: ResolvedOrderShipping,
	options?: {
		requestor?: { email: string; name: string } | null;
	}
): Promise<OrderMutationResult> {
	let effectiveCustomerId = payload.customer_id;
	let shippingAddressId = payload.shipping_address_id;

	if (payload.create_new_customer) {
		const customerResult = await createInlineCustomerForOrder(supabase, userId, payload);
		if (!customerResult.ok) {
			return customerResult;
		}
		effectiveCustomerId = customerResult.customerId;
		shippingAddressId = null;

		if (payload.save_to_address_book) {
			const savedAddr = await saveShippingAddressToBook(supabase, effectiveCustomerId, payload);
			if (savedAddr.error) {
				return {
					ok: false,
					status: 500,
					error: `Customer created, but failed to save shipping address to address book: ${savedAddr.error}`
				};
			}
			if (savedAddr.id !== null) {
				shippingAddressId = savedAddr.id;
				await supabase
					.from('customers')
					.update({ default_shipping_address_id: savedAddr.id })
					.eq('id', effectiveCustomerId);
			}
		}
	} else {
		if (effectiveCustomerId && payload.save_to_account) {
			const accountError = await applyCustomerBillingUpdate(supabase, effectiveCustomerId, payload);
			if (accountError) {
				return {
					ok: false,
					status: 500,
					error: `Failed to update customer account billing details: ${accountError}`
				};
			}
		}

		if (effectiveCustomerId && payload.save_to_address_book) {
			const savedAddr = await saveShippingAddressToBook(supabase, effectiveCustomerId, payload);
			if (savedAddr.error) {
				return {
					ok: false,
					status: 500,
					error: `Failed to save shipping address to address book: ${savedAddr.error}`
				};
			}
			if (savedAddr.id !== null) {
				shippingAddressId = savedAddr.id;
			}
		}
	}

	const { data: orderNumber, error: numberError } = await supabase.rpc('next_order_number', {
		p_order_type: payload.order_type
	});

	if (numberError || !orderNumber) {
		return {
			ok: false,
			status: 500,
			error: numberError?.message ?? 'Failed to generate order number.'
		};
	}

	const writeFields = buildOrderWriteFields(
		payload,
		effectiveCustomerId,
		shippingAddressId,
		0,
		resolvedShipping
	);

	const { data: createdOrder, error: insertError } = await supabase
		.from('orders')
		.insert({
			order_number: orderNumber,
			created_by: userId,
			requestor_email: options?.requestor?.email ?? null,
			requestor_name: options?.requestor?.name ?? null,
			...writeFields
		})
		.select('id')
		.single();

	if (insertError || !createdOrder) {
		return {
			ok: false,
			status: 500,
			error: insertError?.message ?? 'Failed to create order.'
		};
	}

	if (payload.lines.length > 0) {
		const { error: linesError } = await supabase.from('order_lines').insert(
			payload.lines.map((line, index) => ({
				order_id: createdOrder.id,
				sort_order: index,
				status: line.status,
				qty: line.qty,
				bko: line.bko,
				sku: line.sku,
				name: line.name,
				warehouse: line.warehouse,
				buy_price: line.buy_price,
				unit_price: line.unit_price,
				discount_type: line.discount_type,
				discount_percent: line.discount_percent,
				discount_amount: line.discount_amount,
				coupon_discount: line.coupon_discount,
				line_total: line.line_total,
				tax_free: line.tax_free,
				line_note: line.line_note,
				image_url: line.image_url,
				ignore_backorder: line.ignore_backorder
			}))
		);

		if (linesError) {
			return {
				ok: false,
				status: 500,
				error: `Order created, but failed to save order lines: ${linesError.message}`
			};
		}
	}

	return {
		ok: true,
		orderId: createdOrder.id,
		orderNumber,
		grandTotal: writeFields.grand_total,
		taxAmount: writeFields.tax_amount
	};
}

export async function updateOrderWithLines(
	supabase: SupabaseClient<Database>,
	orderId: number,
	payload: ValidatedOrderPayload,
	resolvedShipping: ResolvedOrderShipping
): Promise<OrderMutationResult> {
	const { data: existingOrder, error: existingOrderError } = await supabase
		.from('orders')
		.select('id, amount_paid, created_by')
		.eq('id', orderId)
		.maybeSingle();

	if (existingOrderError) {
		return {
			ok: false,
			status: 500,
			error: existingOrderError.message
		};
	}
	if (!existingOrder) {
		return {
			ok: false,
			status: 404,
			error: 'Order not found.'
		};
	}

	let effectiveCustomerId = payload.customer_id;
	let shippingAddressId = payload.shipping_address_id;

	if (payload.create_new_customer) {
		const {
			data: { user }
		} = await supabase.auth.getUser();
		const actorId = user?.id ?? existingOrder.created_by ?? null;
		const customerResult = await createInlineCustomerForOrder(supabase, actorId, payload);
		if (!customerResult.ok) {
			return customerResult;
		}
		effectiveCustomerId = customerResult.customerId;
		shippingAddressId = null;

		if (payload.save_to_address_book) {
			const savedAddr = await saveShippingAddressToBook(supabase, effectiveCustomerId, payload);
			if (savedAddr.error) {
				return {
					ok: false,
					status: 500,
					error: `Customer created, but failed to save shipping address to address book: ${savedAddr.error}`
				};
			}
			if (savedAddr.id !== null) {
				shippingAddressId = savedAddr.id;
				await supabase
					.from('customers')
					.update({ default_shipping_address_id: savedAddr.id })
					.eq('id', effectiveCustomerId);
			}
		}
	} else {
		if (effectiveCustomerId && payload.save_to_account) {
			const accountError = await applyCustomerBillingUpdate(supabase, effectiveCustomerId, payload);
			if (accountError) {
				return {
					ok: false,
					status: 500,
					error: `Failed to update customer account billing details: ${accountError}`
				};
			}
		}

		if (effectiveCustomerId && payload.save_to_address_book) {
			const savedAddr = await saveShippingAddressToBook(supabase, effectiveCustomerId, payload);
			if (savedAddr.error) {
				return {
					ok: false,
					status: 500,
					error: `Failed to save shipping address to address book: ${savedAddr.error}`
				};
			}
			if (savedAddr.id !== null) {
				shippingAddressId = savedAddr.id;
			}
		}
	}

	const { error: updateError } = await supabase
		.from('orders')
		.update(
			buildOrderWriteFields(
				payload,
				effectiveCustomerId,
				shippingAddressId,
				Number(existingOrder.amount_paid ?? 0),
				resolvedShipping
			)
		)
		.eq('id', orderId);

	if (updateError) {
		return {
			ok: false,
			status: 500,
			error: updateError.message
		};
	}

	const { data: existingLines, error: existingLinesError } = await supabase
		.from('order_lines')
		.select('id')
		.eq('order_id', orderId);

	if (existingLinesError) {
		return {
			ok: false,
			status: 500,
			error: existingLinesError.message
		};
	}

	const existingIds = new Set((existingLines ?? []).map((row) => row.id));
	const keptIds = new Set(
		payload.lines
			.map((line) => line.id)
			.filter((id): id is number => id !== null && existingIds.has(id))
	);
	const idsToDelete = [...existingIds].filter((id) => !keptIds.has(id));

	if (idsToDelete.length > 0) {
		const { error: deleteLinesError } = await supabase
			.from('order_lines')
			.delete()
			.eq('order_id', orderId)
			.in('id', idsToDelete);

		if (deleteLinesError) {
			return {
				ok: false,
				status: 500,
				error: `Failed to remove deleted order lines: ${deleteLinesError.message}`
			};
		}
	}

	const toUpdate = payload.lines.filter(
		(line): line is typeof line & { id: number } => line.id !== null && existingIds.has(line.id)
	);
	const toInsert = payload.lines.filter((line) => line.id === null || !existingIds.has(line.id));

	for (const line of toUpdate) {
		const { error: lineUpdateError } = await supabase
			.from('order_lines')
			.update({
				sort_order: line.sort_order,
				status: line.status,
				qty: line.qty,
				bko: line.bko,
				sku: line.sku,
				name: line.name,
				warehouse: line.warehouse,
				buy_price: line.buy_price,
				unit_price: line.unit_price,
				discount_type: line.discount_type,
				discount_percent: line.discount_percent,
				discount_amount: line.discount_amount,
				coupon_discount: line.coupon_discount,
				line_total: line.line_total,
				tax_free: line.tax_free,
				line_note: line.line_note,
				image_url: line.image_url,
				ignore_backorder: line.ignore_backorder
			})
			.eq('id', line.id)
			.eq('order_id', orderId);

		if (lineUpdateError) {
			return {
				ok: false,
				status: 500,
				error: `Failed to update order line "${line.sku}": ${lineUpdateError.message}`
			};
		}
	}

	if (toInsert.length > 0) {
		const { error: lineInsertError } = await supabase.from('order_lines').insert(
			toInsert.map((line) => ({
				order_id: orderId,
				sort_order: line.sort_order,
				status: line.status,
				qty: line.qty,
				bko: line.bko,
				sku: line.sku,
				name: line.name,
				warehouse: line.warehouse,
				buy_price: line.buy_price,
				unit_price: line.unit_price,
				discount_type: line.discount_type,
				discount_percent: line.discount_percent,
				discount_amount: line.discount_amount,
				coupon_discount: line.coupon_discount,
				line_total: line.line_total,
				tax_free: line.tax_free,
				line_note: line.line_note,
				image_url: line.image_url,
				ignore_backorder: line.ignore_backorder
			}))
		);

		if (lineInsertError) {
			return {
				ok: false,
				status: 500,
				error: `Failed to add order lines: ${lineInsertError.message}`
			};
		}
	}

	return {
		ok: true,
		orderId,
		customerId: effectiveCustomerId,
		shippingAddressId
	};
}
