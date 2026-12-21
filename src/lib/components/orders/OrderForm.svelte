<script lang="ts">
	import { enhance } from '$app/forms';
	import { beforeNavigate } from '$app/navigation';
	import { generateCustomerPassword } from '#lib/customers/password-generator.ts';
	import { calculateLineMetrics, calculateOrderTotals, roundTo } from '#lib/orders/calculations.ts';
	import {
		DEFAULT_TAX_RATE,
		SHIPPING_OPTION_OPTIONS,
		USER_GROUP_OPTIONS,
		applyCustomerToOrderFormValues,
		applyShippingAddressToOrderFormValues,
		createEmptyOrderFormValues,
		createEmptyOrderLine,
		isRequestedProductLine,
		type CustomerSearchOption,
		type OrderFormValues,
		type OrderLineDraft,
		type OrderStatus,
		type OrderType,
		type ShippingOption
	} from '#lib/orders/constants.ts';
	import {
		clearOrderDraft,
		hasOrderDraftContent,
		loadOrderDraft,
		saveOrderDraft
	} from '#lib/orders/draft-storage.ts';
	import { buildLineImageFieldName } from '#lib/orders/line-images.ts';
	import {
		clearLocalLineImagesForScope,
		deleteLocalLineImage,
		loadLocalLineImagesForScope,
		saveLocalLineImage
	} from '#lib/orders/local-image-storage.ts';
	import {
		countCustomerAddressFieldErrors,
		findMissingRequiredCustomerAddressFields
	} from '#lib/orders/customer-drawer.ts';
	import { buildOrderErrorToastPayload, summarizeInvalidFieldLabels } from '#lib/orders/error-toast.ts';
	import {
		isMaropostQuoteSyncStatus,
		type LinkedBackorderSummary
	} from '#lib/orders/maropost-order.ts';
	import type {
		OrderFooterPrimaryAction,
		OrderFooterSaveButton,
		OrderFooterSecondaryAction
	} from '#lib/orders/footer-actions.ts';
	import type { ProductStockInfo } from '#lib/orders/product-stock.ts';
	import { requiresRequestedLinePricing } from '#lib/orders/validation.ts';
	import {
		findShippingOptionByName,
		getDefaultShippingOption,
		resolveShippingRateForOption,
		type ShippingOptionItem
	} from '#lib/shipping/constants.ts';
	import { toast } from '#lib/toast.svelte.ts';
	import OrderBackorderLinesSection from './OrderBackorderLinesSection.svelte';
	import OrderCustomerDrawer from './OrderCustomerDrawer.svelte';
	import OrderCustomerFooter from './OrderCustomerFooter.svelte';
	import OrderLinesSection from './OrderLinesSection.svelte';
	import OrderShippingAndTotalsSection from './OrderShippingAndTotalsSection.svelte';

	interface Props {
		mode: 'create' | 'edit';
		orderId?: number | null;
		orderDisplayNumber?: string | null;
		isSuperadmin?: boolean;
		hasMaropostOrder?: boolean;
		action?: string;
		initialValues: OrderFormValues;
		initialCustomer?: CustomerSearchOption | null;
		childBackorders?: LinkedBackorderSummary[];
		shippingOptions: ShippingOptionItem[];
		canManageShipping?: boolean;
		readOnly?: boolean;
		fieldErrors?: Record<string, string>;
		formError?: string | null;
		initialSkipReview?: boolean;
		initialSkipCustomerConfirmation?: boolean;
		cancelHref?: string;
		draftStorageKey?: string | null;
		creatorSummary?: { name: string | null; email: string } | null;
		historyCount?: number | null;
		onOpenHistory?: (() => void) | null;
		footerPrimaryAction?: OrderFooterPrimaryAction | null;
		footerSecondaryActions?: readonly OrderFooterSecondaryAction[];
		onUnresolvedRequestedCountChange?: ((count: number) => void) | null;
		onDirtyChange?: ((dirty: boolean) => void) | null;
	}

	let {
		mode,
		orderId = null,
		orderDisplayNumber = null,
		isSuperadmin = false,
		hasMaropostOrder = false,
		action,
		initialValues,
		initialCustomer = null,
		childBackorders = [],
		shippingOptions,
		canManageShipping = false,
		readOnly = false,
		fieldErrors = {},
		formError = null,
		initialSkipReview = false,
		initialSkipCustomerConfirmation = false,
		cancelHref = '/admin/orders',
		draftStorageKey = null,
		creatorSummary = null,
		historyCount = null,
		onOpenHistory = null,
		footerPrimaryAction = null,
		footerSecondaryActions = [],
		onUnresolvedRequestedCountChange = null,
		onDirtyChange = null
	}: Props = $props();

	let selectedCustomer = $state<CustomerSearchOption | null>(null);
	let customerId = $state<number | null>(null);
	const selectedCustomerLabel = $derived(
		selectedCustomer
			? selectedCustomer.company?.trim() ||
					[selectedCustomer.first_name, selectedCustomer.last_name]
						.filter(Boolean)
						.join(' ')
						.trim() ||
					selectedCustomer.username
			: null
	);
	let shippingAddressId = $state<number | null>(null);
	let creatingNewCustomer = $state(false);
	let newCustomerUsername = $state('');
	let newCustomerPassword = $state('');
	let newCustomerInternalNote = $state('');
	let newCustomerUserGroup = $state<string>(USER_GROUP_OPTIONS[0]);
	let newCustomerIsActive = $state(true);
	let salesChannel = $state('Control Panel');
	let orderType = $state<OrderType>('Sales Order');
	let orderStatus = $state<OrderStatus>('For Review');
	let docTemplate = $state('Default');

	let billingFirstName = $state('');
	let billingLastName = $state('');
	let billingCompany = $state('');
	let billingStreetAddress = $state('');
	let billingStreetAddress2 = $state('');
	let billingCountry = $state('Australia');
	let billingPostalCode = $state('');
	let billingSuburbCity = $state('');
	let billingState = $state('');
	let billingPhone = $state('');
	let billingFax = $state('');
	let billingEmail = $state('');
	let saveToAccount = $state(false);

	let purchaseOrderNumber = $state('');
	let dateRequired = $state('');
	let shippingFirstName = $state('');
	let shippingLastName = $state('');
	let shippingCompany = $state('');
	let shippingStreetAddress = $state('');
	let shippingStreetAddress2 = $state('');
	let shippingCountry = $state('Australia');
	let shippingPostalCode = $state('');
	let shippingSuburbCity = $state('');
	let shippingState = $state('');
	let shippingPhone = $state('');
	let shippingFax = $state('');
	let saveToAddressBook = $state(false);
	let taxReference = $state('');

	let customerInstructions = $state('');
	let internalNotes = $state('');
	let taxInclusive = $state(false);
	let taxRate = $state(DEFAULT_TAX_RATE.toFixed(3));
	let shippingOption = $state<ShippingOption>(SHIPPING_OPTION_OPTIONS[0]);
	let shippingCost = $state('0.00');
	let surchargePercent = $state('0.00');
	let amountPaid = $state('0.00');
	let lines = $state<OrderLineDraft[]>([createEmptyOrderLine('line-1')]);
	let stockBySku = $state<Record<string, ProductStockInfo>>({});
	let pendingLineImages = $state<Record<string, { file: File; previewUrl: string }>>({});

	function handleRemoveFromBackorder(clientKey: string) {
		const target = lines.find((line) => line.clientKey === clientKey);
		const itemLabel = target ? target.sku.trim() || target.name.trim() || 'Item' : 'Item';
		lines = lines.map((line) =>
			line.clientKey === clientKey ? { ...line, ignore_backorder: true } : line
		);
		toast.info('Excluded from backorder', {
			message: `${itemLabel} will be fulfilled in full. Save the order to apply.`
		});
	}
	const activePreviewUrls = new Set<string>();

	let submitting = $state(false);
	let skipReview = $state(false);
	let skipCustomerConfirmation = $state(false);
	let activeSubmitIntent = $state<'default' | 'save_draft' | 'quote_ready' | 'cancel'>('default');
	let cancelOrderModalOpen = $state(false);
	let cancelOrderSubmitBtnEl: HTMLButtonElement | undefined = $state();
	let newCustomerUsernameTaken = $state(false);
	let newCustomerUsernameChecking = $state(false);
	let customerDrawerOpen = $state(false);
	let customerDrawerRef: OrderCustomerDrawer | undefined = $state();
	let formEl: HTMLFormElement | undefined = $state();
	let draftHydrated = $state(false);
	let draftRestored = $state(false);
	let draftSavedAt = $state<string | null>(null);
	let confirmClearDraft = $state(false);

	let suppressDraftSave = false;
	let draftSaveTimer: ReturnType<typeof setTimeout> | undefined;
	let pendingDraft: { values: OrderFormValues; customer: CustomerSearchOption | null } | null = null;

	function applyFormValues(values: OrderFormValues) {
		customerId = values.customer_id;
		shippingAddressId = values.shipping_address_id;
		creatingNewCustomer = values.create_new_customer;
		newCustomerUsername = values.new_customer_username;
		newCustomerPassword = values.new_customer_password;
		newCustomerInternalNote = values.new_customer_internal_note;
		newCustomerUserGroup = values.new_customer_user_group || USER_GROUP_OPTIONS[0];
		newCustomerIsActive = values.new_customer_is_active;
		salesChannel = values.sales_channel;
		orderType = values.order_type;
		orderStatus = values.status;
		docTemplate = values.doc_template;
		billingFirstName = values.billing_first_name;
		billingLastName = values.billing_last_name;
		billingCompany = values.billing_company;
		billingStreetAddress = values.billing_street_address;
		billingStreetAddress2 = values.billing_street_address_2;
		billingCountry = values.billing_country || 'Australia';
		billingPostalCode = values.billing_postal_code;
		billingSuburbCity = values.billing_suburb_city;
		billingState = values.billing_state;
		billingPhone = values.billing_phone;
		billingFax = values.billing_fax;
		billingEmail = values.billing_email;
		saveToAccount = values.save_to_account;
		purchaseOrderNumber = values.purchase_order_number;
		dateRequired = values.date_required;
		shippingFirstName = values.shipping_first_name;
		shippingLastName = values.shipping_last_name;
		shippingCompany = values.shipping_company;
		shippingStreetAddress = values.shipping_street_address;
		shippingStreetAddress2 = values.shipping_street_address_2;
		shippingCountry = values.shipping_country || 'Australia';
		shippingPostalCode = values.shipping_postal_code;
		shippingSuburbCity = values.shipping_suburb_city;
		shippingState = values.shipping_state;
		shippingPhone = values.shipping_phone;
		shippingFax = values.shipping_fax;
		saveToAddressBook = values.save_to_address_book;
		taxReference = values.tax_reference;
		customerInstructions = values.customer_instructions;
		internalNotes = values.internal_notes;
		taxInclusive = values.tax_inclusive;
		taxRate = values.tax_rate;
		shippingOption = values.shipping_option;
		shippingCost = values.shipping_cost;
		surchargePercent = values.surcharge_percent;
		amountPaid = values.amount_paid;
		lines =
			values.lines.length > 0
				? values.lines.map((item) => ({ ...item }))
				: [createEmptyOrderLine('line-1')];
	}

	const defaultShippingOptionName = $derived(
		getDefaultShippingOption(shippingOptions)?.name ?? SHIPPING_OPTION_OPTIONS[0]
	);

	function flushPendingDraftSave() {
		if (draftSaveTimer) {
			clearTimeout(draftSaveTimer);
			draftSaveTimer = undefined;
		}
		if (!draftStorageKey || mode !== 'create' || suppressDraftSave || !pendingDraft) {
			pendingDraft = null;
			return;
		}
		const payload = pendingDraft;
		pendingDraft = null;
		const saved = saveOrderDraft(
			draftStorageKey,
			payload.values,
			payload.customer,
			defaultShippingOptionName
		);
		if (saved) {
			draftSavedAt = saved.updatedAt;
		} else {
			draftSavedAt = null;
			draftRestored = false;
			confirmClearDraft = false;
		}
	}

	function setPendingLineImage(clientKey: string, file: File) {
		const existing = pendingLineImages[clientKey];
		if (existing?.previewUrl && existing.previewUrl.startsWith('blob:')) {
			URL.revokeObjectURL(existing.previewUrl);
			activePreviewUrls.delete(existing.previewUrl);
		}
		const previewUrl = URL.createObjectURL(file);
		activePreviewUrls.add(previewUrl);
		pendingLineImages = {
			...pendingLineImages,
			[clientKey]: { file, previewUrl }
		};
		if (mode === 'create' && draftStorageKey) {
			void saveLocalLineImage(draftStorageKey, clientKey, file);
		}
	}

	function fallbackPreviewToDataUrl(clientKey: string) {
		const existing = pendingLineImages[clientKey];
		if (!existing || !existing.previewUrl.startsWith('blob:') || typeof FileReader === 'undefined') {
			return;
		}
		const targetFile = existing.file;
		const blobUrl = existing.previewUrl;
		const reader = new FileReader();
		reader.onload = () => {
			if (typeof reader.result !== 'string') return;
			const current = pendingLineImages[clientKey];
			if (!current || current.file !== targetFile || current.previewUrl !== blobUrl) return;
			URL.revokeObjectURL(blobUrl);
			activePreviewUrls.delete(blobUrl);
			pendingLineImages = {
				...pendingLineImages,
				[clientKey]: { file: current.file, previewUrl: reader.result }
			};
		};
		reader.readAsDataURL(targetFile);
	}

	function removePendingLineImage(clientKey: string) {
		const existing = pendingLineImages[clientKey];
		if (existing?.previewUrl && existing.previewUrl.startsWith('blob:')) {
			URL.revokeObjectURL(existing.previewUrl);
			activePreviewUrls.delete(existing.previewUrl);
		}
		if (clientKey in pendingLineImages) {
			const { [clientKey]: _removed, ...rest } = pendingLineImages;
			pendingLineImages = rest;
		}
		if (mode === 'create' && draftStorageKey) {
			void deleteLocalLineImage(draftStorageKey, clientKey);
		}
	}

	function clearAllPendingLineImages(clearStorage = true) {
		for (const entry of Object.values(pendingLineImages)) {
			if (entry.previewUrl && entry.previewUrl.startsWith('blob:')) {
				URL.revokeObjectURL(entry.previewUrl);
				activePreviewUrls.delete(entry.previewUrl);
			}
		}
		pendingLineImages = {};
		if (clearStorage && mode === 'create' && draftStorageKey) {
			void clearLocalLineImagesForScope(draftStorageKey);
		}
	}

	async function hydrateLocalLineImages(scopeKey: string, currentLines: OrderLineDraft[]) {
		const stored = await loadLocalLineImagesForScope(scopeKey);
		if (stored.size === 0) return;

		const requestedKeys = new Set(
			currentLines.filter((line) => isRequestedProductLine(line)).map((line) => line.clientKey)
		);

		const nextPending: Record<string, { file: File; previewUrl: string }> = {
			...pendingLineImages
		};
		let changed = false;

		for (const [clientKey, file] of stored.entries()) {
			if (!requestedKeys.has(clientKey)) {
				void deleteLocalLineImage(scopeKey, clientKey);
				continue;
			}
			if (nextPending[clientKey]) continue;
			const previewUrl = URL.createObjectURL(file);
			activePreviewUrls.add(previewUrl);
			nextPending[clientKey] = { file, previewUrl };
			changed = true;
		}

		if (changed) {
			pendingLineImages = nextPending;
		}
	}

	function handleClearDraft() {
		if (draftSaveTimer) {
			clearTimeout(draftSaveTimer);
			draftSaveTimer = undefined;
		}
		pendingDraft = null;
		if (draftStorageKey) {
			clearOrderDraft(draftStorageKey);
		}
		clearAllPendingLineImages(true);
		selectedCustomer = null;
		applyFormValues(createEmptyOrderFormValues(defaultShippingOptionName));
		draftRestored = false;
		draftSavedAt = null;
		confirmClearDraft = false;
		skipReview = false;
		skipCustomerConfirmation = false;
	}

	let lastSyncedValues: OrderFormValues | null = null;
	let lastSyncedCustomer: CustomerSearchOption | null | undefined = undefined;

	$effect(() => {
		const nextValues = initialValues;
		const nextCustomer = initialCustomer;

		if (!draftHydrated) {
			lastSyncedValues = nextValues;
			lastSyncedCustomer = nextCustomer;

			const hasServerError = Boolean(formError || Object.keys(fieldErrors).length > 0);
			if (mode === 'create' && draftStorageKey && !hasServerError) {
				const saved = loadOrderDraft(draftStorageKey, defaultShippingOptionName);
				if (saved && hasOrderDraftContent(saved.values, defaultShippingOptionName)) {
					if (nextCustomer) {
						const merged = applyCustomerToOrderFormValues(saved.values, nextCustomer);
						selectedCustomer = nextCustomer;
						applyFormValues(merged);
					} else {
						selectedCustomer = saved.selectedCustomer;
						applyFormValues(saved.values);
					}
					draftRestored = true;
					draftSavedAt = saved.updatedAt;
				} else {
					if (nextCustomer) {
						selectedCustomer = nextCustomer;
					} else if (!nextValues.customer_id) {
						selectedCustomer = null;
					}
					applyFormValues(nextValues);
				}
			} else {
				if (nextCustomer) {
					selectedCustomer = nextCustomer;
				} else if (!nextValues.customer_id) {
					selectedCustomer = null;
				}
				applyFormValues(nextValues);
				if (mode === 'create' && hasServerError) {
					const nextSkipCustomerConfirmation = Boolean(initialSkipCustomerConfirmation);
					skipCustomerConfirmation = nextSkipCustomerConfirmation;
					skipReview = Boolean(initialSkipReview) || nextSkipCustomerConfirmation;
				}
			}

			if (mode === 'create' && draftStorageKey) {
				void hydrateLocalLineImages(draftStorageKey, lines);
			}

			draftHydrated = true;
			return;
		}

		if (nextCustomer !== lastSyncedCustomer) {
			lastSyncedCustomer = nextCustomer;
			if (nextCustomer) {
				selectedCustomer = nextCustomer;
			} else if (!nextValues.customer_id) {
				selectedCustomer = null;
			}
		}

		if (nextValues !== lastSyncedValues) {
			lastSyncedValues = nextValues;
			if (!nextCustomer && !nextValues.customer_id) {
				selectedCustomer = null;
			}
			applyFormValues(nextValues);
			if (mode === 'create') {
				const nextSkipCustomerConfirmation = Boolean(initialSkipCustomerConfirmation);
				skipCustomerConfirmation = nextSkipCustomerConfirmation;
				skipReview = Boolean(initialSkipReview) || nextSkipCustomerConfirmation;
			}
			if (
				nextValues.create_new_customer &&
				!nextValues.new_customer_password &&
				!fieldErrors.new_customer_password
			) {
				newCustomerPassword = generateCustomerPassword();
			}
		}
	});

	function snapshotCurrentValues(): OrderFormValues {
		return {
			customer_id: customerId,
			shipping_address_id: shippingAddressId,
			create_new_customer: creatingNewCustomer,
			new_customer_username: newCustomerUsername,
			new_customer_password: newCustomerPassword,
			new_customer_internal_note: newCustomerInternalNote,
			new_customer_user_group: newCustomerUserGroup,
			new_customer_is_active: newCustomerIsActive,
			sales_channel: salesChannel,
			order_type: orderType,
			status: orderStatus,
			doc_template: docTemplate,
			billing_first_name: billingFirstName,
			billing_last_name: billingLastName,
			billing_company: billingCompany,
			billing_street_address: billingStreetAddress,
			billing_street_address_2: billingStreetAddress2,
			billing_country: billingCountry,
			billing_postal_code: billingPostalCode,
			billing_suburb_city: billingSuburbCity,
			billing_state: billingState,
			billing_phone: billingPhone,
			billing_fax: billingFax,
			billing_email: billingEmail,
			save_to_account: saveToAccount,
			purchase_order_number: purchaseOrderNumber,
			date_required: dateRequired,
			shipping_first_name: shippingFirstName,
			shipping_last_name: shippingLastName,
			shipping_company: shippingCompany,
			shipping_street_address: shippingStreetAddress,
			shipping_street_address_2: shippingStreetAddress2,
			shipping_country: shippingCountry,
			shipping_postal_code: shippingPostalCode,
			shipping_suburb_city: shippingSuburbCity,
			shipping_state: shippingState,
			shipping_phone: shippingPhone,
			shipping_fax: shippingFax,
			save_to_address_book: saveToAddressBook,
			tax_reference: taxReference,
			customer_instructions: customerInstructions,
			internal_notes: internalNotes,
			tax_inclusive: taxInclusive,
			tax_rate: taxRate,
			shipping_option: shippingOption,
			shipping_cost: shippingCost,
			surcharge_percent: surchargePercent,
			amount_paid: amountPaid,
			lines
		};
	}

	function serializeOrderFormValues(values: OrderFormValues): string {
		const normalizedLines =
			values.lines.length > 0 ? values.lines : [createEmptyOrderLine('line-1')];
		return JSON.stringify({
			customer_id: values.customer_id,
			shipping_address_id: values.shipping_address_id,
			create_new_customer: values.create_new_customer,
			new_customer_username: values.new_customer_username,
			new_customer_password: values.new_customer_password,
			new_customer_internal_note: values.new_customer_internal_note,
			new_customer_user_group: values.new_customer_user_group || USER_GROUP_OPTIONS[0],
			new_customer_is_active: values.new_customer_is_active,
			sales_channel: values.sales_channel,
			order_type: values.order_type,
			status: values.status,
			doc_template: values.doc_template,
			billing_first_name: values.billing_first_name,
			billing_last_name: values.billing_last_name,
			billing_company: values.billing_company,
			billing_street_address: values.billing_street_address,
			billing_street_address_2: values.billing_street_address_2,
			billing_country: values.billing_country || 'Australia',
			billing_postal_code: values.billing_postal_code,
			billing_suburb_city: values.billing_suburb_city,
			billing_state: values.billing_state,
			billing_phone: values.billing_phone,
			billing_fax: values.billing_fax,
			billing_email: values.billing_email,
			save_to_account: values.save_to_account,
			purchase_order_number: values.purchase_order_number,
			date_required: values.date_required,
			shipping_first_name: values.shipping_first_name,
			shipping_last_name: values.shipping_last_name,
			shipping_company: values.shipping_company,
			shipping_street_address: values.shipping_street_address,
			shipping_street_address_2: values.shipping_street_address_2,
			shipping_country: values.shipping_country || 'Australia',
			shipping_postal_code: values.shipping_postal_code,
			shipping_suburb_city: values.shipping_suburb_city,
			shipping_state: values.shipping_state,
			shipping_phone: values.shipping_phone,
			shipping_fax: values.shipping_fax,
			save_to_address_book: values.save_to_address_book,
			tax_reference: values.tax_reference,
			customer_instructions: values.customer_instructions,
			internal_notes: values.internal_notes,
			tax_inclusive: values.tax_inclusive,
			tax_rate: values.tax_rate,
			shipping_option: values.shipping_option,
			shipping_cost: values.shipping_cost,
			surcharge_percent: values.surcharge_percent,
			amount_paid: values.amount_paid,
			lines: normalizedLines.map((line) => ({
				clientKey: line.clientKey,
				id: line.id,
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
				tax_free: line.tax_free,
				line_note: line.line_note,
				image_url: line.image_url,
				from_catalog: line.from_catalog,
				ignore_backorder: Boolean(line.ignore_backorder)
			}))
		});
	}

	const isFormDirty = $derived(
		mode === 'edit' &&
			!readOnly &&
			draftHydrated &&
			(serializeOrderFormValues(snapshotCurrentValues()) !==
				serializeOrderFormValues(initialValues) ||
				Object.keys(pendingLineImages).length > 0)
	);

	$effect(() => {
		onDirtyChange?.(isFormDirty);
	});

	function handleSelectCustomer(customer: CustomerSearchOption) {
		creatingNewCustomer = false;
		selectedCustomer = customer;
		const updated = applyCustomerToOrderFormValues(snapshotCurrentValues(), customer);
		applyFormValues(updated);
	}

	function handleClearCustomer() {
		selectedCustomer = null;
		customerId = null;
		shippingAddressId = null;
		saveToAccount = false;
		saveToAddressBook = false;
		billingFirstName = '';
		billingLastName = '';
		billingCompany = '';
		billingStreetAddress = '';
		billingStreetAddress2 = '';
		billingCountry = 'Australia';
		billingPostalCode = '';
		billingSuburbCity = '';
		billingState = '';
		billingPhone = '';
		billingFax = '';
		billingEmail = '';
		shippingFirstName = '';
		shippingLastName = '';
		shippingCompany = '';
		shippingStreetAddress = '';
		shippingStreetAddress2 = '';
		shippingCountry = 'Australia';
		shippingPostalCode = '';
		shippingSuburbCity = '';
		shippingState = '';
		shippingPhone = '';
		shippingFax = '';
	}

	function handleStartCreateNewCustomer() {
		if (!creatingNewCustomer) {
			selectedCustomer = null;
			customerId = null;
			shippingAddressId = null;
			saveToAccount = false;
			creatingNewCustomer = true;
		}
		customerDrawerOpen = true;
	}

	function handleCancelCreateNewCustomer() {
		creatingNewCustomer = false;
	}

	function handleSelectAddressBook(addressId: number | null) {
		const addresses = selectedCustomer?.shipping_addresses ?? [];
		const match = addressId ? (addresses.find((a) => a.id === addressId) ?? null) : null;
		const updated = applyShippingAddressToOrderFormValues(
			snapshotCurrentValues(),
			match,
			selectedCustomer?.company ?? ''
		);
		applyFormValues(updated);
	}

	function handleCopyBillingToShipping() {
		shippingFirstName = billingFirstName;
		shippingLastName = billingLastName;
		shippingCompany = billingCompany;
		shippingStreetAddress = billingStreetAddress;
		shippingStreetAddress2 = billingStreetAddress2;
		shippingCountry = billingCountry;
		shippingPostalCode = billingPostalCode;
		shippingSuburbCity = billingSuburbCity;
		shippingState = billingState;
		shippingPhone = billingPhone;
		shippingFax = billingFax;
	}

	const serializedLines = $derived(JSON.stringify(lines));

	$effect(() => {
		if (mode !== 'create' || !draftStorageKey || !draftHydrated) return;

		// Read every field synchronously (including serializedLines for deep line edits)
		// before scheduling the debounced localStorage write.
		const snapshot = snapshotCurrentValues();
		void serializedLines;

		const valuesSnapshot: OrderFormValues = {
			...snapshot,
			lines: snapshot.lines.map((line) => ({ ...$state.snapshot(line) }))
		};
		const customerSnapshot = $state.snapshot(selectedCustomer);

		if (suppressDraftSave) return;

		if (!hasOrderDraftContent(valuesSnapshot, defaultShippingOptionName)) {
			if (draftSaveTimer) {
				clearTimeout(draftSaveTimer);
				draftSaveTimer = undefined;
			}
			pendingDraft = null;
			clearOrderDraft(draftStorageKey);
			draftSavedAt = null;
			draftRestored = false;
			confirmClearDraft = false;
			return;
		}

		pendingDraft = { values: valuesSnapshot, customer: customerSnapshot };
		if (draftSaveTimer) {
			clearTimeout(draftSaveTimer);
		}
		draftSaveTimer = setTimeout(() => {
			flushPendingDraftSave();
		}, 200);

		return () => {
			if (draftSaveTimer) {
				clearTimeout(draftSaveTimer);
				draftSaveTimer = undefined;
			}
		};
	});

	beforeNavigate(() => {
		flushPendingDraftSave();
	});

	$effect(() => {
		if (mode !== 'create' || !draftStorageKey || typeof window === 'undefined') return;

		const handleUnload = () => {
			flushPendingDraftSave();
		};

		window.addEventListener('pagehide', handleUnload);
		window.addEventListener('beforeunload', handleUnload);

		return () => {
			window.removeEventListener('pagehide', handleUnload);
			window.removeEventListener('beforeunload', handleUnload);
			flushPendingDraftSave();
		};
	});

	$effect(() => {
		return () => {
			for (const url of activePreviewUrls) {
				URL.revokeObjectURL(url);
			}
			activePreviewUrls.clear();
		};
	});

	function formatDraftTime(iso: string): string {
		const date = new Date(iso);
		if (Number.isNaN(date.getTime())) return '';
		return date.toLocaleTimeString('en-AU', {
			hour: 'numeric',
			minute: '2-digit'
		});
	}

	const netProductSubtotal = $derived(
		roundTo(
			lines.reduce((sum, line) => sum + calculateLineMetrics(line).lineTotal, 0),
			2
		)
	);

	const selectedShippingOption = $derived(
		findShippingOptionByName(shippingOptions, shippingOption)
	);

	const shippingCalculation = $derived(
		resolveShippingRateForOption(selectedShippingOption, netProductSubtotal, shippingCost, {
			taxInclusive,
			taxRate: Number(taxRate) || 0
		})
	);

	function handleShippingOptionChange(nextOptionName: string) {
		const nextOption = findShippingOptionByName(shippingOptions, nextOptionName);
		if (nextOption?.pricing_mode === 'manual') {
			shippingCost = nextOption.default_cost.toFixed(2);
		}
	}

	const totals = $derived(
		calculateOrderTotals(lines, {
			taxInclusive,
			taxRate,
			shippingCost: shippingCalculation.cost,
			shippingDiscountAmount: 0,
			taxFreeShipping: shippingCalculation.taxFree,
			surchargePercent,
			amountPaid
		})
	);

	function resolveControlLabel(control: HTMLElement): string {
		const ariaLabel = control.getAttribute('aria-label')?.trim();
		if (ariaLabel) return ariaLabel;

		const id = control.getAttribute('id');
		if (id && formEl) {
			for (const label of formEl.querySelectorAll<HTMLLabelElement>('label[for]')) {
				if (label.htmlFor === id) {
					const text = label.textContent?.trim();
					if (text) return text;
				}
			}
		}

		const placeholder = control.getAttribute('placeholder')?.trim();
		if (placeholder) return placeholder;

		const name = control.getAttribute('name')?.trim();
		if (name) return name.replace(/_/g, ' ');

		return '';
	}

	const customerAddressErrorCount = $derived(countCustomerAddressFieldErrors(fieldErrors));

	let lastAutoOpenedFieldErrors: Record<string, string> | null = null;
	$effect(() => {
		const currentErrors = fieldErrors;
		if (currentErrors === lastAutoOpenedFieldErrors) return;
		lastAutoOpenedFieldErrors = currentErrors;
		if (countCustomerAddressFieldErrors(currentErrors) > 0) {
			customerDrawerOpen = true;
			queueMicrotask(() => {
				void customerDrawerRef?.focusFirstInvalidOrError();
			});
		}
	});

	function scrollToFirstError() {
		if (customerDrawerOpen && customerAddressErrorCount > 0) {
			void customerDrawerRef?.focusFirstInvalidOrError();
			return;
		}
		const target =
			formEl?.querySelector<HTMLElement>('.border-red-400, [role="alert"]') ??
			(typeof document !== 'undefined'
				? document.querySelector<HTMLElement>('[role="alert"]')
				: null);
		target?.scrollIntoView({ behavior: 'smooth', block: 'center' });
	}

	$effect(() => {
		const el = formEl;
		if (!el) return;

		let pendingInvalidLabels: string[] = [];
		let invalidBatchScheduled = false;

		const handleInvalid = (event: Event) => {
			const target = event.target;
			if (target instanceof HTMLElement) {
				const label = resolveControlLabel(target);
				if (label) {
					pendingInvalidLabels.push(label);
				}
			}

			if (!invalidBatchScheduled) {
				invalidBatchScheduled = true;
				queueMicrotask(() => {
					const batch = pendingInvalidLabels;
					pendingInvalidLabels = [];
					invalidBatchScheduled = false;
					const summary = summarizeInvalidFieldLabels(batch);
					if (summary) {
						toast.error(summary.title, {
							message: summary.message,
							details: summary.details
						});
					} else {
						toast.error('Required fields missing or invalid', {
							message: 'Please complete all required fields before submitting.'
						});
					}
				});
			}
		};

		el.addEventListener('invalid', handleInvalid, true);
		return () => {
			el.removeEventListener('invalid', handleInvalid, true);
		};
	});

	const isSuperadminReviewMode = $derived(
		mode === 'edit' && isSuperadmin && orderStatus === 'Under Review'
	);

	const requiresRequestedPricing = $derived(requiresRequestedLinePricing(orderStatus));

	const unresolvedRequestedLineCount = $derived(
		lines.filter((line) => {
			const markedForRemoval =
				line.id !== null &&
				line.qty.trim() === '0' &&
				(line.bko.trim() === '' || line.bko.trim() === '0');
			return !markedForRemoval && isRequestedProductLine(line);
		}).length
	);

	$effect(() => {
		onUnresolvedRequestedCountChange?.(unresolvedRequestedLineCount);
	});

	const canSkipReviewOnCreate = $derived(
		mode === 'create' && unresolvedRequestedLineCount === 0
	);

	$effect(() => {
		if (
			mode === 'create' &&
			unresolvedRequestedLineCount > 0 &&
			(skipReview || skipCustomerConfirmation)
		) {
			skipReview = false;
			skipCustomerConfirmation = false;
		}
	});

	function handleSkipReviewChange(checked: boolean) {
		skipReview = checked;
		if (!checked) {
			skipCustomerConfirmation = false;
		}
	}

	function handleSkipCustomerConfirmationChange(checked: boolean) {
		skipCustomerConfirmation = checked;
		if (checked) {
			skipReview = true;
		}
	}

	const submitLabel = $derived(
		mode === 'edit'
			? submitting
				? 'Saving Changes...'
				: creatingNewCustomer && newCustomerUsernameChecking
					? 'Checking Username...'
					: 'Save Changes'
			: skipCustomerConfirmation
				? submitting
					? 'Creating Quote Approved...'
					: creatingNewCustomer && newCustomerUsernameChecking
						? 'Checking Username...'
						: 'Create as Quote Approved'
				: skipReview
					? submitting
						? 'Creating Quote Ready...'
						: creatingNewCustomer && newCustomerUsernameChecking
							? 'Checking Username...'
							: 'Create as Quote Ready'
					: submitting
						? 'Submitting for Review...'
						: creatingNewCustomer && newCustomerUsernameChecking
							? 'Checking Username...'
							: 'Submit for Review'
	);

	const effectiveFooterSaveButton = $derived<OrderFooterSaveButton | null>(
		mode !== 'edit' || readOnly
			? null
			: isSuperadminReviewMode
				? {
						label:
							submitting && activeSubmitIntent === 'save_draft'
								? 'Saving Draft...'
								: 'Save Draft',
						disabled:
							submitting ||
							(creatingNewCustomer && (newCustomerUsernameTaken || newCustomerUsernameChecking)),
						submitIntent: 'save_draft',
						formNoValidate: true,
						tone: 'white'
					}
				: {
						label: submitLabel,
						disabled:
							submitting ||
							(creatingNewCustomer && (newCustomerUsernameTaken || newCustomerUsernameChecking)),
						submitIntent: 'default',
						formNoValidate: false,
						tone: 'blue'
					}
	);

	const effectiveFooterPrimaryAction = $derived<OrderFooterPrimaryAction | null>(
		mode === 'edit' && isSuperadminReviewMode && !readOnly
			? {
					label: 'Submit & Mark Quote Ready',
					loadingLabel: 'Submitting Quote Ready...',
					icon: 'check',
					loading: submitting && activeSubmitIntent === 'quote_ready',
					tone: 'green',
					submitIntent: 'quote_ready',
					disabled:
						submitting ||
						unresolvedRequestedLineCount > 0 ||
						(creatingNewCustomer && (newCustomerUsernameTaken || newCustomerUsernameChecking)),
					title:
						unresolvedRequestedLineCount > 0
							? 'Create or replace all "Will be requested" products in Maropost first'
							: 'Mark Quote Ready and notify creator'
				}
			: footerPrimaryAction
	);

	const effectiveFooterSecondaryActions = $derived<OrderFooterSecondaryAction[]>(
		mode === 'edit' && isSuperadminReviewMode && !readOnly
			? [
					{
						id: 'review-cancel-order',
						label: 'Cancel Order',
						tone: 'danger',
						disabled: submitting,
						onClick: () => (cancelOrderModalOpen = true)
					},
					...footerSecondaryActions
				]
			: [...footerSecondaryActions]
	);

	function resolveIntentFromSubmitter(
		submitter: HTMLElement | null | undefined
	): 'default' | 'save_draft' | 'quote_ready' | 'cancel' {
		const raw = submitter?.getAttribute('data-submit-intent')?.trim();
		if (raw === 'save_draft' || raw === 'quote_ready' || raw === 'cancel') {
			return raw;
		}
		return activeSubmitIntent;
	}

	function triggerCancelOrderSubmit() {
		if (submitting) return;
		activeSubmitIntent = 'cancel';
		if (cancelOrderSubmitBtnEl) {
			cancelOrderSubmitBtnEl.click();
		} else {
			formEl?.requestSubmit();
		}
	}
</script>

<svelte:window
	onkeydown={(e) => {
		if (e.key === 'Escape' && cancelOrderModalOpen && !submitting) {
			cancelOrderModalOpen = false;
		}
	}}
/>

<form
	bind:this={formEl}
	method="POST"
	{action}
	enctype="multipart/form-data"
	class="min-w-0 space-y-6"
	use:enhance={({ formData, submitter, cancel }) => {
		if (readOnly) {
			cancel();
			return;
		}

		const intent = resolveIntentFromSubmitter(submitter);

		if (
			mode === 'create' &&
			(skipReview || skipCustomerConfirmation) &&
			unresolvedRequestedLineCount > 0
		) {
			toast.error('Cannot skip review with requested products', {
				message: `Replace or remove all ${unresolvedRequestedLineCount} "Will be requested" product${unresolvedRequestedLineCount === 1 ? '' : 's'} or uncheck "Skip review" before submitting.`
			});
			activeSubmitIntent = 'default';
			cancel();
			return;
		}

		if (intent === 'quote_ready' && unresolvedRequestedLineCount > 0) {
			toast.error('Resolve requested products first', {
				message: `Create or replace all ${unresolvedRequestedLineCount} "Will be requested" product${unresolvedRequestedLineCount === 1 ? '' : 's'} in Maropost before marking Quote Ready.`
			});
			activeSubmitIntent = 'default';
			cancel();
			return;
		}

		if (intent !== 'save_draft' && intent !== 'cancel') {
			const missingCustomerAddressFields = findMissingRequiredCustomerAddressFields({
				creatingNewCustomer,
				newCustomerUsername,
				newCustomerPassword,
				billingFirstName,
				billingLastName,
				billingPhone,
				billingEmail,
				shippingFirstName,
				shippingLastName,
				shippingPhone
			});
			if (missingCustomerAddressFields.length > 0) {
				customerDrawerOpen = true;
				const summary = summarizeInvalidFieldLabels(missingCustomerAddressFields);
				toast.error(summary?.title ?? 'Required customer or address fields missing', {
					message:
						summary?.message ?? 'Please complete all required customer and address fields.',
					details: summary?.details ?? []
				});
				activeSubmitIntent = 'default';
				cancel();
				queueMicrotask(() => {
					if (typeof requestAnimationFrame === 'function') {
						requestAnimationFrame(() => void customerDrawerRef?.focusFirstInvalidOrError());
					} else {
						void customerDrawerRef?.focusFirstInvalidOrError();
					}
				});
				return;
			}
		}

		if (creatingNewCustomer && newCustomerUsernameChecking && intent !== 'cancel') {
			toast.warning('Checking username', {
				message: 'Please wait for the Maropost username check to finish before submitting.'
			});
			activeSubmitIntent = 'default';
			cancel();
			return;
		}
		if (creatingNewCustomer && newCustomerUsernameTaken && intent !== 'cancel') {
			customerDrawerOpen = true;
			toast.error('Invalid or duplicate username', {
				message: 'Please choose or generate an available username before submitting.'
			});
			activeSubmitIntent = 'default';
			cancel();
			queueMicrotask(() => {
				if (typeof requestAnimationFrame === 'function') {
					requestAnimationFrame(() => void customerDrawerRef?.focusFirstInvalidOrError());
				} else {
					void customerDrawerRef?.focusFirstInvalidOrError();
				}
			});
			return;
		}
		for (const line of lines) {
			if (isRequestedProductLine(line)) {
				const pending = pendingLineImages[line.clientKey];
				if (pending) {
					formData.set(buildLineImageFieldName(line.clientKey), pending.file);
				}
			}
		}
		if (mode === 'create') {
			formData.set('skip_review', skipReview ? 'true' : 'false');
			formData.set('skip_customer_confirmation', skipCustomerConfirmation ? 'true' : 'false');
		}
		formData.set('submit_intent', intent);
		activeSubmitIntent = intent;
		submitting = true;
		return async ({ result, update }) => {
			submitting = false;
			activeSubmitIntent = 'default';
			cancelOrderModalOpen = false;
			if (result.type === 'redirect' || result.type === 'success') {
				toast.clear();
				clearAllPendingLineImages(mode === 'create');
			}
			if (
				mode === 'create' &&
				draftStorageKey &&
				(result.type === 'redirect' || result.type === 'success')
			) {
				suppressDraftSave = true;
				if (draftSaveTimer) {
					clearTimeout(draftSaveTimer);
					draftSaveTimer = undefined;
				}
				pendingDraft = null;
				clearOrderDraft(draftStorageKey);
				draftSavedAt = null;
				draftRestored = false;
				confirmClearDraft = false;
			}
			await update({ reset: false });
			if (result.type === 'success') {
				const successData = result.data as
					| {
							reviewAction?: string;
							quoteReadyNotification?: {
								sent?: boolean;
								recipientEmail?: string | null;
								warning?: string | null;
							};
							maropostResult?: {
								action:
									| 'created'
									| 'split_and_created'
									| 'held_backorder'
									| 'updated_in_place'
									| 'replaced_quote'
									| 'replaced_and_split'
									| 'cancelled_to_backorder';
								maropostOrderId: string | null;
								previousMaropostOrderId?: string | null;
								childBackorder: { id: number; orderNumber: string } | null;
								warnings: string[];
							};
					  }
					| undefined;

				const mp = successData?.maropostResult;
				const notif = successData?.quoteReadyNotification;
				const notifSentSuffix = notif?.sent
					? notif.recipientEmail
						? ` Notification email sent to ${notif.recipientEmail}.`
						: ' Notification email sent to the order creator.'
					: '';
				const notifWarnSuffix =
					notif && !notif.sent
						? ` ${notif.warning || 'Creator notification email could not be sent.'}`
						: '';

				if (mp?.action === 'held_backorder') {
					const baseMsg =
						'All items are currently out of stock in Maropost, so the order was held locally as Backorder.';
					if (notif && !notif.sent) {
						toast.warning('Moved to Backorder', { message: `${baseMsg}${notifWarnSuffix}` });
					} else {
						toast.info('Moved to Backorder', { message: `${baseMsg}${notifSentSuffix}` });
					}
				} else if (mp?.action === 'cancelled_to_backorder') {
					const baseMsg = `Cancelled Maropost Quote ${mp.previousMaropostOrderId} and held locally as Backorder.`;
					if (notif && !notif.sent) {
						toast.warning('Moved to Backorder', { message: `${baseMsg}${notifWarnSuffix}` });
					} else {
						toast.info('Moved to Backorder', { message: `${baseMsg}${notifSentSuffix}` });
					}
				} else if (mp?.action === 'updated_in_place') {
					const hasWarnings = mp.warnings && mp.warnings.length > 0;
					if (hasWarnings || (notif && !notif.sent)) {
						toast.warning('Quote updated in Maropost with warnings', {
							message: `Maropost Quote ${mp.maropostOrderId} updated.${notifSentSuffix}${notifWarnSuffix}${hasWarnings ? ` ${mp.warnings.join('; ')}` : ''}`
						});
					} else {
						toast.success('Quote updated in Maropost', {
							message: `Maropost Quote ${mp.maropostOrderId} updated in place.${notifSentSuffix}`
						});
					}
				} else if (mp?.action === 'replaced_quote') {
					const msg = `Created Quote ${mp.maropostOrderId} and cancelled previous Quote ${mp.previousMaropostOrderId}.`;
					const hasWarnings = mp.warnings && mp.warnings.length > 0;
					if (hasWarnings || (notif && !notif.sent)) {
						toast.warning('Quote replaced in Maropost with warnings', {
							message: `${msg}${notifSentSuffix}${notifWarnSuffix}${hasWarnings ? ` ${mp.warnings.join('; ')}` : ''}`
						});
					} else {
						toast.success('Quote replaced in Maropost', {
							message: `${msg}${notifSentSuffix}`
						});
					}
				} else if (mp?.action === 'replaced_and_split') {
					const splitMsg = mp.childBackorder
						? `Created Quote ${mp.maropostOrderId}, cancelled ${mp.previousMaropostOrderId}, and linked backorder ${mp.childBackorder.orderNumber}.`
						: `Created Quote ${mp.maropostOrderId} and cancelled ${mp.previousMaropostOrderId}.`;
					const hasWarnings = mp.warnings && mp.warnings.length > 0;
					if (hasWarnings || (notif && !notif.sent)) {
						toast.warning('Quote replaced & split with warnings', {
							message: `${splitMsg}${notifSentSuffix}${notifWarnSuffix}${hasWarnings ? ` ${mp.warnings.join('; ')}` : ''}`
						});
					} else {
						toast.success('Quote replaced & split into Backorder', {
							message: `${splitMsg}${notifSentSuffix}`
						});
					}
				} else if (successData?.reviewAction === 'quote_ready') {
					const notif = successData.quoteReadyNotification;
					const maropostPart =
						mp?.action === 'split_and_created' && mp.childBackorder
							? `Created Quote in Maropost (Order ID: ${mp.maropostOrderId}) and linked backorder ${mp.childBackorder.orderNumber}.`
							: mp?.maropostOrderId
								? `Created Quote in Maropost (Order ID: ${mp.maropostOrderId}).`
								: '';
					const quoteTitle = mp?.maropostOrderId
						? 'Quote created in Maropost'
						: 'Marked as Quote Ready';
					const statusPart = maropostPart || 'Order status updated to Quote Ready.';

					if (notif?.sent) {
						const emailPart = notif.recipientEmail
							? `Notification email sent to ${notif.recipientEmail}.`
							: 'Notification email sent to the order creator.';
						toast.success(quoteTitle, {
							message: [statusPart, emailPart].filter(Boolean).join(' ')
						});
					} else if (notif) {
						const warnPart =
							notif.warning ||
							'Creator notification email could not be sent.';
						toast.warning(quoteTitle, {
							message: [statusPart, warnPart].filter(Boolean).join(' ')
						});
					} else {
						toast.success(quoteTitle, {
							message: statusPart
						});
					}
				} else if (mp?.action === 'split_and_created') {
					toast.success('Quote created & split into Backorder', {
						message: mp.childBackorder
							? `Created Quote in Maropost (Order ID: ${mp.maropostOrderId}) and linked backorder ${mp.childBackorder.orderNumber}.`
							: `Created Quote in Maropost (Order ID: ${mp.maropostOrderId}).`
					});
				} else if (mp?.action === 'created') {
					toast.success('Quote created in Maropost', {
						message: `Maropost Order ID: ${mp.maropostOrderId}. Status set to Quote.`
					});
				} else if (successData?.reviewAction === 'save_draft') {
					toast.success('Draft saved', {
						message: 'Changes saved. Order remains Under Review.'
					});
				} else if (successData?.reviewAction === 'cancel') {
					toast.success('Order cancelled', {
						message: 'Order status changed to Cancelled.'
					});
				} else {
					const targetLabel = orderDisplayNumber ? `${orderType} ${orderDisplayNumber}` : orderType;
					toast.success(`${orderType} saved`, {
						message: `${targetLabel} updated successfully (Status: ${orderStatus}).`
					});
				}
			} else if (result.type === 'failure') {
				const failureData = result.data as
					| {
							error?: string | null;
							maropostError?: string | null;
							fieldErrors?: Record<string, string> | null;
					  }
					| undefined;
				const defaultTitle = failureData?.maropostError
					? 'Maropost order creation failed'
					: 'Unable to submit order';
				const payload = buildOrderErrorToastPayload(
					failureData?.error,
					failureData?.fieldErrors,
					defaultTitle
				);
				if (payload) {
					toast.error(payload.title, {
						message: payload.message,
						details: payload.details
					});
				} else {
					toast.error(defaultTitle, {
						message: 'Please review the form and try again.'
					});
				}
				queueMicrotask(() => {
					if (typeof requestAnimationFrame === 'function') {
						requestAnimationFrame(() => scrollToFirstError());
					} else {
						scrollToFirstError();
					}
				});
			} else if (result.type === 'error') {
				const message =
					result.error instanceof Error
						? result.error.message
						: 'An unexpected error occurred while submitting the order.';
				toast.error('Submission failed', { message });
			}
		};
	}}
>
	<input type="hidden" name="customer_id" value={customerId ?? ''} />
	<input type="hidden" name="shipping_address_id" value={shippingAddressId ?? ''} />
	<input type="hidden" name="create_new_customer" value={creatingNewCustomer ? 'true' : 'false'} />
	<input type="hidden" name="tax_rate" value={taxRate} />
	<input type="hidden" name="amount_paid" value={amountPaid} />
	<input type="hidden" name="orderLinesJson" value={serializedLines} />
	{#if mode === 'create'}
		<input type="hidden" name="status" value={orderStatus} />
	{/if}

	{#if formError}
		<div class="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700" role="alert">
			{formError}
		</div>
	{/if}

	{#if mode === 'create' && draftStorageKey && (draftSavedAt || draftRestored)}
		<div
			role="status"
			class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50/80 px-4 py-3 text-xs text-emerald-950"
		>
			<div class="space-y-0.5">
				<div class="flex flex-wrap items-center gap-x-2 gap-y-0.5">
					<span class="font-semibold">
						{draftRestored ? 'Draft restored from this browser' : 'Draft auto-saved locally'}
					</span>
					{#if draftSavedAt}
						{@const savedTime = formatDraftTime(draftSavedAt)}
						{#if savedTime}
							<span class="text-emerald-800">· Last saved at {savedTime}</span>
						{/if}
					{/if}
				</div>
				{#if draftRestored && creatingNewCustomer && !newCustomerPassword}
					<p class="text-amber-800">
						New customer password is not saved locally for security—re-enter or generate a
						password before saving.
					</p>
				{/if}
			</div>

			<div class="flex items-center gap-2">
				{#if confirmClearDraft}
					<button
						type="button"
						onclick={handleClearDraft}
						class="rounded-lg bg-red-600 px-2.5 py-1 text-xs font-semibold text-white transition-colors hover:bg-red-700"
					>
						Confirm clear
					</button>
					<button
						type="button"
						onclick={() => (confirmClearDraft = false)}
						class="rounded-lg border border-emerald-300 bg-white px-2.5 py-1 text-xs font-medium text-emerald-900 transition-colors hover:bg-emerald-100"
					>
						Keep
					</button>
				{:else}
					<button
						type="button"
						onclick={() => (confirmClearDraft = true)}
						class="rounded-lg border border-emerald-300 bg-white px-2.5 py-1 text-xs font-medium text-emerald-900 transition-colors hover:bg-emerald-100"
					>
						Clear draft
					</button>
				{/if}
			</div>
		</div>
	{/if}

	<fieldset disabled={readOnly} class="min-w-0 space-y-6">
	<OrderLinesSection
		{mode}
		{orderId}
		{isSuperadminReviewMode}
		{requiresRequestedPricing}
		{readOnly}
		selectedCustomerId={customerId}
		selectedCustomerUsername={selectedCustomer?.username ?? null}
		{selectedCustomerLabel}
		bind:lines
		bind:taxInclusive
		{taxRate}
		bind:stockBySku
		lineError={fieldErrors.lines ?? null}
		{pendingLineImages}
		onSelectLineImage={setPendingLineImage}
		onRemoveLineImage={removePendingLineImage}
		onClearAllLineImages={() => clearAllPendingLineImages(true)}
		onImagePreviewError={fallbackPreviewToDataUrl}
	/>

	<OrderBackorderLinesSection
		{lines}
		{stockBySku}
		{taxInclusive}
		{taxRate}
		{childBackorders}
		{readOnly}
		onRemoveFromBackorder={handleRemoveFromBackorder}
	/>

	<OrderShippingAndTotalsSection
		bind:customerInstructions
		bind:internalNotes
		bind:shippingOption
		bind:shippingCost
		bind:surchargePercent
		{shippingOptions}
		{selectedShippingOption}
		matchedTier={shippingCalculation.matchedTier}
		rawShippingCost={shippingCalculation.rawCost}
		effectiveShippingCost={shippingCalculation.cost}
		effectiveTaxFreeShipping={shippingCalculation.taxFree}
		shippingPriceTaxInclusive={shippingCalculation.taxInclusive}
		shippingOptionError={fieldErrors.shipping_option ?? null}
		shippingCostError={fieldErrors.shipping_cost ?? null}
		{canManageShipping}
		onShippingOptionChange={handleShippingOptionChange}
		{totals}
	/>
	</fieldset>

	{#if (isSuperadminReviewMode && !readOnly) || (mode === 'edit' && !readOnly && hasMaropostOrder && isMaropostQuoteSyncStatus(orderStatus)) || mode === 'create'}
		<div class="space-y-3 border-t border-slate-200 pt-5">
			{#if isSuperadminReviewMode && !readOnly}
				{#if unresolvedRequestedLineCount > 0}
					<div class="rounded-lg border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-900">
						Resolve all {unresolvedRequestedLineCount} <span class="font-semibold">"Will be requested"</span> product{unresolvedRequestedLineCount === 1 ? '' : 's'} (create in Maropost or replace with catalog items) before marking <span class="font-semibold">Quote Ready</span>. You can still use <span class="font-semibold">Save Draft</span> to save progress while <span class="font-semibold">Under Review</span>.
					</div>
				{:else}
					<div class="rounded-lg border border-teal-200 bg-teal-50 px-4 py-2.5 text-xs text-teal-900">
						Submitting will change the status to <span class="font-semibold">Quote Ready</span>
						{#if creatorSummary}
							and notify <span class="font-semibold">{creatorSummary.name ? `${creatorSummary.name} (${creatorSummary.email})` : creatorSummary.email}</span> by email so they can send the quote to the customer.
						{:else}
							and email the order creator so they can send the quote to the customer.
						{/if}
					</div>
				{/if}
			{/if}

			{#if mode === 'edit' && !readOnly && hasMaropostOrder && isMaropostQuoteSyncStatus(orderStatus)}
				<div class="rounded-lg border border-cyan-200 bg-cyan-50/70 px-4 py-2.5 text-xs text-cyan-900">
					Synced with <span class="font-semibold">Maropost</span>: address, note, and status edits update this Quote ID in place; line item, quantity, price, discount, or shipping changes create a new Maropost Quote ID and cancel the previous one.
				</div>
			{/if}

			{#if mode === 'create'}
				<div class="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
					<div class="space-y-1.5">
						<div class="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-5">
							<label
								class="inline-flex items-start gap-2 text-sm text-slate-700 {readOnly || submitting || !canSkipReviewOnCreate ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'}"
							>
								<input
									type="checkbox"
									name="skip_review"
									checked={skipReview}
									disabled={readOnly || submitting || !canSkipReviewOnCreate}
									onchange={(e) => handleSkipReviewChange(e.currentTarget.checked)}
									class="mt-0.5 h-4 w-4 rounded border-slate-300 text-green-700 focus:ring-green-600 disabled:cursor-not-allowed"
								/>
								<span class="leading-tight">
									<span class="font-medium text-slate-900">Skip review</span>
									<span class="block text-xs text-slate-500">Create as Quote Ready</span>
								</span>
							</label>

							<label
								class="inline-flex items-start gap-2 text-sm text-slate-700 {readOnly || submitting || !canSkipReviewOnCreate ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'}"
							>
								<input
									type="checkbox"
									name="skip_customer_confirmation"
									checked={skipCustomerConfirmation}
									disabled={readOnly || submitting || !canSkipReviewOnCreate}
									onchange={(e) => handleSkipCustomerConfirmationChange(e.currentTarget.checked)}
									class="mt-0.5 h-4 w-4 rounded border-slate-300 text-green-700 focus:ring-green-600 disabled:cursor-not-allowed"
								/>
								<span class="leading-tight">
									<span class="font-medium text-slate-900">Skip customer confirmation</span>
									<span class="block text-xs text-slate-500">Create as Quote Approved</span>
								</span>
							</label>
						</div>
						{#if !canSkipReviewOnCreate}
							<p class="text-xs text-amber-800">
								Skip options are unavailable while "Will be requested" products are on this order.
							</p>
						{/if}
					</div>

					<div class="flex flex-col-reverse gap-3 sm:flex-row sm:items-center sm:justify-end">
						<a
							href={cancelHref}
							class="inline-flex min-h-11 items-center justify-center rounded-lg border border-slate-300 bg-white px-5 py-2.5 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50"
						>
							Cancel
						</a>
						{#if !readOnly}
							<button
								type="submit"
								data-submit-intent="default"
								disabled={submitting || (creatingNewCustomer && (newCustomerUsernameTaken || newCustomerUsernameChecking))}
								class="inline-flex min-h-11 items-center justify-center rounded-lg bg-green-700 px-6 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-green-800 disabled:opacity-60"
							>
								{submitLabel}
							</button>
						{/if}
					</div>
				</div>
			{/if}
		</div>
	{/if}

	{#if isSuperadminReviewMode && !readOnly}
		<button
			bind:this={cancelOrderSubmitBtnEl}
			type="submit"
			formnovalidate
			data-submit-intent="cancel"
			class="hidden"
			aria-hidden="true"
			tabindex="-1"
		></button>
	{/if}

	<OrderCustomerDrawer
		bind:this={customerDrawerRef}
		bind:open={customerDrawerOpen}
		{readOnly}
		escapeDisabled={cancelOrderModalOpen}
		{selectedCustomer}
		{customerId}
		{creatingNewCustomer}
		bind:newCustomerUsername
		bind:newCustomerPassword
		bind:newCustomerUsernameTaken
		bind:newCustomerUsernameChecking
		bind:shippingAddressId
		shippingAddresses={selectedCustomer?.shipping_addresses ?? []}
		bind:salesChannel
		bind:orderType
		bind:docTemplate
		bind:billingFirstName
		bind:billingLastName
		bind:billingCompany
		bind:billingStreetAddress
		bind:billingStreetAddress2
		bind:billingCountry
		bind:billingPostalCode
		bind:billingSuburbCity
		bind:billingState
		bind:billingPhone
		bind:billingFax
		bind:billingEmail
		bind:saveToAccount
		bind:purchaseOrderNumber
		bind:dateRequired
		bind:shippingFirstName
		bind:shippingLastName
		bind:shippingCompany
		bind:shippingStreetAddress
		bind:shippingStreetAddress2
		bind:shippingCountry
		bind:shippingPostalCode
		bind:shippingSuburbCity
		bind:shippingState
		bind:shippingPhone
		bind:shippingFax
		bind:saveToAddressBook
		bind:taxReference
		{fieldErrors}
		onCancelCreateNew={handleCancelCreateNewCustomer}
		onSelectAddressBook={handleSelectAddressBook}
		onCopyBillingToShipping={handleCopyBillingToShipping}
	/>

	<OrderCustomerFooter
		{selectedCustomer}
		{creatingNewCustomer}
		{newCustomerUsername}
		{newCustomerUsernameTaken}
		{newCustomerUsernameChecking}
		{billingFirstName}
		{billingLastName}
		{billingCompany}
		{billingPhone}
		{billingEmail}
		{shippingSuburbCity}
		{shippingState}
		{readOnly}
		{customerAddressErrorCount}
		showStatusControl={mode === 'edit'}
		{orderStatus}
		saveButton={effectiveFooterSaveButton}
		primaryAction={effectiveFooterPrimaryAction}
		secondaryActions={effectiveFooterSecondaryActions}
		{historyCount}
		{onOpenHistory}
		onSelectCustomer={handleSelectCustomer}
		onClearCustomer={handleClearCustomer}
		onStartCreateNew={handleStartCreateNewCustomer}
		onCancelCreateNew={handleCancelCreateNewCustomer}
		onOpenDrawer={() => (customerDrawerOpen = true)}
	/>
</form>

{#if cancelOrderModalOpen}
	<div class="fixed inset-0 z-50 flex items-center justify-center p-4">
		<button
			type="button"
			aria-label="Close cancel order confirmation"
			onclick={() => {
				if (!submitting) cancelOrderModalOpen = false;
			}}
			class="fixed inset-0 bg-slate-900/50 backdrop-blur-[1px]"
		></button>

		<div
			role="dialog"
			aria-modal="true"
			aria-labelledby="cancel-review-order-title"
			class="relative z-10 w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl"
		>
			<h2 id="cancel-review-order-title" class="text-lg font-semibold text-slate-900">
				Cancel Order?
			</h2>
			<p class="mt-2 text-sm text-slate-600">
				This will change the order status from <span class="font-semibold text-sky-700">Under Review</span> to{' '}
				<span class="font-semibold text-red-700">Cancelled</span> without sending a Quote Ready email notification.
			</p>

			<div class="mt-5 flex items-center justify-end gap-2">
				<button
					type="button"
					disabled={submitting}
					onclick={() => (cancelOrderModalOpen = false)}
					class="min-h-10 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
				>
					Keep Reviewing
				</button>
				<button
					type="button"
					disabled={submitting}
					onclick={triggerCancelOrderSubmit}
					class="min-h-10 rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-60"
				>
					{submitting && activeSubmitIntent === 'cancel' ? 'Cancelling...' : 'Confirm Cancel Order'}
				</button>
			</div>
		</div>
	</div>
{/if}
