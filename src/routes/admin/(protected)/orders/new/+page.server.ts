import { fail, redirect } from '@sveltejs/kit';
import {
	applyCustomerToOrderFormValues,
	createEmptyOrderFormValues
} from '#lib/orders/constants.ts';
import { parseAndValidateOrderForm } from '#lib/orders/validation.ts';
import { requireAdmin } from '#lib/server/auth.ts';
import { checkInlineCustomerUsernameConflict } from '#lib/server/customer-maropost.ts';
import {
	cleanupUploadedOrderLineImages,
	extractAndValidateLineImageUploads,
	uploadOrderLineImages
} from '#lib/server/order-line-images.ts';
import {
	computeNetProductSubtotal,
	createOrderWithLines,
	loadCustomerWithAddresses
} from '#lib/server/orders.ts';
import { loadActiveShippingOptions } from '#lib/server/shipping.ts';
import {
	findShippingOptionByName,
	getDefaultShippingOption,
	resolveShippingRateForOption
} from '#lib/shipping/constants.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, url }) => {
	await requireAdmin(locals, url);
	const supabase = locals.supabase!;

	const customerIdRaw = url.searchParams.get('customerId')?.trim() ?? '';
	const shippingOptions = await loadActiveShippingOptions(supabase);
	const defaultShippingOption = getDefaultShippingOption(shippingOptions);

	let initialCustomer = null;
	let initialValues = createEmptyOrderFormValues(defaultShippingOption?.name);
	if (defaultShippingOption?.pricing_mode === 'manual') {
		initialValues.shipping_cost = defaultShippingOption.default_cost.toFixed(2);
	}

	if (/^\d+$/.test(customerIdRaw)) {
		const customerId = Number.parseInt(customerIdRaw, 10);
		if (Number.isSafeInteger(customerId) && customerId > 0) {
			initialCustomer = await loadCustomerWithAddresses(supabase, customerId);
			if (initialCustomer) {
				initialValues = applyCustomerToOrderFormValues(initialValues, initialCustomer);
			}
		}
	}

	return {
		initialCustomer,
		initialValues,
		shippingOptions
	};
};

export const actions: Actions = {
	default: async ({ request, locals, url, fetch }) => {
		const { user } = await requireAdmin(locals, url);
		const supabase = locals.supabase!;

		const [formData, shippingOptions] = await Promise.all([
			request.formData(),
			loadActiveShippingOptions(supabase)
		]);
		const validated = parseAndValidateOrderForm(formData, {
			statusOverride: 'For Review'
		});

		if (!validated.ok) {
			return fail(400, {
				error: validated.error,
				fieldErrors: validated.fieldErrors,
				values: validated.values
			});
		}

		const matchedOption = findShippingOptionByName(
			shippingOptions,
			validated.data.shipping_option
		);
		if (!matchedOption) {
			return fail(400, {
				error: 'Selected shipping option is inactive or no longer exists.',
				fieldErrors: {
					shipping_option: 'Please select an active shipping option.'
				},
				values: validated.values
			});
		}

		if (validated.data.create_new_customer) {
			const usernameConflict = await checkInlineCustomerUsernameConflict({
				supabase,
				fetch,
				username: validated.data.new_customer_username
			});
			if (usernameConflict) {
				return fail(400, {
					error: usernameConflict.error,
					fieldErrors: {
						new_customer_username: usernameConflict.fieldError
					},
					values: validated.values
				});
			}
		}

		const imageExtraction = extractAndValidateLineImageUploads(formData, validated.data.lines);
		if (!imageExtraction.ok) {
			return fail(400, {
				error: imageExtraction.error,
				fieldErrors: { lines: imageExtraction.error },
				values: validated.values
			});
		}

		let uploadedPaths: string[] = [];
		if (imageExtraction.filesByClientKey.size > 0) {
			const uploadResult = await uploadOrderLineImages(supabase, imageExtraction.filesByClientKey);
			if (!uploadResult.ok) {
				return fail(500, {
					error: uploadResult.error,
					fieldErrors: { lines: uploadResult.error },
					values: validated.values
				});
			}
			uploadedPaths = uploadResult.uploadedPaths;
			for (const line of validated.data.lines) {
				const uploadedUrl = uploadResult.urlsByClientKey.get(line.clientKey);
				if (uploadedUrl) {
					line.image_url = uploadedUrl;
				}
			}
		}

		const netProductSubtotal = computeNetProductSubtotal(validated.data.lines);
		const resolvedRate = resolveShippingRateForOption(
			matchedOption,
			netProductSubtotal,
			validated.data.shipping_cost,
			{
				taxInclusive: validated.data.tax_inclusive,
				taxRate: validated.data.tax_rate
			}
		);

		const result = await createOrderWithLines(
			supabase,
			user.id,
			{ ...validated.data, status: 'For Review' },
			{
				shippingOption: matchedOption.name,
				shippingCost: resolvedRate.cost,
				taxFreeShipping: resolvedRate.taxFree
			}
		);

		if (!result.ok) {
			await cleanupUploadedOrderLineImages(supabase, uploadedPaths);
			return fail(result.status, {
				error: result.error,
				fieldErrors: result.fieldErrors ?? {},
				values: validated.values
			});
		}

		redirect(303, `/admin/orders/${result.orderId}?created=1`);
	}
};
