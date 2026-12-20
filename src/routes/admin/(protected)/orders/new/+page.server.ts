import { fail, redirect } from '@sveltejs/kit';
import { calculateOrderTotals } from '#lib/orders/calculations.ts';
import {
	applyCustomerToOrderFormValues,
	buildOrderCustomerDisplayName,
	createEmptyOrderFormValues,
	formatCurrency
} from '#lib/orders/constants.ts';
import { findUnresolvedRequestedSkus } from '#lib/orders/quote-ready-email.ts';
import { resolveNewOrderSubmission } from '#lib/orders/status-flow.ts';
import { parseAndValidateOrderForm } from '#lib/orders/validation.ts';
import { requireAdmin } from '#lib/server/auth.ts';
import { checkInlineCustomerUsernameConflict } from '#lib/server/customer-maropost.ts';
import {
	recordOrderHistoryEvents,
	resolveHistoryActor,
	type RecordOrderHistoryInput
} from '#lib/server/order-history.ts';
import { notifyOrderForReview } from '#lib/server/order-notifications.ts';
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
import { lookupActiveProductsBySkus } from '#lib/server/products.ts';
import { loadActiveShippingOptions } from '#lib/server/shipping.ts';
import {
	findShippingOptionByName,
	getDefaultShippingOption,
	resolveShippingRateForOption
} from '#lib/shipping/constants.ts';
import type { Actions, PageServerLoad } from './$types';

function readCheckbox(formData: FormData, key: string): boolean {
	const raw = formData.get(key);
	return raw === 'on' || raw === 'true' || raw === '1';
}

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
		const { user, role } = await requireAdmin(locals, url);
		const supabase = locals.supabase!;

		const [formData, shippingOptions] = await Promise.all([
			request.formData(),
			loadActiveShippingOptions(supabase)
		]);
		const submission = resolveNewOrderSubmission({
			skipReview: readCheckbox(formData, 'skip_review'),
			skipCustomerConfirmation: readCheckbox(formData, 'skip_customer_confirmation')
		});
		const skipState = {
			skipReview: submission.skipReview,
			skipCustomerConfirmation: submission.skipCustomerConfirmation
		};
		const validated = parseAndValidateOrderForm(formData, {
			statusOverride: 'For Review'
		});

		if (!validated.ok) {
			return fail(400, {
				error: validated.error,
				fieldErrors: validated.fieldErrors,
				values: validated.values,
				...skipState
			});
		}

		if (submission.requiresResolvedRequestedLines) {
			const activeCatalogProducts = await lookupActiveProductsBySkus(
				supabase,
				validated.data.lines.map((line) => line.sku)
			);
			const unresolvedSkus = findUnresolvedRequestedSkus(
				validated.data.lines,
				activeCatalogProducts.map((product) => product.sku)
			);
			if (unresolvedSkus.length > 0) {
				const message = `Cannot skip review while "Will be requested" products are on this order. Replace them with catalog products or uncheck "Skip review". Unresolved SKU${unresolvedSkus.length === 1 ? '' : 's'}: ${unresolvedSkus.join(', ')}.`;
				return fail(400, {
					error: message,
					fieldErrors: { lines: message },
					values: validated.values,
					...skipState
				});
			}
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
				values: validated.values,
				...skipState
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
					values: validated.values,
					...skipState
				});
			}
		}

		const imageExtraction = extractAndValidateLineImageUploads(formData, validated.data.lines);
		if (!imageExtraction.ok) {
			return fail(400, {
				error: imageExtraction.error,
				fieldErrors: { lines: imageExtraction.error },
				values: validated.values,
				...skipState
			});
		}

		let uploadedPaths: string[] = [];
		if (imageExtraction.filesByClientKey.size > 0) {
			const uploadResult = await uploadOrderLineImages(supabase, imageExtraction.filesByClientKey);
			if (!uploadResult.ok) {
				return fail(500, {
					error: uploadResult.error,
					fieldErrors: { lines: uploadResult.error },
					values: validated.values,
					...skipState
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
			{ ...validated.data, status: submission.status },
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
				values: validated.values,
				...skipState
			});
		}

		const fallbackTotals =
			result.grandTotal == null || result.taxAmount == null
				? calculateOrderTotals(validated.data.lines, {
						taxInclusive: validated.data.tax_inclusive,
						taxRate: validated.data.tax_rate,
						shippingCost: resolvedRate.cost,
						shippingDiscountAmount: 0,
						taxFreeShipping: resolvedRate.taxFree,
						surchargePercent: validated.data.surcharge_percent,
						amountPaid: 0
					})
				: null;
		const grandTotal = result.grandTotal ?? fallbackTotals!.grandTotal;
		const taxAmount = result.taxAmount ?? fallbackTotals!.taxAmount;

		const reviewNotification = submission.shouldNotifyForReview
			? await notifyOrderForReview({
					supabase,
					orderId: result.orderId,
					orderNumber: result.orderNumber ?? `#${result.orderId}`,
					orderType: validated.data.order_type,
					trigger: 'created',
					customerDisplayName: buildOrderCustomerDisplayName(validated.data),
					actorUserId: user.id,
					actorEmail: user.email ?? null,
					salesChannel: validated.data.sales_channel,
					purchaseOrderNumber: validated.data.purchase_order_number,
					dateRequired: validated.data.date_required,
					shippingOption: matchedOption.name,
					shippingCost: resolvedRate.cost,
					lines: validated.data.lines,
					grandTotal,
					taxAmount,
					taxInclusive: validated.data.tax_inclusive,
					customerInstructions: validated.data.customer_instructions,
					internalNotes: validated.data.internal_notes,
					origin: url.origin
				})
			: null;

		const actor = await resolveHistoryActor(supabase, user, role);
		const lineCount = validated.data.lines.length;
		const lineSummary = `${lineCount} item${lineCount === 1 ? '' : 's'} · ${formatCurrency(grandTotal, 2)}`;
		const createdDescription =
			submission.status === 'Quote Approved'
				? `Created as Quote Approved — review & customer confirmation skipped (${lineSummary})`
				: submission.status === 'Quote Ready'
					? `Created as Quote Ready — review skipped (${lineSummary})`
					: `Submitted as For Review (${lineSummary})`;

		const historyEvents: RecordOrderHistoryInput[] = [
			{
				orderId: result.orderId,
				eventType: 'order_created',
				category: 'status',
				severity: 'success',
				title: `${validated.data.order_type} created`,
				description: createdDescription,
				actor,
				metadata: {
					orderNumber: result.orderNumber ?? `#${result.orderId}`,
					orderType: validated.data.order_type,
					status: submission.status,
					skippedReview: submission.skipReview,
					skippedCustomerConfirmation: submission.skipCustomerConfirmation,
					lineCount,
					grandTotal
				}
			}
		];

		if (reviewNotification) {
			if (reviewNotification.sent) {
				historyEvents.push({
					orderId: result.orderId,
					eventType: 'email_for_review_sent',
					category: 'email',
					severity: 'info',
					title: 'For Review email sent',
					description: `Notified ${reviewNotification.recipients.join(', ')}`,
					actor,
					metadata: {
						recipients: reviewNotification.recipients,
						fromEmail: reviewNotification.fromEmail ?? null
					}
				});
			} else {
				historyEvents.push({
					orderId: result.orderId,
					eventType: 'email_for_review_failed',
					category: 'email',
					severity: 'warning',
					title: 'For Review email not sent',
					description: reviewNotification.warning ?? 'Notification email was not sent.',
					actor,
					metadata: {
						recipients: reviewNotification.recipients,
						warning: reviewNotification.warning ?? null
					}
				});
			}
		}

		await recordOrderHistoryEvents(supabase, historyEvents);

		const redirectParams = new URLSearchParams({ created: '1' });
		if (reviewNotification?.sent) {
			redirectParams.set('reviewNotified', '1');
		} else if (reviewNotification?.warning) {
			redirectParams.set('reviewNotifyWarning', reviewNotification.warning.slice(0, 300));
		}

		redirect(303, `/admin/orders/${result.orderId}?${redirectParams.toString()}`);
	}
};
