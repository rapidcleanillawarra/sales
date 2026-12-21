<script module lang="ts">
	import type { SupplierOption } from '#lib/orders/requested-product-meta.ts';

	const SUPPLIER_CLIENT_CACHE_TTL_MS = 5 * 60 * 1000;
	let cachedSuppliers: SupplierOption[] | null = null;
	let cachedSuppliersFetchedAt = 0;
	let cachedSuppliersConfigured = true;
	let inFlightSuppliersPromise: Promise<{
		configured: boolean;
		suppliers: SupplierOption[];
		error: string | null;
	}> | null = null;

	const BRAND_CLIENT_CACHE_TTL_MS = 5 * 60 * 1000;
	let cachedBrands: string[] | null = null;
	let cachedBrandsFetchedAt = 0;
	let cachedBrandsConfigured = true;
	let inFlightBrandsPromise: Promise<{
		configured: boolean;
		brands: string[];
		error: string | null;
	}> | null = null;
</script>

<script lang="ts">
	import { untrack } from 'svelte';
	import { resolveDisplayProductImageUrl } from '#lib/orders/product-image-proxy.ts';
	import {
		calculateLineGrossProfit,
		calculateLineMetrics,
		calculateOrderTotals,
		parseOptionalNonNegativeNumber,
		roundTo
	} from '#lib/orders/calculations.ts';
	import {
		DEFAULT_TAX_RATE,
		ORDER_FIELD_LIMITS,
		createEmptyOrderLine,
		formatCurrency,
		isRequestedProductLine,
		type OrderLineDiscountType,
		type OrderLineDraft,
		type ProductSearchOption,
		type ProductSuggestionScope,
		type SuggestedProductOption
	} from '#lib/orders/constants.ts';
	import {
		hydrateImportedLines,
		parseImportLinesText
	} from '#lib/orders/import-lines.ts';
	import {
		ORDER_LINE_IMAGE_ACCEPT,
		validateLineImageFile
	} from '#lib/orders/line-images.ts';
	import {
		formatProductStockTooltip,
		isLineBackordered,
		type ProductStockInfo
	} from '#lib/orders/product-stock.ts';
	import {
		createEmptyRequestedProductMetaStore,
		formatMaropostSkuConflictMessage,
		getMissingMaropostProductFields,
		loadRequestedProductMetaMap,
		removeRequestedLineMeta,
		resolveRequestedLineMeta,
		saveRequestedProductMetaMap,
		upsertRequestedLineMeta,
		type MaropostSkuConflict,
		type RequestedLineProductMeta,
		type RequestedProductMetaStore,
		type SearchableDropdownOption
	} from '#lib/orders/requested-product-meta.ts';
	import { toast } from '#lib/toast.svelte.ts';
	import OrderSuggestedProductsModal from './OrderSuggestedProductsModal.svelte';
	import SearchableDropdown from './SearchableDropdown.svelte';

	interface PendingLineImage {
		file: File;
		previewUrl: string;
	}

	interface Props {
		mode?: 'create' | 'edit';
		orderId?: number | null;
		isSuperadminReviewMode?: boolean;
		requiresRequestedPricing?: boolean;
		readOnly?: boolean;
		selectedCustomerId?: number | null;
		selectedCustomerUsername?: string | null;
		selectedCustomerLabel?: string | null;
		lines: OrderLineDraft[];
		taxInclusive: boolean;
		taxRate?: number | string;
		stockBySku?: Record<string, ProductStockInfo>;
		lineError?: string | null;
		pendingLineImages?: Record<string, PendingLineImage>;
		onSelectLineImage?: (clientKey: string, file: File) => void;
		onRemoveLineImage?: (clientKey: string) => void;
		onClearAllLineImages?: () => void;
		onImagePreviewError?: (clientKey: string) => void;
	}

	let {
		mode = 'create',
		orderId = null,
		isSuperadminReviewMode = false,
		requiresRequestedPricing = false,
		readOnly = false,
		selectedCustomerId = null,
		selectedCustomerUsername = null,
		selectedCustomerLabel = null,
		lines = $bindable(),
		taxInclusive = $bindable(),
		taxRate = DEFAULT_TAX_RATE,
		stockBySku = $bindable<Record<string, ProductStockInfo>>({}),
		lineError = null,
		pendingLineImages = {},
		onSelectLineImage,
		onRemoveLineImage,
		onClearAllLineImages,
		onImagePreviewError
	}: Props = $props();

	let imageUploadError = $state<string | null>(null);

	let quickAddQuery = $state('');
	let searchInputEl: HTMLInputElement | undefined = $state();
	let searchContainerEl: HTMLDivElement | undefined = $state();

	let searchResults = $state<(ProductSearchOption & Partial<SuggestedProductOption>)[]>([]);
	let searchSuggestionScope = $state<ProductSuggestionScope | null>(null);
	let searchCustomerHasHistory = $state<boolean>(true);
	let searching = $state(false);
	let dropdownOpen = $state(false);
	let searchError = $state<string | null>(null);
	let activeIndex = $state(-1);
	let debounceTimer: ReturnType<typeof setTimeout> | undefined;
	let requestSeq = 0;
	let failedImageUrls = $state<Record<string, boolean>>({});
	let suggestionsModalOpen = $state(false);
	let suggestionsModalInitialTab = $state<'recent' | 'top'>('recent');
	let lastSuggestionCustomerKey: string | null = null;

	const existingQtyBySku = $derived.by(() => {
		const counts: Record<string, number> = {};
		for (const line of lines) {
			const key = line.sku.trim().toLowerCase();
			if (!key) continue;
			const qty = Number(line.qty);
			counts[key] = (counts[key] ?? 0) + (Number.isFinite(qty) && qty > 0 ? qty : 0);
		}
		return counts;
	});

	$effect(() => {
		const customerKey = `${selectedCustomerId ?? ''}|${(selectedCustomerUsername ?? '').trim().toLowerCase()}`;
		if (lastSuggestionCustomerKey === null) {
			lastSuggestionCustomerKey = customerKey;
			return;
		}
		if (customerKey === lastSuggestionCustomerKey) return;
		lastSuggestionCustomerKey = customerKey;

		if (quickAddQuery.trim() === '') {
			searchResults = [];
			searchSuggestionScope = null;
			searchCustomerHasHistory = true;
			if (dropdownOpen) {
				void fetchProducts('');
			}
		}
	});

	let inlineTarget = $state<{ clientKey: string; field: 'sku' | 'name' } | null>(null);
	let inlineAnchorEl: HTMLInputElement | null = null;
	let inlineDropdownEl: HTMLDivElement | undefined = $state();
	let inlineDropdownStyle = $state('');
	let inlineResults = $state<ProductSearchOption[]>([]);
	let inlineSearching = $state(false);
	let inlineError = $state<string | null>(null);
	let inlineActiveIndex = $state(-1);
	let inlineDebounceTimer: ReturnType<typeof setTimeout> | undefined;
	let inlineRequestSeq = 0;

	type ProductRefreshField =
		| 'maropost_inventory_id'
		| 'model'
		| 'is_active'
		| 'default_price'
		| 'default_purchase_price'
		| 'tax_free'
		| 'image_url';

	interface ProductRefreshResponse {
		synced?: boolean;
		found?: boolean;
		updated?: boolean;
		changedFields?: ProductRefreshField[];
		product?: (ProductSearchOption & { is_active: boolean }) | null;
		reason?: string;
	}

	interface LineSelectionBaseline {
		sku: string;
		name: string;
		buy_price: string;
		unit_price: string;
		tax_free: boolean;
		image_url: string | null;
	}

	function hasBuyPriceValue(value: string | number | null | undefined): boolean {
		return String(value ?? '').trim() !== '';
	}

	let importModalOpen = $state(false);
	let importText = $state('');
	let importError = $state<string | null>(null);
	let importing = $state(false);
	let importSummary = $state<{
		importedCount: number;
		matchedCount: number;
		unmatchedSkus: string[];
		lookupWarning: string | null;
	} | null>(null);

	let refreshingLineKeys = $state<Record<string, boolean>>({});
	let mobileEditingKeys = $state<Record<string, boolean>>({});
	let refreshNotice = $state<{ tone: 'info' | 'warning'; message: string } | null>(null);
	const lineRefreshSeq = new Map<string, number>();
	const inFlightSkuRefreshes = new Map<string, Promise<ProductRefreshResponse | null>>();
	const hydratedBuyPriceKeys = new Set<string>();
	let destroyed = false;

	let requestedMetaStore = $state<RequestedProductMetaStore>(
		createEmptyRequestedProductMetaStore()
	);
	let hydratedMetaOrderId: number | null = null;
	let brandOptions = $state<string[]>(cachedBrands ?? []);
	let brandsLoading = $state(false);
	let brandsError = $state<string | null>(null);
	let brandsConfigured = $state(cachedBrandsConfigured);
	let supplierOptions = $state<SupplierOption[]>(cachedSuppliers ?? []);
	let suppliersLoading = $state(false);
	let suppliersError = $state<string | null>(null);
	let suppliersConfigured = $state(cachedSuppliersConfigured);
	let creatingLineKeys = $state<Record<string, boolean>>({});
	let maropostSkuConflicts = $state<Record<string, MaropostSkuConflict>>({});
	let skuConflictTooltip = $state<{
		clientKey: string;
		message: string;
		top: number;
		left: number;
	} | null>(null);
	const checkedMaropostSkus = new Set<string>();
	const inFlightMaropostSkus = new Set<string>();
	let hasRunInitialMaropostSkuCheck = false;
	let maropostSkuCheckTimer: ReturnType<typeof setTimeout> | undefined;
	let loadingStockSkus = $state<Record<string, boolean>>({});
	const checkedStockSkus = new Set<string>();
	const inFlightStockSkus = new Set<string>();

	const brandDropdownOptions = $derived<SearchableDropdownOption[]>(
		brandOptions.map((brand) => ({ value: brand, label: brand }))
	);

	const supplierDropdownOptions = $derived<SearchableDropdownOption[]>(
		supplierOptions.map((supplier) => ({
			value: supplier.supplier_id,
			label: supplier.supplier_name,
			sublabel: supplier.supplier_id
		}))
	);

	function isMissingRequiredPrice(value: string | number | null | undefined): boolean {
		const trimmed = String(value ?? '').trim();
		if (!trimmed) return true;
		const parsed = Number(trimmed);
		return !Number.isFinite(parsed) || parsed <= 0;
	}

	function getLineMeta(line: OrderLineDraft): RequestedLineProductMeta | null {
		return resolveRequestedLineMeta(requestedMetaStore, line);
	}

	function updateLineMeta(
		line: OrderLineDraft,
		patch: Partial<Pick<RequestedLineProductMeta, 'brand' | 'supplier_id' | 'supplier_name'>>
	) {
		const next = upsertRequestedLineMeta(requestedMetaStore, line, patch);
		requestedMetaStore = next;
		if (orderId !== null) {
			saveRequestedProductMetaMap(orderId, next);
		}
	}

	function deleteLineMeta(line: OrderLineDraft) {
		const next = removeRequestedLineMeta(requestedMetaStore, line);
		requestedMetaStore = next;
		if (orderId !== null) {
			saveRequestedProductMetaMap(orderId, next);
		}
	}

	async function ensureSuppliersLoaded(forceRefresh = false) {
		const now = Date.now();
		if (
			!forceRefresh &&
			cachedSuppliers !== null &&
			now - cachedSuppliersFetchedAt < SUPPLIER_CLIENT_CACHE_TTL_MS
		) {
			supplierOptions = cachedSuppliers;
			suppliersConfigured = cachedSuppliersConfigured;
			suppliersError = null;
			return;
		}

		suppliersLoading = true;
		suppliersError = null;

		try {
			if (!inFlightSuppliersPromise || forceRefresh) {
				inFlightSuppliersPromise = (async () => {
					try {
						const res = await fetch('/admin/orders/api/suppliers');
						const payload = (await res.json().catch(() => ({}))) as {
							configured?: boolean;
							suppliers?: SupplierOption[];
							error?: string;
						};
						if (!res.ok) {
							return {
								configured: true,
								suppliers: [],
								error: payload.error || `Failed to load suppliers (HTTP ${res.status}).`
							};
						}
						const configured = payload.configured !== false;
						const suppliers = Array.isArray(payload.suppliers) ? payload.suppliers : [];
						cachedSuppliers = suppliers;
						cachedSuppliersConfigured = configured;
						cachedSuppliersFetchedAt = Date.now();
						return { configured, suppliers, error: null };
					} catch (err) {
						return {
							configured: true,
							suppliers: [],
							error:
								err instanceof Error ? err.message : 'Unable to load suppliers from Maropost.'
						};
					} finally {
						inFlightSuppliersPromise = null;
					}
				})();
			}

			const result = await inFlightSuppliersPromise;
			if (destroyed) return;
			suppliersConfigured = result.configured;
			if (result.error) {
				suppliersError = result.error;
			} else {
				supplierOptions = result.suppliers;
				suppliersError = null;
			}
		} finally {
			if (!destroyed) {
				suppliersLoading = false;
			}
		}
	}

	async function ensureBrandsLoaded(forceRefresh = false) {
		const now = Date.now();
		if (
			!forceRefresh &&
			cachedBrands !== null &&
			now - cachedBrandsFetchedAt < BRAND_CLIENT_CACHE_TTL_MS
		) {
			brandOptions = cachedBrands;
			brandsConfigured = cachedBrandsConfigured;
			brandsError = null;
			return;
		}

		brandsLoading = true;
		brandsError = null;

		try {
			if (!inFlightBrandsPromise || forceRefresh) {
				inFlightBrandsPromise = (async () => {
					try {
						const res = await fetch('/admin/orders/api/brands');
						const payload = (await res.json().catch(() => ({}))) as {
							configured?: boolean;
							brands?: string[];
							error?: string;
						};
						if (!res.ok) {
							return {
								configured: true,
								brands: [],
								error: payload.error || `Failed to load brands (HTTP ${res.status}).`
							};
						}
						const configured = payload.configured !== false;
						const brands = Array.isArray(payload.brands) ? payload.brands : [];
						cachedBrands = brands;
						cachedBrandsConfigured = configured;
						cachedBrandsFetchedAt = Date.now();
						return { configured, brands, error: null };
					} catch (err) {
						return {
							configured: true,
							brands: [],
							error: err instanceof Error ? err.message : 'Unable to load brands from Maropost.'
						};
					} finally {
						inFlightBrandsPromise = null;
					}
				})();
			}

			const result = await inFlightBrandsPromise;
			if (destroyed) return;
			brandsConfigured = result.configured;
			if (result.error) {
				brandsError = result.error;
			} else {
				brandOptions = result.brands;
				brandsError = null;
			}
		} finally {
			if (!destroyed) {
				brandsLoading = false;
			}
		}
	}

	function setLineCreating(clientKey: string, active: boolean) {
		if (active) {
			creatingLineKeys = { ...creatingLineKeys, [clientKey]: true };
		} else if (clientKey in creatingLineKeys) {
			const { [clientKey]: _removed, ...rest } = creatingLineKeys;
			creatingLineKeys = rest;
		}
	}

	function getMaropostSkuConflict(line: OrderLineDraft): MaropostSkuConflict | null {
		if (!isRequestedProductLine(line)) return null;
		const trimmed = line.sku.trim();
		if (!trimmed) return null;
		return maropostSkuConflicts[trimmed.toLowerCase()] ?? null;
	}

	function getLineProductStock(line: OrderLineDraft): ProductStockInfo | null {
		if (!line.from_catalog) return null;
		const trimmed = line.sku.trim();
		if (!trimmed) return null;
		return stockBySku[trimmed.toLowerCase()] ?? null;
	}

	function isLineStockLoading(line: OrderLineDraft): boolean {
		if (!line.from_catalog) return false;
		const trimmed = line.sku.trim();
		if (!trimmed) return false;
		return Boolean(loadingStockSkus[trimmed.toLowerCase()]);
	}

	async function fetchProductStockForSkus(skus: string[]) {
		const batch: string[] = [];
		const seen = new Set<string>();

		for (const rawSku of skus) {
			const trimmed = rawSku.trim();
			if (!trimmed) continue;
			const lower = trimmed.toLowerCase();
			if (checkedStockSkus.has(lower) || inFlightStockSkus.has(lower) || seen.has(lower)) {
				continue;
			}
			seen.add(lower);
			batch.push(trimmed);
		}

		if (batch.length === 0) return;

		const nextLoading: Record<string, boolean> = { ...loadingStockSkus };
		for (const sku of batch) {
			const lower = sku.toLowerCase();
			inFlightStockSkus.add(lower);
			nextLoading[lower] = true;
		}
		loadingStockSkus = nextLoading;

		try {
			const res = await fetch('/admin/orders/api/products/stock', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ skus: batch })
			});
			if (!res.ok || destroyed) return;

			const payload = (await res.json().catch(() => ({}))) as {
				configured?: boolean;
				stockBySku?: Record<string, ProductStockInfo>;
			};
			if (destroyed || payload.configured === false) return;

			for (const sku of batch) {
				checkedStockSkus.add(sku.toLowerCase());
			}

			if (payload.stockBySku && Object.keys(payload.stockBySku).length > 0) {
				stockBySku = {
					...stockBySku,
					...payload.stockBySku
				};
			}
		} catch {
			// Ignore transient stock lookup failures
		} finally {
			for (const sku of batch) {
				inFlightStockSkus.delete(sku.toLowerCase());
			}
			if (!destroyed) {
				const updatedLoading = { ...loadingStockSkus };
				for (const sku of batch) {
					delete updatedLoading[sku.toLowerCase()];
				}
				loadingStockSkus = updatedLoading;
			}
		}
	}

	function showSkuConflictTooltip(clientKey: string, message: string, target: HTMLElement) {
		const rect = target.getBoundingClientRect();
		const left = Math.min(Math.max(12, rect.right + 10), Math.max(12, window.innerWidth - 300));
		const top = Math.min(Math.max(24, rect.top + rect.height / 2), window.innerHeight - 24);
		skuConflictTooltip = { clientKey, message, top, left };
	}

	function hideSkuConflictTooltip(clientKey?: string) {
		if (!clientKey || skuConflictTooltip?.clientKey === clientKey) {
			skuConflictTooltip = null;
		}
	}

	async function checkMaropostSkus(skus: string[]) {
		const batch: string[] = [];
		const seen = new Set<string>();

		for (const rawSku of skus) {
			const trimmed = rawSku.trim();
			if (!trimmed) continue;
			const lower = trimmed.toLowerCase();
			if (checkedMaropostSkus.has(lower) || inFlightMaropostSkus.has(lower) || seen.has(lower)) {
				continue;
			}
			seen.add(lower);
			batch.push(trimmed);
		}

		if (batch.length === 0) return;

		for (const sku of batch) {
			inFlightMaropostSkus.add(sku.toLowerCase());
		}

		try {
			const res = await fetch('/admin/orders/api/products/check-skus', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ skus: batch })
			});
			if (!res.ok || destroyed) return;

			const payload = (await res.json().catch(() => ({}))) as {
				configured?: boolean;
				existing?: Record<string, MaropostSkuConflict>;
			};
			if (destroyed || payload.configured === false) return;

			for (const sku of batch) {
				checkedMaropostSkus.add(sku.toLowerCase());
			}

			if (payload.existing && Object.keys(payload.existing).length > 0) {
				maropostSkuConflicts = {
					...maropostSkuConflicts,
					...payload.existing
				};
			}
		} catch {
			// Ignore transient Maropost SKU check failures
		} finally {
			for (const sku of batch) {
				inFlightMaropostSkus.delete(sku.toLowerCase());
			}
		}
	}

	async function handleCreateProductInMaropost(line: OrderLineDraft) {
		if (creatingLineKeys[line.clientKey]) return;

		const lineMeta = getLineMeta(line);
		const brand = lineMeta?.brand ?? '';
		const supplierId = lineMeta?.supplier_id ?? '';
		const missing = getMissingMaropostProductFields({
			sku: line.sku,
			name: line.name,
			buy_price: line.buy_price,
			unit_price: line.unit_price,
			brand,
			supplier_id: supplierId
		});

		if (missing.length > 0) {
			toast.warning('Complete required fields first', {
				message: `Fill in ${missing.join(', ')} before creating ${line.sku.trim() || 'this product'} in Maropost.`
			});
			return;
		}

		setLineCreating(line.clientKey, true);

		try {
			const formData = new FormData();
			formData.set('sku', line.sku.trim());
			formData.set('name', line.name.trim());
			formData.set('brand', brand.trim());
			formData.set('supplier_id', supplierId.trim());
			formData.set('supplier_name', (lineMeta?.supplier_name ?? '').trim());
			formData.set('buy_price', String(line.buy_price).trim());
			formData.set('unit_price', String(line.unit_price).trim());
			formData.set('tax_free', line.tax_free ? 'true' : 'false');
			if (orderId !== null) {
				formData.set('order_id', String(orderId));
			}
			if (line.id !== null) {
				formData.set('order_line_id', String(line.id));
			}
			if (line.image_url) {
				formData.set('image_url', line.image_url);
			}
			const pendingImage = pendingLineImages[line.clientKey];
			if (pendingImage) {
				formData.set('image', pendingImage.file);
			}

			const res = await fetch('/admin/orders/api/products/create', {
				method: 'POST',
				body: formData
			});
			const payload = (await res.json().catch(() => ({}))) as {
				ok?: boolean;
				alreadyExists?: boolean;
				product?: ProductSearchOption;
				inventoryId?: string | null;
				imageUrl?: string | null;
				logId?: number | null;
				catalogWarning?: string;
				logWarning?: string;
				orderSyncWarning?: string;
				error?: string;
			};

			if (!res.ok || !payload.ok || !payload.product) {
				if (res.status === 409 || payload.alreadyExists) {
					const trimmedSku = line.sku.trim();
					if (trimmedSku) {
						const lowerSku = trimmedSku.toLowerCase();
						checkedMaropostSkus.add(lowerSku);
						maropostSkuConflicts = {
							...maropostSkuConflicts,
							[lowerSku]: maropostSkuConflicts[lowerSku] ?? {
								sku: trimmedSku,
								model: '',
								inventoryId: null,
								isActive: true
							}
						};
					}
				}
				toast.error('Failed to create product in Maropost', {
					message: payload.error || `Request failed (HTTP ${res.status}).`
				});
				return;
			}

			const created = payload.product;
			const resolvedImageUrl = payload.imageUrl ?? created.image_url ?? line.image_url ?? null;

			lines = lines.map((item) => {
				if (item.clientKey !== line.clientKey) return item;
				return {
					...item,
					sku: created.sku.slice(0, ORDER_FIELD_LIMITS.sku),
					name: (created.model || line.name).slice(0, ORDER_FIELD_LIMITS.line_name),
					buy_price: Number(created.default_purchase_price ?? 0).toFixed(2),
					unit_price: Number(created.default_price ?? 0).toFixed(2),
					discount_type: 'percent',
					discount_percent: '0.00',
					discount_amount: '0.00',
					tax_free: Boolean(created.tax_free),
					image_url: resolvedImageUrl,
					from_catalog: true,
					ignore_backorder: false
				};
			});

			if (created.id > 0) {
				updateCachedSearchOption({ ...created, is_active: true });
			}

			onRemoveLineImage?.(line.clientKey);
			deleteLineMeta(line);
			setMobileLineEdit(line.clientKey, false);

			const warnings = [
				payload.catalogWarning,
				payload.logWarning,
				payload.orderSyncWarning
			].filter((msg): msg is string => Boolean(msg));

			if (warnings.length > 0) {
				toast.warning('Created in Maropost with warnings', {
					message: warnings.join(' ')
				});
			} else {
				toast.success('Created in Maropost', {
					message: `${created.sku} was created in Maropost, switched to a catalog product, and logged.`
				});
			}
		} catch (err) {
			toast.error('Failed to create product in Maropost', {
				message: err instanceof Error ? err.message : 'Network error while creating product.'
			});
		} finally {
			if (!destroyed) {
				setLineCreating(line.clientKey, false);
			}
		}
	}

	function setMobileLineEdit(clientKey: string, editing: boolean) {
		if (editing) {
			mobileEditingKeys = { ...mobileEditingKeys, [clientKey]: true };
		} else if (clientKey in mobileEditingKeys) {
			const { [clientKey]: _removed, ...rest } = mobileEditingKeys;
			mobileEditingKeys = rest;
		}
	}

	function toggleMobileLineEdit(clientKey: string) {
		setMobileLineEdit(clientKey, !mobileEditingKeys[clientKey]);
	}

	function setLineRefreshing(clientKey: string, active: boolean) {
		if (active) {
			refreshingLineKeys = { ...refreshingLineKeys, [clientKey]: true };
		} else if (clientKey in refreshingLineKeys) {
			const { [clientKey]: _removed, ...rest } = refreshingLineKeys;
			refreshingLineKeys = rest;
		}
	}

	function formatChangedFieldsLabel(fields: ProductRefreshField[]): string {
		const labels = fields
			.map((field) => {
				switch (field) {
					case 'default_price':
						return 'price';
					case 'default_purchase_price':
						return 'buy price';
					case 'model':
						return 'name';
					case 'tax_free':
						return 'tax-free status';
					case 'image_url':
						return 'image';
					case 'is_active':
						return 'active status';
					default:
						return null;
				}
			})
			.filter((label): label is NonNullable<typeof label> => Boolean(label));

		return labels.length > 0 ? labels.join(', ') : 'catalog metadata';
	}

	function updateCachedSearchOption(fresh: ProductSearchOption & { is_active: boolean }) {
		const freshSkuLower = fresh.sku.trim().toLowerCase();
		const patchList = (list: ProductSearchOption[]): ProductSearchOption[] => {
			if (!fresh.is_active) {
				return list.filter((item) => item.sku.trim().toLowerCase() !== freshSkuLower);
			}
			return list.map((item) =>
				item.sku.trim().toLowerCase() === freshSkuLower
					? {
							...item,
							id: fresh.id,
							sku: fresh.sku,
							model: fresh.model,
							default_price: fresh.default_price,
							default_purchase_price: fresh.default_purchase_price,
							tax_free: fresh.tax_free,
							image_url: fresh.image_url
						}
					: item
			);
		};

		searchResults = patchList(searchResults);
		inlineResults = patchList(inlineResults);
	}

	function requestProductRefresh(sku: string): Promise<ProductRefreshResponse | null> {
		const key = sku.trim().toLowerCase();
		if (!key) return Promise.resolve(null);

		const existing = inFlightSkuRefreshes.get(key);
		if (existing) {
			return existing;
		}

		const promise = (async (): Promise<ProductRefreshResponse | null> => {
			try {
				const res = await fetch('/admin/orders/api/products/refresh', {
					method: 'POST',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({ sku })
				});
				if (!res.ok) return null;
				return (await res.json()) as ProductRefreshResponse;
			} catch {
				return null;
			} finally {
				inFlightSkuRefreshes.delete(key);
			}
		})();

		inFlightSkuRefreshes.set(key, promise);
		return promise;
	}

	async function triggerBackgroundProductRefresh(
		clientKey: string,
		baseline: LineSelectionBaseline
	) {
		if (!baseline.sku.trim()) return;

		const seq = (lineRefreshSeq.get(clientKey) ?? 0) + 1;
		lineRefreshSeq.set(clientKey, seq);
		setLineRefreshing(clientKey, true);

		try {
			const result = await requestProductRefresh(baseline.sku);
			if (destroyed || !result || lineRefreshSeq.get(clientKey) !== seq) {
				return;
			}

			if (result.product) {
				updateCachedSearchOption(result.product);
			}

			if (!result.updated || !result.product) {
				return;
			}

			const freshSku = result.product.sku.slice(0, ORDER_FIELD_LIMITS.sku);
			const freshName = (result.product.model || result.product.sku).slice(
				0,
				ORDER_FIELD_LIMITS.line_name
			);
			const freshBuyPrice = Number(result.product.default_purchase_price ?? 0).toFixed(2);
			const freshPrice = Number(result.product.default_price ?? 0).toFixed(2);
			const freshTaxFree = Boolean(result.product.tax_free);
			const freshImageUrl = result.product.image_url ?? null;

			const baselineSkuLower = baseline.sku.trim().toLowerCase();
			let lineMatched = false;

			lines = lines.map((item) => {
				if (item.clientKey !== clientKey) return item;
				if (item.sku.trim().toLowerCase() !== baselineSkuLower) return item;
				lineMatched = true;

				return {
					...item,
					sku: item.sku === baseline.sku ? freshSku : item.sku,
					name: item.name === baseline.name ? freshName : item.name,
					buy_price: freshBuyPrice,
					unit_price: item.unit_price === baseline.unit_price ? freshPrice : item.unit_price,
					tax_free: item.tax_free === baseline.tax_free ? freshTaxFree : item.tax_free,
					image_url: item.image_url === baseline.image_url ? freshImageUrl : item.image_url
				};
			});

			if (lineMatched) {
				if (!result.product.is_active) {
					refreshNotice = {
						tone: 'warning',
						message: `${freshSku} was marked inactive in Maropost and updated in the product catalog.`
					};
				} else {
					const changedLabel = formatChangedFieldsLabel(result.changedFields ?? []);
					refreshNotice = {
						tone: 'info',
						message: `Updated ${freshSku} from Maropost (${changedLabel}) and saved to product catalog.`
					};
				}
			}
		} finally {
			if (!destroyed && lineRefreshSeq.get(clientKey) === seq) {
				setLineRefreshing(clientKey, false);
			}
		}
	}

	function isLineBlank(line: OrderLineDraft): boolean {
		const unitPriceTrimmed = String(line.unit_price ?? '').trim();
		return (
			line.id === null &&
			!line.sku.trim() &&
			!line.name.trim() &&
			!line.line_note.trim() &&
			!line.image_url &&
			(String(line.bko ?? '').trim() === '' || Number(line.bko) === 0) &&
			!hasBuyPriceValue(line.buy_price) &&
			(unitPriceTrimmed === '' || Number(unitPriceTrimmed) === 0)
		);
	}

	async function fetchProducts(query: string) {
		const seq = ++requestSeq;
		searching = true;
		dropdownOpen = true;
		searchError = null;
		try {
			if (query === '') {
				const params = new URLSearchParams({
					mode: 'top',
					limit: '10',
					fallback: 'catalog'
				});
				if (typeof selectedCustomerId === 'number' && selectedCustomerId > 0) {
					params.set('customerId', String(selectedCustomerId));
				}
				if (typeof selectedCustomerUsername === 'string' && selectedCustomerUsername.trim().length > 0) {
					params.set('customerUsername', selectedCustomerUsername.trim());
				}
				const res = await fetch(`/admin/orders/api/products/suggestions?${params.toString()}`);
				if (!res.ok) {
					throw new Error('Failed to load suggested products.');
				}
				const payload = (await res.json()) as {
					scope?: ProductSuggestionScope;
					customerHasHistory?: boolean;
					products?: SuggestedProductOption[];
				};
				if (seq !== requestSeq) return;
				searchResults = payload.products ?? [];
				searchSuggestionScope = payload.scope ?? null;
				searchCustomerHasHistory = payload.customerHasHistory ?? true;
				dropdownOpen = true;
				activeIndex = searchResults.length > 0 ? 0 : -1;
				return;
			}

			const res = await fetch(`/admin/orders/api/products?q=${encodeURIComponent(query)}`);
			if (!res.ok) {
				throw new Error('Failed to search products.');
			}
			const payload = (await res.json()) as { products?: ProductSearchOption[] };
			if (seq !== requestSeq) return;
			searchResults = payload.products ?? [];
			searchSuggestionScope = null;
			searchCustomerHasHistory = true;
			dropdownOpen = true;
			activeIndex = searchResults.length > 0 ? 0 : -1;
		} catch (err) {
			if (seq !== requestSeq) return;
			searchError = err instanceof Error ? err.message : 'Unable to load products.';
			searchResults = [];
			searchSuggestionScope = null;
			dropdownOpen = true;
			activeIndex = -1;
		} finally {
			if (seq === requestSeq) {
				searching = false;
			}
		}
	}

	function addCatalogProductAsLine(product: ProductSearchOption) {
		const populated = createEmptyOrderLine();
		populated.sku = product.sku.slice(0, ORDER_FIELD_LIMITS.sku);
		populated.name = (product.model || product.sku).slice(0, ORDER_FIELD_LIMITS.line_name);
		populated.buy_price = Number(product.default_purchase_price ?? 0).toFixed(2);
		populated.unit_price = Number(product.default_price ?? 0).toFixed(2);
		populated.tax_free = Boolean(product.tax_free);
		populated.image_url = product.image_url ?? null;
		populated.qty = '1';
		populated.from_catalog = true;

		let targetClientKey = populated.clientKey;
		if (lines.length === 1 && isLineBlank(lines[0])) {
			targetClientKey = lines[0].clientKey;
			lines = [
				{
					...lines[0],
					sku: populated.sku,
					name: populated.name,
					buy_price: populated.buy_price,
					unit_price: populated.unit_price,
					tax_free: populated.tax_free,
					image_url: populated.image_url,
					qty: '1',
					from_catalog: true,
					ignore_backorder: false
				}
			];
		} else {
			lines = [...lines, populated];
		}

		setMobileLineEdit(targetClientKey, false);

		void triggerBackgroundProductRefresh(targetClientKey, {
			sku: populated.sku,
			name: populated.name,
			buy_price: populated.buy_price,
			unit_price: populated.unit_price,
			tax_free: populated.tax_free,
			image_url: populated.image_url
		});
	}

	function openSuggestionsModal(tab: 'recent' | 'top') {
		if (readOnly) return;
		suggestionsModalInitialTab = tab;
		suggestionsModalOpen = true;
	}

	function handleAddSuggestedProduct(product: SuggestedProductOption) {
		if (readOnly) return;
		const skuLower = product.sku.trim().toLowerCase();
		const existingLine = lines.find((line) => line.sku.trim().toLowerCase() === skuLower);

		if (existingLine) {
			const currentQty = Number(existingLine.qty);
			const nextQty = (Number.isFinite(currentQty) && currentQty > 0 ? currentQty : 0) + 1;
			const formattedQty = Number.isInteger(nextQty)
				? String(nextQty)
				: String(roundTo(nextQty, 3));
			lines = lines.map((item) =>
				item.clientKey === existingLine.clientKey ? { ...item, qty: formattedQty } : item
			);
			return;
		}

		addCatalogProductAsLine(product);
	}

	function selectProduct(product: ProductSearchOption) {
		addCatalogProductAsLine(product);
		quickAddQuery = '';
		dropdownOpen = false;
		activeIndex = -1;
	}

	function handleSearchInput(e: Event) {
		const value = (e.currentTarget as HTMLInputElement).value;
		quickAddQuery = value;
		searching = true;
		dropdownOpen = true;
		searchError = null;
		if (debounceTimer) clearTimeout(debounceTimer);
		debounceTimer = setTimeout(() => {
			void fetchProducts(value.trim());
		}, 220);
	}

	function handleSearchFocus() {
		if (!dropdownOpen && searchResults.length === 0) {
			void fetchProducts(quickAddQuery.trim());
		} else {
			dropdownOpen = true;
		}
	}

	function closeInlineDropdown() {
		inlineTarget = null;
		inlineAnchorEl = null;
		inlineActiveIndex = -1;
		inlineError = null;
		inlineSearching = false;
	}

	function handleRequestInlineProduct() {
		if (!inlineTarget) return;
		const targetKey = inlineTarget.clientKey;
		lines = lines.map((item) => {
			if (item.clientKey !== targetKey) return item;
			return {
				...item,
				...(item.from_catalog
					? {
							buy_price: '',
							unit_price: '',
							image_url: null
						}
					: {}),
				from_catalog: false,
				ignore_backorder: false,
				discount_type: 'percent',
				discount_percent: '0.00',
				discount_amount: '0.00'
			};
		});
		closeInlineDropdown();
	}

	function positionInlineDropdown() {
		if (!inlineAnchorEl || typeof window === 'undefined') return;
		const rect = inlineAnchorEl.getBoundingClientRect();
		const width = Math.min(Math.max(rect.width, 320), window.innerWidth - 16);
		const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
		const spaceBelow = window.innerHeight - rect.bottom - 12;
		const spaceAbove = rect.top - 12;

		if (spaceBelow >= 220 || spaceBelow >= spaceAbove) {
			const top = rect.bottom + 6;
			const maxHeight = Math.max(160, Math.min(320, spaceBelow));
			inlineDropdownStyle = `top: ${top}px; left: ${left}px; width: ${width}px; max-height: ${maxHeight}px;`;
		} else {
			const bottom = window.innerHeight - rect.top + 6;
			const maxHeight = Math.max(160, Math.min(320, spaceAbove));
			inlineDropdownStyle = `bottom: ${bottom}px; left: ${left}px; width: ${width}px; max-height: ${maxHeight}px;`;
		}
	}

	async function fetchInlineProducts(query: string) {
		const seq = ++inlineRequestSeq;
		inlineSearching = true;
		inlineError = null;
		try {
			const res = await fetch(`/admin/orders/api/products?q=${encodeURIComponent(query)}`);
			if (!res.ok) {
				throw new Error('Failed to search products.');
			}
			const payload = (await res.json()) as { products?: ProductSearchOption[] };
			if (seq !== inlineRequestSeq) return;
			inlineResults = payload.products ?? [];
			inlineActiveIndex = inlineResults.length > 0 ? 0 : -1;
		} catch (err) {
			if (seq !== inlineRequestSeq) return;
			inlineError = err instanceof Error ? err.message : 'Unable to load products.';
			inlineResults = [];
			inlineActiveIndex = -1;
		} finally {
			if (seq === inlineRequestSeq) {
				inlineSearching = false;
			}
		}
	}

	function openInlineSearch(
		clientKey: string,
		field: 'sku' | 'name',
		inputEl: HTMLInputElement,
		query: string
	) {
		inlineTarget = { clientKey, field };
		inlineAnchorEl = inputEl;
		inlineSearching = true;
		inlineError = null;
		positionInlineDropdown();
		if (inlineDebounceTimer) clearTimeout(inlineDebounceTimer);
		inlineDebounceTimer = setTimeout(() => {
			void fetchInlineProducts(query.trim());
		}, 220);
	}

	function applyProductToLine(clientKey: string, product: ProductSearchOption) {
		onRemoveLineImage?.(clientKey);
		const existingLine = lines.find((item) => item.clientKey === clientKey);
		if (existingLine) {
			deleteLineMeta(existingLine);
		}
		const baseline: LineSelectionBaseline = {
			sku: product.sku.slice(0, ORDER_FIELD_LIMITS.sku),
			name: (product.model || product.sku).slice(0, ORDER_FIELD_LIMITS.line_name),
			buy_price: Number(product.default_purchase_price ?? 0).toFixed(2),
			unit_price: Number(product.default_price ?? 0).toFixed(2),
			tax_free: Boolean(product.tax_free),
			image_url: product.image_url ?? null
		};

		lines = lines.map((item) => {
			if (item.clientKey !== clientKey) return item;
			return {
				...item,
				sku: baseline.sku,
				name: baseline.name,
				buy_price: baseline.buy_price,
				unit_price: baseline.unit_price,
				tax_free: baseline.tax_free,
				image_url: baseline.image_url,
				from_catalog: true,
				ignore_backorder: false
			};
		});
		setMobileLineEdit(clientKey, false);
		closeInlineDropdown();
		void triggerBackgroundProductRefresh(clientKey, baseline);
	}

	function handleInlineKeydown(
		e: KeyboardEvent,
		clientKey: string,
		field: 'sku' | 'name',
		currentQuery: string
	) {
		const isCurrentTarget =
			inlineTarget?.clientKey === clientKey && inlineTarget?.field === field;

		if (e.key === 'Escape') {
			if (isCurrentTarget) {
				closeInlineDropdown();
			}
			return;
		}

		if (e.key === 'ArrowDown') {
			e.preventDefault();
			if (!isCurrentTarget) {
				openInlineSearch(
					clientKey,
					field,
					e.currentTarget as HTMLInputElement,
					currentQuery
				);
			} else if (inlineResults.length > 0) {
				inlineActiveIndex = (inlineActiveIndex + 1) % inlineResults.length;
			}
			return;
		}

		if (e.key === 'ArrowUp') {
			if (isCurrentTarget && inlineResults.length > 0) {
				e.preventDefault();
				inlineActiveIndex = (inlineActiveIndex - 1 + inlineResults.length) % inlineResults.length;
			}
			return;
		}

		if (e.key === 'Enter') {
			e.preventDefault();
			if (isCurrentTarget && inlineActiveIndex >= 0 && inlineResults[inlineActiveIndex]) {
				applyProductToLine(clientKey, inlineResults[inlineActiveIndex]);
			} else {
				closeInlineDropdown();
			}
		}
	}

	function handleDocumentClick(e: MouseEvent) {
		const target = e.target as Node;
		if (searchContainerEl && !searchContainerEl.contains(target)) {
			dropdownOpen = false;
		}
		if (
			inlineTarget &&
			(!inlineAnchorEl || !inlineAnchorEl.contains(target)) &&
			(!inlineDropdownEl || !inlineDropdownEl.contains(target))
		) {
			closeInlineDropdown();
		}
		if (
			skuConflictTooltip &&
			!(target instanceof Element && target.closest('[data-sku-conflict-badge]'))
		) {
			hideSkuConflictTooltip();
		}
	}

	$effect(() => {
		if (!inlineTarget) return;

		const handleReposition = () => positionInlineDropdown();
		window.addEventListener('scroll', handleReposition, true);
		window.addEventListener('resize', handleReposition);

		return () => {
			window.removeEventListener('scroll', handleReposition, true);
			window.removeEventListener('resize', handleReposition);
		};
	});

	$effect(() => {
		const pending = lines.filter((line) => {
			const sku = line.sku.trim();
			if (!sku || !line.from_catalog || hasBuyPriceValue(line.buy_price)) return false;
			return !hydratedBuyPriceKeys.has(`${line.clientKey}::${sku.toLowerCase()}`);
		});

		if (pending.length === 0) return;

		for (const line of pending) {
			hydratedBuyPriceKeys.add(`${line.clientKey}::${line.sku.trim().toLowerCase()}`);
		}

		const skus = [...new Set(pending.map((line) => line.sku.trim()))];

		void (async () => {
			try {
				const res = await fetch('/admin/orders/api/products', {
					method: 'POST',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({ skus })
				});
				if (!res.ok || destroyed) return;

				const payload = (await res.json()) as { products?: ProductSearchOption[] };
				if (destroyed) return;

				const bySku = new Map<string, ProductSearchOption>();
				for (const product of payload.products ?? []) {
					bySku.set(product.sku.trim().toLowerCase(), product);
				}

				if (bySku.size === 0) return;

				lines = lines.map((item) => {
					if (!item.from_catalog || hasBuyPriceValue(item.buy_price)) return item;
					const match = bySku.get(item.sku.trim().toLowerCase());
					if (!match) return item;
					return {
						...item,
						buy_price: Number(match.default_purchase_price ?? 0).toFixed(2)
					};
				});
			} catch {
				// Ignore transient lookup failures during draft hydration
			}
		})();
	});

	$effect(() => {
		return () => {
			destroyed = true;
			if (debounceTimer) clearTimeout(debounceTimer);
			if (inlineDebounceTimer) clearTimeout(inlineDebounceTimer);
			if (maropostSkuCheckTimer) clearTimeout(maropostSkuCheckTimer);
		};
	});

	function handleQuickAdd() {
		const trimmed = quickAddQuery.trim();
		const newLine = createEmptyOrderLine();
		newLine.from_catalog = false;
		newLine.buy_price = '';
		newLine.discount_type = 'percent';
		newLine.discount_percent = '0.00';
		newLine.discount_amount = '0.00';

		if (trimmed) {
			newLine.unit_price = '';
			if (/\s/.test(trimmed)) {
				newLine.name = trimmed.slice(0, ORDER_FIELD_LIMITS.line_name);
			} else {
				newLine.sku = trimmed.slice(0, ORDER_FIELD_LIMITS.sku);
			}
		}

		if (trimmed && lines.length === 1 && isLineBlank(lines[0])) {
			lines = [
				{
					...lines[0],
					sku: newLine.sku,
					name: newLine.name,
					unit_price: '',
					buy_price: '',
					discount_type: 'percent',
					discount_percent: '0.00',
					discount_amount: '0.00',
					from_catalog: false
				}
			];
		} else {
			lines = [...lines, newLine];
		}

		quickAddQuery = '';
		dropdownOpen = false;
		activeIndex = -1;
	}

	function handleSearchKeydown(e: KeyboardEvent) {
		if (e.key === 'Escape') {
			dropdownOpen = false;
			activeIndex = -1;
			return;
		}

		if (e.key === 'ArrowDown') {
			e.preventDefault();
			if (!dropdownOpen) {
				void fetchProducts(quickAddQuery.trim());
			} else if (searchResults.length > 0) {
				activeIndex = (activeIndex + 1) % searchResults.length;
			}
			return;
		}

		if (e.key === 'ArrowUp') {
			if (dropdownOpen && searchResults.length > 0) {
				e.preventDefault();
				activeIndex = (activeIndex - 1 + searchResults.length) % searchResults.length;
			}
			return;
		}

		if (e.key === 'Enter') {
			e.preventDefault();
			if (dropdownOpen && activeIndex >= 0 && searchResults[activeIndex]) {
				selectProduct(searchResults[activeIndex]);
			} else {
				handleQuickAdd();
			}
		}
	}

	function focusSearchInput() {
		searchInputEl?.focus();
	}

	function stepQty(clientKey: string, delta: number) {
		lines = lines.map((item) => {
			if (item.clientKey !== clientKey) return item;
			const current = Number.parseInt(item.qty || '0', 10);
			const safeCurrent = Number.isFinite(current) && current >= 0 ? current : 0;
			const next = Math.max(0, safeCurrent + delta);
			return { ...item, qty: String(next) };
		});
	}

	function clearLineDiscount(clientKey: string) {
		lines = lines.map((item) =>
			item.clientKey === clientKey
				? {
						...item,
						discount_type: 'percent',
						discount_percent: '0.00',
						discount_amount: '0.00'
					}
				: item
		);
	}

	function setLineDiscountType(clientKey: string, nextType: OrderLineDiscountType) {
		lines = lines.map((item) => {
			if (item.clientKey !== clientKey || item.discount_type === nextType) return item;
			if (isRequestedProductLine(item)) return item;

			const qtyNum = Math.floor(Math.max(0, Number(item.qty) || 0));
			const priceNum = Math.max(0, Number(item.unit_price) || 0);
			const gross = qtyNum * priceNum;

			if (nextType === 'amount') {
				const rawPct = Number(item.discount_percent);
				const pct = Number.isFinite(rawPct) ? Math.min(100, Math.max(0, rawPct)) : 0;
				const nextAmt = pct > 0 && gross > 0 ? ((gross * pct) / 100).toFixed(2) : '0.00';
				return {
					...item,
					discount_type: 'amount',
					discount_amount: nextAmt,
					discount_percent: '0.00'
				};
			}

			const rawAmt = Number(item.discount_amount);
			const amt = Number.isFinite(rawAmt) && rawAmt > 0 ? rawAmt : 0;
			const nextPct =
				amt > 0 && gross > 0 ? Math.min(100, (amt / gross) * 100).toFixed(2) : '0.00';
			return {
				...item,
				discount_type: 'percent',
				discount_percent: nextPct,
				discount_amount: '0.00'
			};
		});
	}

	function removeLine(clientKey: string) {
		const targetLine = lines.find((item) => item.clientKey === clientKey);
		if (targetLine) {
			deleteLineMeta(targetLine);
		}
		lineRefreshSeq.set(clientKey, (lineRefreshSeq.get(clientKey) ?? 0) + 1);
		setLineRefreshing(clientKey, false);
		setMobileLineEdit(clientKey, false);
		onRemoveLineImage?.(clientKey);
		if (lines.length <= 1) {
			lines = [createEmptyOrderLine()];
			return;
		}
		lines = lines.filter((item) => item.clientKey !== clientKey);
	}

	function clearAllLines() {
		lineRefreshSeq.clear();
		refreshingLineKeys = {};
		mobileEditingKeys = {};
		requestedMetaStore = createEmptyRequestedProductMetaStore();
		if (orderId !== null) {
			saveRequestedProductMetaMap(orderId, requestedMetaStore);
		}
		onClearAllLineImages?.();
		lines = [createEmptyOrderLine()];
	}

	function handleImageInputChange(e: Event, clientKey: string) {
		const input = e.currentTarget as HTMLInputElement;
		const file = input.files?.[0];

		if (!file) {
			input.value = '';
			return;
		}

		const validated = validateLineImageFile({
			type: file.type,
			size: file.size,
			name: file.name
		});
		if (!validated.ok) {
			imageUploadError = validated.error;
			toast.error('Image upload error', { message: validated.error });
			input.value = '';
			return;
		}

		imageUploadError = null;
		onSelectLineImage?.(clientKey, file);
		input.value = '';
	}

	function handleRemoveUploadedImage(clientKey: string) {
		imageUploadError = null;
		onRemoveLineImage?.(clientKey);
		lines = lines.map((item) =>
			item.clientKey === clientKey ? { ...item, image_url: null } : item
		);
	}

	function handleImportFile(e: Event) {
		const input = e.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		if (!file) return;
		const reader = new FileReader();
		reader.onload = () => {
			if (typeof reader.result === 'string') {
				importText = reader.result;
				importError = null;
			}
		};
		reader.readAsText(file);
		input.value = '';
	}

	async function handleApplyImport() {
		if (importing) return;

		const parsedRows = parseImportLinesText(importText);
		if (parsedRows.length === 0) {
			importError =
				'Paste at least one valid row or upload a CSV file (e.g. SKU, Qty or SKU, Name, Qty, Price, Disc%/Disc$, Note).';
			return;
		}

		importing = true;
		importError = null;
		let catalogProducts: ProductSearchOption[] = [];
		let lookupWarning: string | null = null;

		const skusToLookup = [...new Set(parsedRows.map((row) => row.sku).filter(Boolean))];
		if (skusToLookup.length > 0) {
			try {
				const res = await fetch('/admin/orders/api/products', {
					method: 'POST',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({ skus: skusToLookup })
				});
				if (!res.ok) {
					throw new Error(`Catalog lookup failed (HTTP ${res.status}).`);
				}
				const payload = (await res.json()) as { products?: ProductSearchOption[] };
				catalogProducts = payload.products ?? [];
			} catch (err) {
				lookupWarning =
					err instanceof Error
						? `${err.message} Lines were imported without catalog hydration.`
						: 'Could not reach product catalog. Lines were imported as entered.';
			}
		}

		const hydrated = hydrateImportedLines(parsedRows, catalogProducts);
		const existingNonBlank = lines.filter((l) => !isLineBlank(l));
		lines = [...existingNonBlank, ...hydrated.lines];
		importSummary = {
			importedCount: hydrated.lines.length,
			matchedCount: hydrated.matchedCount,
			unmatchedSkus: hydrated.unmatchedSkus,
			lookupWarning
		};

		if (lookupWarning) {
			toast.warning('Lines imported with warnings', {
				message: `Imported ${hydrated.lines.length} line${hydrated.lines.length === 1 ? '' : 's'}. ${lookupWarning}`
			});
		} else {
			toast.success('Lines imported', {
				message: `Imported ${hydrated.lines.length} line${hydrated.lines.length === 1 ? '' : 's'} (${hydrated.matchedCount} matched from catalog).`
			});
		}

		importing = false;
		importText = '';
		importError = null;
		importModalOpen = false;
	}

	const linesTotals = $derived(
		calculateOrderTotals(lines, {
			taxInclusive,
			taxRate,
			shippingCost: 0,
			shippingDiscountAmount: 0,
			taxFreeShipping: false,
			surchargePercent: 0,
			amountPaid: 0
		})
	);

	const linesExGst = $derived(roundTo(linesTotals.grandTotal - linesTotals.taxAmount, 2));
	const linesIncGst = $derived(linesTotals.grandTotal);
	const requestedLineCount = $derived(
		lines.filter((line) => isRequestedProductLine(line)).length
	);
	const hasCatalogLines = $derived(
		lines.some((line) => !isLineBlank(line) && !isRequestedProductLine(line))
	);
	const showReviewBrandSupplierColumn = $derived(
		isSuperadminReviewMode && requestedLineCount > 0
	);

	const catalogSkusForStockCheck = $derived.by(() => {
		const seen = new Set<string>();
		const result: string[] = [];
		for (const line of lines) {
			const markedRemoved =
				line.id !== null &&
				line.qty.trim() === '0' &&
				(line.bko.trim() === '' || line.bko.trim() === '0');
			if (markedRemoved || !line.from_catalog) continue;
			const trimmed = line.sku.trim();
			if (!trimmed) continue;
			const lower = trimmed.toLowerCase();
			if (!seen.has(lower)) {
				seen.add(lower);
				result.push(trimmed);
			}
		}
		return result;
	});

	$effect(() => {
		const skus = catalogSkusForStockCheck;
		const unchecked = skus.filter((sku) => {
			const lower = sku.toLowerCase();
			return !checkedStockSkus.has(lower) && !inFlightStockSkus.has(lower);
		});

		if (unchecked.length > 0) {
			untrack(() => {
				void fetchProductStockForSkus(unchecked);
			});
		}
	});

	const requestedSkusForMaropostCheck = $derived.by(() => {
		const seen = new Set<string>();
		const result: string[] = [];
		for (const line of lines) {
			const markedRemoved =
				line.id !== null &&
				line.qty.trim() === '0' &&
				(line.bko.trim() === '' || line.bko.trim() === '0');
			if (markedRemoved || !isRequestedProductLine(line)) continue;
			const trimmed = line.sku.trim();
			if (!trimmed) continue;
			const lower = trimmed.toLowerCase();
			if (!seen.has(lower)) {
				seen.add(lower);
				result.push(trimmed);
			}
		}
		return result;
	});

	$effect(() => {
		const skus = requestedSkusForMaropostCheck;
		const unchecked = skus.filter((sku) => {
			const lower = sku.toLowerCase();
			return !checkedMaropostSkus.has(lower) && !inFlightMaropostSkus.has(lower);
		});

		if (unchecked.length === 0) return;

		if (!hasRunInitialMaropostSkuCheck) {
			hasRunInitialMaropostSkuCheck = true;
			void checkMaropostSkus(unchecked);
			return;
		}

		if (maropostSkuCheckTimer) clearTimeout(maropostSkuCheckTimer);
		maropostSkuCheckTimer = setTimeout(() => {
			if (!destroyed) {
				void checkMaropostSkus(unchecked);
			}
		}, 450);

		return () => {
			if (maropostSkuCheckTimer) {
				clearTimeout(maropostSkuCheckTimer);
				maropostSkuCheckTimer = undefined;
			}
		};
	});

	$effect(() => {
		if (!isSuperadminReviewMode || orderId === null) {
			hydratedMetaOrderId = null;
			return;
		}
		if (hydratedMetaOrderId !== orderId) {
			hydratedMetaOrderId = orderId;
			requestedMetaStore = loadRequestedProductMetaMap(orderId);
		}
	});

	$effect(() => {
		if (isSuperadminReviewMode && requestedLineCount > 0) {
			void ensureBrandsLoaded();
			void ensureSuppliersLoaded();
		}
	});
</script>

<svelte:document onclick={handleDocumentClick} />
<svelte:window
	onscroll={() => hideSkuConflictTooltip()}
	onkeydown={(e) => {
		if (e.key === 'Escape') {
			hideSkuConflictTooltip();
			if (importModalOpen && !importing) {
				importModalOpen = false;
			}
		}
	}}
/>

<section
	class="rounded-2xl border border-slate-200 bg-white shadow-xs"
	data-mode={mode}
>
	<!-- Green Banner Header -->
	<div class="relative overflow-hidden rounded-t-2xl bg-gradient-to-r from-green-900 via-green-700 to-green-600 px-5 py-4 text-white sm:px-6">
		<svg
			class="pointer-events-none absolute top-0 right-0 h-full w-64 text-lime-400/25"
			viewBox="0 0 260 80"
			preserveAspectRatio="none"
			fill="currentColor"
			aria-hidden="true"
		>
			<path d="M90 80C140 52 175 18 260 0v80H90z" />
			<path d="M145 80C188 55 215 34 260 22v58H145z" class="text-green-400/25" />
		</svg>

		<div class="relative flex flex-wrap items-start justify-between gap-3">
			<div class="flex items-start gap-3.5">
				<div
					class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/15 text-white ring-1 ring-white/20"
					aria-hidden="true"
				>
					<svg class="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
						<path
							stroke-linecap="round"
							stroke-linejoin="round"
							d="M2.25 3h1.386c.51 0 .955.343 1.087.835l.383 1.437M7.5 14.25a3 3 0 00-3 3h15.75m-12.75-3h11.218c1.121-2.3 2.1-4.684 2.924-7.138a60.114 60.114 0 00-16.536-1.84M7.5 14.25L5.106 5.272M6 20.25a.75.75 0 11-1.5 0 .75.75 0 011.5 0zm12.75 0a.75.75 0 11-1.5 0 .75.75 0 011.5 0z"
						/>
					</svg>
				</div>

				<div>
					<h2 class="text-lg font-bold tracking-tight text-white">Order Lines</h2>
					<p class="mt-0.5 text-xs text-green-100">
						Search for products to add to an order by SKU or Name.
					</p>
				</div>
			</div>

			<label class="inline-flex cursor-pointer items-center gap-2 rounded-lg bg-white/15 px-3 py-1.5 text-sm font-medium text-white ring-1 ring-white/20 select-none hover:bg-white/20">
				<input
					name="tax_inclusive"
					type="checkbox"
					bind:checked={taxInclusive}
					class="h-4 w-4 rounded border-white/50 text-green-600 accent-green-500 focus:ring-white"
				/>
				<span>Tax Inclusive</span>
			</label>
		</div>
	</div>

	<div class="p-5 sm:p-6">
		{#if lineError}
			<div class="mb-4 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700" role="alert">
				{lineError}
			</div>
		{/if}

		{#if imageUploadError}
			<div
				role="alert"
				class="mb-4 flex items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700"
			>
				<span>{imageUploadError}</span>
				<button
					type="button"
					onclick={() => (imageUploadError = null)}
					aria-label="Dismiss image upload error"
					class="rounded p-0.5 opacity-70 hover:opacity-100"
				>
					&times;
				</button>
			</div>
		{/if}

		{#if importSummary}
			<div
				role="status"
				class="mb-4 flex items-start justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-xs {importSummary.unmatchedSkus.length > 0 || importSummary.lookupWarning
					? 'border-amber-200 bg-amber-50 text-amber-900'
					: 'border-emerald-200 bg-emerald-50 text-emerald-900'}"
			>
				<div class="space-y-0.5">
					<p class="font-semibold">
						Imported {importSummary.importedCount} line{importSummary.importedCount === 1 ? '' : 's'}
						{#if importSummary.matchedCount > 0}
							({importSummary.matchedCount} matched from catalog)
						{/if}
					</p>
					{#if importSummary.lookupWarning}
						<p>{importSummary.lookupWarning}</p>
					{:else if importSummary.unmatchedSkus.length > 0}
						<p>
							Unmatched SKU{importSummary.unmatchedSkus.length === 1 ? '' : 's'} (imported as entered):
							<span class="font-mono font-medium">
								{importSummary.unmatchedSkus.slice(0, 8).join(', ')}
								{#if importSummary.unmatchedSkus.length > 8}
									+{importSummary.unmatchedSkus.length - 8} more
								{/if}
							</span>
						</p>
					{/if}
				</div>
				<button
					type="button"
					onclick={() => (importSummary = null)}
					aria-label="Dismiss import summary"
					class="rounded p-0.5 opacity-70 hover:opacity-100"
				>
					&times;
				</button>
			</div>
		{/if}

		{#if refreshNotice}
			<div
				role="status"
				class="mb-4 flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-xs {refreshNotice.tone ===
				'warning'
					? 'border-amber-200 bg-amber-50 text-amber-900'
					: 'border-emerald-200 bg-emerald-50 text-emerald-900'}"
			>
				<p class="font-medium">{refreshNotice.message}</p>
				<button
					type="button"
					onclick={() => (refreshNotice = null)}
					aria-label="Dismiss Maropost refresh notice"
					class="rounded p-0.5 opacity-70 hover:opacity-100"
				>
					&times;
				</button>
			</div>
		{/if}

		{#if requestedLineCount > 0}
			<div
				role="status"
				class="mb-4 flex items-center gap-2.5 rounded-xl border border-blue-200 bg-blue-50 px-3.5 py-2.5 text-xs text-blue-900"
			>
				<span class="h-2.5 w-2.5 shrink-0 rounded-full bg-blue-500" aria-hidden="true"></span>
				<p class="font-medium">
					{#if isSuperadminReviewMode}
						{requestedLineCount} product{requestedLineCount === 1 ? '' : 's'} will be requested —
						enter required List Price and Buy Price, and select Brand &amp; Supplier (saved locally
						in this browser for Maropost product creation).
					{:else if requiresRequestedPricing}
						{requestedLineCount} product{requestedLineCount === 1 ? '' : 's'} will be requested —
						rows highlighted in blue were not matched from catalog suggestions. Enter a List Price
						and Buy Price to calculate gross profit.
					{:else}
						{requestedLineCount} product{requestedLineCount === 1 ? '' : 's'} will be requested —
						rows highlighted in blue were not matched from catalog suggestions. List Price and Buy
						Price can be entered now or completed during review.
					{/if}
				</p>
			</div>
		{/if}

		<!-- Desktop Table -->
		<div class="hidden overflow-x-auto md:block">
			<table class="min-w-full border-collapse text-left text-sm">
				<thead>
					<tr class="bg-green-50/80 text-xs font-semibold text-green-950">
						<th class="w-14 rounded-l-lg px-2 py-2.5 text-center">#</th>
						<th class="w-20 px-2 py-2.5 text-center">Image</th>
						<th class="min-w-[260px] px-3 py-2.5">SKU / Product</th>
						<th class="w-32 px-2 py-2.5 text-center">Qty</th>
						<th class="w-40 px-2 py-2.5 text-center">List Price</th>
						<th
							class="{showReviewBrandSupplierColumn
								? 'w-56 min-w-[220px]'
								: 'w-40'} px-2 py-2.5 text-center"
						>
							{#if showReviewBrandSupplierColumn}
								{hasCatalogLines ? 'Discount / Brand & Supplier' : 'Brand & Supplier'}
							{:else}
								Discount
							{/if}
						</th>
						<th class="w-28 px-3 py-2.5 text-right">Gross Profit</th>
						<th class="w-28 px-3 py-2.5 text-right">Total</th>
						<th class="w-12 px-2 py-2.5 text-center" title="Tax Free">TF</th>
						<th class="w-11 rounded-r-lg px-2 py-2.5"></th>
					</tr>
				</thead>
				<tbody class="divide-y divide-slate-100">
					{#each lines as line, idx (line.clientKey)}
						{@const metrics = calculateLineMetrics(line)}
						{@const grossProfit = calculateLineGrossProfit(line)}
						{@const markedForRemoval =
							line.id !== null &&
							line.qty.trim() === '0' &&
							(line.bko.trim() === '' || line.bko.trim() === '0')}
						{@const isRequested = isRequestedProductLine(line)}
						{@const lineStock = !markedForRemoval ? getLineProductStock(line) : null}
						{@const lineStockLoading = !markedForRemoval && isLineStockLoading(line)}
						{@const isBackorderDetected = !markedForRemoval && isLineBackordered(line.qty, lineStock)}
						{@const isBackorder = isBackorderDetected && !line.ignore_backorder}
						{@const maropostConflict = !markedForRemoval ? getMaropostSkuConflict(line) : null}
						{@const maropostConflictMessage = maropostConflict
							? formatMaropostSkuConflictMessage(maropostConflict)
							: null}
						{@const lineMeta = isSuperadminReviewMode && isRequested ? getLineMeta(line) : null}
						{@const priceRequired = isRequested && !markedForRemoval && requiresRequestedPricing}
						{@const missingUnitPrice = priceRequired && isMissingRequiredPrice(line.unit_price)}
						{@const missingBuyPrice = priceRequired && isMissingRequiredPrice(line.buy_price)}
						{@const parsedBuyPrice = parseOptionalNonNegativeNumber(line.buy_price)}
						{@const pendingImage = pendingLineImages[line.clientKey]}
						{@const displayImageUrl =
							pendingImage?.previewUrl ??
							(line.image_url && !failedImageUrls[line.image_url]
								? resolveDisplayProductImageUrl(line.image_url)
								: null)}
						<tr
							data-requested={isRequested ? 'true' : undefined}
							title={isRequested ? 'Product not from catalog suggestions — will be requested' : undefined}
							class="align-middle transition-colors {markedForRemoval
								? 'bg-red-50/40'
								: isRequested
									? 'bg-blue-50 hover:bg-blue-100/70'
									: 'hover:bg-slate-50/60'}"
						>
							<td
								class="px-2 py-3 text-center font-semibold tabular-nums {maropostConflict
									? 'border-l-4 border-l-red-500 text-red-700'
									: isRequested && !markedForRemoval
										? 'border-l-4 border-l-blue-500 text-blue-700'
										: 'text-slate-700'}"
							>
								<div class="inline-flex items-center justify-center gap-1.5">
									{#if maropostConflict && maropostConflictMessage}
										<button
											type="button"
											data-sku-conflict-badge
											aria-label={maropostConflictMessage}
											onmouseenter={(e) =>
												showSkuConflictTooltip(
													line.clientKey,
													maropostConflictMessage,
													e.currentTarget
												)}
											onmouseleave={() => hideSkuConflictTooltip(line.clientKey)}
											onfocus={(e) =>
												showSkuConflictTooltip(
													line.clientKey,
													maropostConflictMessage,
													e.currentTarget
												)}
											onblur={() => hideSkuConflictTooltip(line.clientKey)}
											onclick={(e) => {
												e.stopPropagation();
												showSkuConflictTooltip(
													line.clientKey,
													maropostConflictMessage,
													e.currentTarget
												);
											}}
											class="inline-flex h-5 w-5 shrink-0 cursor-help items-center justify-center rounded-full bg-red-600 text-[11px] font-bold text-white shadow-xs ring-2 ring-red-200 transition-colors hover:bg-red-700 focus:ring-red-400 focus:outline-none"
										>
											<span aria-hidden="true">!</span>
										</button>
									{/if}
									<span>{idx + 1}</span>
								</div>
							</td>

							<td class="px-2 py-3 text-center">
								{#if isRequested && !markedForRemoval}
									{#if displayImageUrl}
										<div class="group relative mx-auto h-16 w-16">
											<label
												title={pendingImage
													? `${pendingImage.file.name} — Click to change image`
													: 'Click to change product image'}
												aria-label="Change product image"
												class="relative block h-16 w-16 cursor-pointer overflow-hidden rounded-lg border border-blue-300 bg-white shadow-2xs transition-colors hover:border-blue-500 focus-within:ring-2 focus-within:ring-blue-500/30"
											>
												<img
													src={displayImageUrl}
													alt={line.name || line.sku || 'Product image'}
													loading={pendingImage ? undefined : 'lazy'}
													onerror={() => {
														if (pendingImage) {
															onImagePreviewError?.(line.clientKey);
														} else if (line.image_url) {
															failedImageUrls[line.image_url] = true;
														}
													}}
													class="h-full w-full object-cover"
												/>
												<span class="pointer-events-none absolute inset-0 flex items-center justify-center bg-slate-900/45 text-white opacity-0 transition-opacity group-hover:opacity-100">
													<svg class="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
														<path stroke-linecap="round" stroke-linejoin="round" d="M14 5.5H8.5L7 7.5H5a2 2 0 00-2 2v8.5a2 2 0 002 2h12a2 2 0 002-2v-5.5" />
														<circle cx="11" cy="13.5" r="3" />
														<path stroke-linecap="round" stroke-linejoin="round" d="M18.5 3.5v5M16 6h5" />
													</svg>
												</span>
												<input
													type="file"
													accept={ORDER_LINE_IMAGE_ACCEPT}
													onchange={(e) => handleImageInputChange(e, line.clientKey)}
													class="sr-only"
												/>
											</label>
											<button
												type="button"
												onclick={() => handleRemoveUploadedImage(line.clientKey)}
												title="Remove uploaded image"
												aria-label="Remove uploaded image"
												class="absolute -top-1.5 -right-1.5 inline-flex h-5 w-5 items-center justify-center rounded-full border border-slate-200 bg-white text-xs font-bold text-slate-600 shadow-xs transition-colors hover:bg-red-50 hover:text-red-600"
											>
												&times;
											</button>
										</div>
									{:else}
										<label
											title="Upload product image"
											aria-label="Upload product image"
											class="mx-auto flex h-16 w-16 cursor-pointer items-center justify-center rounded-lg border border-dashed border-blue-300 bg-blue-100/70 text-blue-600 transition-colors hover:border-blue-500 hover:bg-blue-100 hover:text-blue-700 focus-within:ring-2 focus-within:ring-blue-500/30"
										>
											<svg class="h-7 w-7" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">
												<path stroke-linecap="round" stroke-linejoin="round" d="M14 5.5H8.5L7 7.5H5a2 2 0 00-2 2v8.5a2 2 0 002 2h12a2 2 0 002-2v-5.5" />
												<circle cx="11" cy="13.5" r="3" />
												<path stroke-linecap="round" stroke-linejoin="round" d="M18.5 3.5v5M16 6h5" />
											</svg>
											<input
												type="file"
												accept={ORDER_LINE_IMAGE_ACCEPT}
												onchange={(e) => handleImageInputChange(e, line.clientKey)}
												class="sr-only"
											/>
										</label>
									{/if}
								{:else if displayImageUrl}
									<img
										src={displayImageUrl}
										alt={line.name || line.sku || 'Product image'}
										loading="lazy"
										onerror={() => {
											if (!pendingImage && line.image_url) {
												failedImageUrls[line.image_url] = true;
											}
										}}
										class="mx-auto h-16 w-16 rounded-lg border border-slate-200 bg-white object-contain p-1"
									/>
								{:else}
									<div
										class="mx-auto flex h-16 w-16 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-400"
										aria-hidden="true"
									>
										<svg class="h-7 w-7" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6">
											<path
												stroke-linecap="round"
												stroke-linejoin="round"
												d="M21 7.5l-9-5.25L3 7.5m18 0l-9 5.25m9-5.25v9l-9 5.25M3 7.5l9 5.25M3 7.5v9l9 5.25m0-9v9"
											/>
										</svg>
									</div>
								{/if}
							</td>

							<td class="px-3 py-3">
								<div class="space-y-0.5">
									<div class="flex items-center gap-1.5">
										<input
											type="text"
											maxlength={ORDER_FIELD_LIMITS.sku}
											bind:value={line.sku}
											oninput={(e) => {
												if (line.from_catalog) {
													line.image_url = null;
												}
												line.from_catalog = false;
												line.buy_price = '';
												line.discount_type = 'percent';
												line.discount_percent = '0.00';
												line.discount_amount = '0.00';
												openInlineSearch(
													line.clientKey,
													'sku',
													e.currentTarget,
													e.currentTarget.value
												);
											}}
											onkeydown={(e) => handleInlineKeydown(e, line.clientKey, 'sku', line.sku)}
											aria-label="SKU"
											aria-invalid={Boolean(maropostConflict)}
											placeholder="SKU"
											class="block min-w-0 flex-1 rounded-md border px-2 py-0.5 font-mono text-xs font-semibold placeholder:font-sans placeholder:font-normal placeholder:text-slate-400 focus:bg-white focus:outline-none {maropostConflict
												? 'border-red-300 bg-red-50/50 text-red-600 hover:border-red-400 focus:border-red-600'
												: isRequested && !markedForRemoval
													? 'border-transparent bg-transparent text-slate-600 hover:border-blue-300 focus:border-green-700'
													: 'border-transparent bg-transparent text-slate-600 hover:border-slate-200 focus:border-green-700'}"
										/>
										{#if refreshingLineKeys[line.clientKey]}
											<span
												title="Checking Maropost for updates..."
												aria-label="Checking Maropost for updates"
												class="inline-flex shrink-0 items-center text-green-700"
											>
												<svg class="h-3.5 w-3.5 animate-spin" viewBox="0 0 24 24" fill="none" aria-hidden="true">
													<circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="3"></circle>
													<path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v3a5 5 0 00-5 5H4z"></path>
												</svg>
											</span>
										{/if}
										{#if isRequested && !markedForRemoval}
											<span class="inline-flex shrink-0 items-center rounded-md bg-blue-100 px-1.5 py-0.5 text-[10px] font-semibold text-blue-800 ring-1 ring-blue-600/20 ring-inset">
												Will be requested
											</span>
										{/if}
									</div>

									<input
										type="text"
										maxlength={ORDER_FIELD_LIMITS.line_name}
										bind:value={line.name}
										oninput={(e) =>
											openInlineSearch(
												line.clientKey,
												'name',
												e.currentTarget,
												e.currentTarget.value
											)}
										onkeydown={(e) => handleInlineKeydown(e, line.clientKey, 'name', line.name)}
										aria-label="Product name"
										placeholder="Product name"
										class="block w-full rounded-md border border-transparent bg-transparent px-2 py-0.5 text-sm font-semibold text-slate-900 placeholder:font-normal placeholder:text-slate-400 {isRequested &&
										!markedForRemoval
											? 'hover:border-blue-300'
											: 'hover:border-slate-200'} focus:border-green-700 focus:bg-white focus:outline-none"
									/>
									<input
										type="text"
										maxlength={ORDER_FIELD_LIMITS.line_note}
										bind:value={line.line_note}
										aria-label="Product subtitle or size"
										placeholder="Size / pack description (optional)"
										class="block w-full rounded-md border border-transparent bg-transparent px-2 py-0.5 text-xs text-slate-500 placeholder:text-slate-300 {isRequested &&
										!markedForRemoval
											? 'hover:border-blue-300'
											: 'hover:border-slate-200'} focus:border-green-700 focus:bg-white focus:outline-none"
									/>
								</div>
							</td>

							<td class="px-2 py-3 text-center">
								{#if isBackorderDetected}
									<div class="mb-1 flex justify-center">
										<label
											title={isBackorder
												? `${lineStock ? formatProductStockTooltip(lineStock) : 'Ordered quantity exceeds available stock'} — Untick if stock is actually available`
												: 'Maropost stock shortage ignored — full quantity will be sent to Maropost'}
											class="inline-flex cursor-pointer items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold tracking-wide ring-1 ring-inset select-none transition-colors {isBackorder
												? 'bg-amber-100 text-amber-800 ring-amber-600/25 hover:bg-amber-200/70'
												: 'bg-slate-100 text-slate-500 ring-slate-300/80 hover:bg-slate-200/70'}"
										>
											<input
												type="checkbox"
												checked={isBackorder}
												onchange={(e) => {
													line.ignore_backorder = !e.currentTarget.checked;
												}}
												aria-label={`Treat ${line.sku || 'item'} as backorder`}
												class="h-3 w-3 rounded border-amber-400 accent-amber-600"
											/>
											<span>Backorder</span>
										</label>
									</div>
								{/if}
								<div
									class="inline-flex items-center rounded-lg border bg-white shadow-2xs {isBackorder
										? 'border-amber-300'
										: 'border-slate-200'}"
								>
									<button
										type="button"
										onclick={() => stepQty(line.clientKey, -1)}
										aria-label="Decrease quantity"
										class="inline-flex h-8 w-8 items-center justify-center rounded-l-lg text-base font-medium text-green-700 transition-colors hover:bg-green-50"
									>
										&minus;
									</button>
									<input
										type="number"
										min="0"
										step="1"
										bind:value={line.qty}
										aria-label="Quantity"
										class="h-8 w-10 border-x border-slate-200 bg-white text-center text-sm font-semibold tabular-nums text-slate-900 focus:outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
									/>
									<button
										type="button"
										onclick={() => stepQty(line.clientKey, 1)}
										aria-label="Increase quantity"
										class="inline-flex h-8 w-8 items-center justify-center rounded-r-lg text-base font-medium text-green-700 transition-colors hover:bg-green-50"
									>
										+
									</button>
								</div>
								{#if markedForRemoval}
									<span class="mt-0.5 block text-[10px] font-medium text-red-600">Remove on save</span>
								{:else if line.from_catalog}
									{#if lineStockLoading}
										<span class="mt-1 block text-[10px] text-slate-400">Checking stock...</span>
									{:else if lineStock}
										<span
											title={formatProductStockTooltip(lineStock)}
											class="mt-1 block text-[11px] font-medium tabular-nums {lineStock.isVirtual
												? 'text-slate-400'
												: isBackorder || lineStock.availableQty <= 0
													? 'text-amber-700'
													: 'text-slate-500'}"
										>
											{lineStock.isVirtual ? 'Virtual' : `Avail: ${lineStock.availableQty}`}
										</span>
									{/if}
								{/if}
							</td>

							<td class="px-2 py-3">
								<div class="space-y-1">
									<div
										class="flex items-center rounded-lg border bg-white px-2.5 focus-within:border-green-700 focus-within:ring-2 focus-within:ring-green-600/15 {missingUnitPrice
											? 'border-amber-400'
											: 'border-slate-200'}"
									>
										<span class="text-sm font-semibold text-slate-500">$</span>
										<input
											type="number"
											min={priceRequired ? '0.01' : '0'}
											step="0.01"
											required={priceRequired}
											placeholder="0.00"
											bind:value={line.unit_price}
											aria-label="List price"
											class="block min-w-0 flex-1 bg-transparent py-1.5 pl-1 text-right text-sm font-bold tabular-nums text-slate-900 placeholder:font-normal placeholder:text-slate-300 focus:outline-none"
										/>
									</div>
									{#if isRequested}
										<div
											class="flex items-center rounded-lg border bg-white px-2 focus-within:border-green-700 focus-within:ring-2 focus-within:ring-green-600/15 {missingBuyPrice
												? 'border-amber-400'
												: 'border-blue-200'}"
										>
											<span class="shrink-0 text-[11px] font-medium text-slate-500">Buy $</span>
											<input
												type="number"
												min={priceRequired ? '0.01' : '0'}
												step="0.01"
												required={priceRequired}
												placeholder="0.00"
												bind:value={line.buy_price}
												aria-label="Buy price"
												class="block min-w-0 flex-1 bg-transparent py-1 pl-1 text-right text-xs font-semibold tabular-nums text-slate-900 placeholder:font-normal placeholder:text-slate-300 focus:outline-none"
											/>
										</div>
									{:else}
										<div
											class="flex items-center justify-between gap-1 px-1 text-[11px] text-slate-400"
											title={parsedBuyPrice !== null
												? 'Default purchase price from products catalog'
												: 'No catalog purchase price'}
										>
											<span>Buy</span>
											<span class="tabular-nums">
												{#if parsedBuyPrice !== null}
													{formatCurrency(parsedBuyPrice, 2)}
												{:else}
													&mdash;
												{/if}
											</span>
										</div>
									{/if}
								</div>
							</td>

							<td
								class="{showReviewBrandSupplierColumn
									? 'w-56 min-w-[220px]'
									: 'w-40'} px-2 py-3"
							>
								{#if isSuperadminReviewMode && isRequested}
									{@const missingCreateFields = getMissingMaropostProductFields({
										sku: line.sku,
										name: line.name,
										buy_price: line.buy_price,
										unit_price: line.unit_price,
										brand: lineMeta?.brand ?? '',
										supplier_id: lineMeta?.supplier_id ?? ''
									})}
									{@const isCreatingProduct = Boolean(creatingLineKeys[line.clientKey])}
									<div class="mx-auto w-full max-w-[220px] space-y-1.5">
										<div>
											<span class="mb-0.5 block text-[10px] font-semibold tracking-wide text-slate-500 uppercase">
												Brand
											</span>
											<SearchableDropdown
												label="Brand"
												placeholder="Select Brand"
												searchPlaceholder="Search brand..."
												value={lineMeta?.brand ?? ''}
												displayValue={lineMeta?.brand ?? ''}
												options={brandDropdownOptions}
												loading={brandsLoading}
												error={brandsError}
												emptyMessage={brandsConfigured
													? 'No brands returned from Maropost.'
													: 'Maropost API is not configured.'}
												noMatchMessage="No matching brands found."
												onOpen={() => {
													if (brandOptions.length === 0 || brandsError) {
														void ensureBrandsLoaded();
													}
												}}
												onRetry={() => void ensureBrandsLoaded(true)}
												onSelect={(option) =>
													updateLineMeta(line, { brand: option?.value ?? '' })}
											/>
										</div>
										<div>
											<span class="mb-0.5 block text-[10px] font-semibold tracking-wide text-slate-500 uppercase">
												Supplier
											</span>
											<SearchableDropdown
												label="Supplier"
												placeholder="Select Supplier"
												searchPlaceholder="Search company or ID..."
												value={lineMeta?.supplier_id ?? ''}
												displayValue={lineMeta?.supplier_name ?? ''}
												options={supplierDropdownOptions}
												loading={suppliersLoading}
												error={suppliersError}
												emptyMessage={suppliersConfigured
													? 'No suppliers returned from Maropost.'
													: 'Maropost API is not configured.'}
												noMatchMessage="No matching suppliers found."
												onOpen={() => {
													if (supplierOptions.length === 0 || suppliersError) {
														void ensureSuppliersLoaded();
													}
												}}
												onRetry={() => void ensureSuppliersLoaded(true)}
												onSelect={(option) =>
													updateLineMeta(line, {
														supplier_id: option?.value ?? '',
														supplier_name: option?.label ?? ''
													})}
											/>
										</div>
										<button
											type="button"
											disabled={isCreatingProduct || markedForRemoval || Boolean(maropostConflict)}
											onclick={() => void handleCreateProductInMaropost(line)}
											title={maropostConflictMessage
												? maropostConflictMessage
												: missingCreateFields.length > 0
													? `Fill in ${missingCreateFields.join(', ')} before creating in Maropost`
													: 'Create this product in Maropost and add to catalog'}
											class="inline-flex w-full items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-60 {!maropostConflict &&
											missingCreateFields.length === 0
												? 'bg-green-700 text-white hover:bg-green-800'
												: 'border border-slate-300 bg-white text-slate-600 hover:bg-slate-50'}"
										>
											{#if isCreatingProduct}
												<svg class="h-3.5 w-3.5 animate-spin" viewBox="0 0 24 24" fill="none" aria-hidden="true">
													<circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="3"></circle>
													<path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v3a5 5 0 00-5 5H4z"></path>
												</svg>
												<span>Creating...</span>
											{:else}
												<span>Create in Maropost</span>
											{/if}
										</button>
										{#if metrics.appliedDiscount > 0}
											<div class="flex items-center justify-end gap-1.5 px-1 text-right text-[11px] tabular-nums text-slate-400">
												<span>-{formatCurrency(metrics.appliedDiscount, 2)} disc</span>
												<button
													type="button"
													onclick={() => clearLineDiscount(line.clientKey)}
													class="font-medium text-blue-700 underline hover:text-blue-900"
												>
													Clear
												</button>
											</div>
										{/if}
									</div>
								{:else}
									<div class="mx-auto w-36 space-y-1">
										<div
											title={isRequested ? 'Discounts do not apply to requested products' : undefined}
											class="flex items-center overflow-hidden rounded-lg border {isRequested
												? 'cursor-not-allowed border-slate-200/80 bg-slate-100/80 opacity-55'
												: 'border-slate-200 bg-white focus-within:border-green-700 focus-within:ring-2 focus-within:ring-green-600/15'}"
										>
											<div class="flex shrink-0 border-r border-slate-200 bg-slate-50" role="group" aria-label="Discount type">
												<button
													type="button"
													disabled={isRequested}
													onclick={() => setLineDiscountType(line.clientKey, 'percent')}
													aria-pressed={line.discount_type === 'percent'}
													title="Percentage discount (%)"
													class="px-2 py-1.5 text-xs font-semibold transition-colors disabled:cursor-not-allowed {line.discount_type === 'percent'
														? isRequested
															? 'bg-slate-400 text-white'
															: 'bg-green-700 text-white'
														: 'text-slate-600 hover:bg-slate-100 disabled:hover:bg-transparent'}"
												>
													%
												</button>
												<button
													type="button"
													disabled={isRequested}
													onclick={() => setLineDiscountType(line.clientKey, 'amount')}
													aria-pressed={line.discount_type === 'amount'}
													title="Flat rate discount ($)"
													class="border-l border-slate-200 px-2 py-1.5 text-xs font-semibold transition-colors disabled:cursor-not-allowed {line.discount_type === 'amount'
														? isRequested
															? 'bg-slate-400 text-white'
															: 'bg-green-700 text-white'
														: 'text-slate-600 hover:bg-slate-100 disabled:hover:bg-transparent'}"
												>
													$
												</button>
											</div>
											{#if line.discount_type === 'amount'}
												<input
													type="number"
													min="0"
													step="0.01"
													disabled={isRequested}
													bind:value={line.discount_amount}
													aria-label="Discount dollar amount"
													class="block w-full min-w-0 flex-1 bg-transparent py-1.5 pr-2.5 pl-1.5 text-right text-sm tabular-nums text-slate-900 focus:outline-none disabled:cursor-not-allowed disabled:text-slate-400"
												/>
											{:else}
												<input
													type="number"
													min="0"
													max="100"
													step="0.01"
													disabled={isRequested}
													bind:value={line.discount_percent}
													aria-label="Discount percentage"
													class="block w-full min-w-0 flex-1 bg-transparent py-1.5 pr-2.5 pl-1.5 text-right text-sm tabular-nums text-slate-900 focus:outline-none disabled:cursor-not-allowed disabled:text-slate-400"
												/>
											{/if}
										</div>
										{#if metrics.appliedDiscount > 0}
											<div class="flex items-center justify-end gap-1.5 px-1 text-right text-[11px] tabular-nums text-slate-400">
												{#if isRequested}
													<span>-{formatCurrency(metrics.appliedDiscount, 2)} disc</span>
													<button
														type="button"
														onclick={() => clearLineDiscount(line.clientKey)}
														class="font-medium text-blue-700 underline hover:text-blue-900"
													>
														Clear
													</button>
												{:else if line.discount_type === 'amount'}
													<span>
														{metrics.gross > 0
															? ((metrics.appliedDiscount / metrics.gross) * 100).toFixed(1)
															: '0.0'}% off
													</span>
												{:else}
													<span>-{formatCurrency(metrics.appliedDiscount, 2)}</span>
												{/if}
											</div>
										{/if}
									</div>
								{/if}
							</td>

							<td
								class="px-3 py-3 text-right tabular-nums"
								title={grossProfit.marginPercent !== null
									? `Gross profit margin: ${grossProfit.marginPercent.toFixed(2)}% (${formatCurrency(grossProfit.unitProfit ?? 0, 2)}/unit, ${formatCurrency(grossProfit.lineProfit ?? 0, 2)} total)`
									: 'Gross profit margin unavailable (requires buy price and list price)'}
							>
								{#if grossProfit.marginPercent !== null}
									<div
										class="text-sm font-semibold {grossProfit.marginPercent < 20
											? 'text-red-600'
											: 'text-emerald-700'}"
									>
										{grossProfit.marginPercent.toFixed(2)}%
									</div>
									{#if grossProfit.lineProfit !== null}
										<div class="text-[11px] text-slate-400">
											{formatCurrency(grossProfit.lineProfit, 2)}
										</div>
									{/if}
								{:else}
									<span class="text-sm text-slate-400">&mdash;</span>
								{/if}
							</td>

							<td class="px-3 py-3 text-right font-bold tabular-nums text-slate-900">
								{formatCurrency(metrics.lineTotal, 2)}
							</td>

							<td class="px-2 py-3 text-center">
								<input
									type="checkbox"
									bind:checked={line.tax_free}
									aria-label="Tax Free line"
									class="h-4 w-4 rounded border-slate-300 text-green-600 accent-green-600 focus:ring-green-600"
								/>
							</td>

							<td class="px-2 py-3 text-center">
								<button
									type="button"
									onclick={() => removeLine(line.clientKey)}
									title="Remove line"
									aria-label="Remove line"
									class="inline-flex h-8 w-8 items-center justify-center rounded-lg text-red-500 transition-colors hover:bg-red-50 hover:text-red-700"
								>
									<svg class="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
										<path
											stroke-linecap="round"
											stroke-linejoin="round"
											d="M14.74 9l-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 01-2.244 2.077H8.084a2.25 2.25 0 01-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 00-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 013.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 00-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 00-7.5 0"
										/>
									</svg>
								</button>
							</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>

		<!-- Mobile Card Editor -->
		<div class="space-y-3 md:hidden">
			{#each lines as line, idx (line.clientKey)}
				{@const metrics = calculateLineMetrics(line)}
				{@const grossProfit = calculateLineGrossProfit(line)}
				{@const markedForRemoval =
					line.id !== null &&
					line.qty.trim() === '0' &&
					(line.bko.trim() === '' || line.bko.trim() === '0')}
				{@const isRequested = isRequestedProductLine(line)}
				{@const mobileLineStock = !markedForRemoval ? getLineProductStock(line) : null}
				{@const mobileLineStockLoading = !markedForRemoval && isLineStockLoading(line)}
				{@const mobileIsBackorderDetected =
					!markedForRemoval && isLineBackordered(line.qty, mobileLineStock)}
				{@const mobileIsBackorder = mobileIsBackorderDetected && !line.ignore_backorder}
				{@const mobileMaropostConflict = !markedForRemoval ? getMaropostSkuConflict(line) : null}
				{@const mobileMaropostConflictMessage = mobileMaropostConflict
					? formatMaropostSkuConflictMessage(mobileMaropostConflict)
					: null}
				{@const mobileLineMeta = isSuperadminReviewMode && isRequested ? getLineMeta(line) : null}
				{@const mobilePriceRequired = isRequested && !markedForRemoval && requiresRequestedPricing}
				{@const mobileMissingUnitPrice =
					mobilePriceRequired && isMissingRequiredPrice(line.unit_price)}
				{@const mobileMissingBuyPrice =
					mobilePriceRequired && isMissingRequiredPrice(line.buy_price)}
				{@const isBlankMobileRow = !line.sku.trim() && !line.name.trim() && !line.from_catalog}
				{@const isMobileEditing = Boolean(mobileEditingKeys[line.clientKey]) || isBlankMobileRow}
				{@const parsedBuyPrice = parseOptionalNonNegativeNumber(line.buy_price)}
				{@const mobilePendingImage = pendingLineImages[line.clientKey]}
				{@const mobileDisplayImageUrl =
					mobilePendingImage?.previewUrl ??
					(line.image_url && !failedImageUrls[line.image_url]
						? resolveDisplayProductImageUrl(line.image_url)
						: null)}
				{#if isRequested}
					<div
						data-requested="true"
						class="space-y-3 rounded-2xl border p-4 shadow-2xs transition-colors {markedForRemoval
							? 'border-red-200 bg-red-50/50'
							: 'border-blue-300 bg-blue-50/85'}"
					>
						<!-- 1. Card Header Strip -->
						<div
							class="flex items-center justify-between gap-2 border-b pb-2.5 {markedForRemoval
								? 'border-red-200/80'
								: 'border-blue-200/80'}"
						>
							<div class="flex flex-wrap items-center gap-2">
								{#if mobileMaropostConflict && mobileMaropostConflictMessage}
									<button
										type="button"
										data-sku-conflict-badge
										aria-label={mobileMaropostConflictMessage}
										onmouseenter={(e) =>
											showSkuConflictTooltip(
												`mobile-${line.clientKey}`,
												mobileMaropostConflictMessage,
												e.currentTarget
											)}
										onmouseleave={() => hideSkuConflictTooltip(`mobile-${line.clientKey}`)}
										onfocus={(e) =>
											showSkuConflictTooltip(
												`mobile-${line.clientKey}`,
												mobileMaropostConflictMessage,
												e.currentTarget
											)}
										onblur={() => hideSkuConflictTooltip(`mobile-${line.clientKey}`)}
										onclick={(e) => {
											e.stopPropagation();
											showSkuConflictTooltip(
												`mobile-${line.clientKey}`,
												mobileMaropostConflictMessage,
												e.currentTarget
											);
										}}
										class="inline-flex h-5 w-5 shrink-0 cursor-help items-center justify-center rounded-full bg-red-600 text-[11px] font-bold text-white shadow-xs ring-2 ring-red-200 transition-colors hover:bg-red-700 focus:ring-red-400 focus:outline-none"
									>
										<span aria-hidden="true">!</span>
									</button>
								{/if}
								<span
									class="inline-flex h-6 min-w-6 items-center justify-center rounded-md px-1.5 text-xs font-bold {mobileMaropostConflict
										? 'bg-red-100 text-red-800'
										: 'bg-blue-100 text-blue-800'}"
								>
									#{idx + 1}
								</span>
								{#if !markedForRemoval}
									<span class="inline-flex items-center rounded-md bg-blue-100 px-2 py-0.5 text-[11px] font-semibold text-blue-800 ring-1 ring-blue-600/20 ring-inset">
										Will be requested
									</span>
								{/if}
								{#if markedForRemoval}
									<span class="inline-flex items-center rounded-md bg-red-100 px-2 py-0.5 text-[11px] font-semibold text-red-700">
										Remove on save
									</span>
								{/if}
								{#if refreshingLineKeys[line.clientKey]}
									<span
										title="Checking Maropost for updates..."
										aria-label="Checking Maropost for updates"
										class="inline-flex items-center text-green-700"
									>
										<svg class="h-3.5 w-3.5 animate-spin" viewBox="0 0 24 24" fill="none" aria-hidden="true">
											<circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="3"></circle>
											<path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v3a5 5 0 00-5 5H4z"></path>
										</svg>
									</span>
								{/if}
							</div>

							<div class="flex items-center gap-2.5">
								<span class="text-base font-bold tabular-nums text-slate-900">
									{formatCurrency(metrics.lineTotal, 2)}
								</span>
								<button
									type="button"
									onclick={() => removeLine(line.clientKey)}
									aria-label="Remove line"
									class="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-red-200 bg-white text-red-600 hover:bg-red-50"
								>
									<svg class="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
										<path stroke-linecap="round" stroke-linejoin="round" d="M14.74 9l-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 01-2.244 2.077H8.084a2.25 2.25 0 01-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 00-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 013.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 00-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 00-7.5 0" />
									</svg>
								</button>
							</div>
						</div>

						<!-- 2. Product Hero Row (Large Image + SKU & Name) -->
						<div class="space-y-2.5">
							<div class="flex items-start gap-3.5">
								{#if !markedForRemoval}
									{#if mobileDisplayImageUrl}
										<div class="relative h-24 w-24 shrink-0 sm:h-28 sm:w-28">
											<label
												title={mobilePendingImage
													? `${mobilePendingImage.file.name} — Tap to change photo`
													: 'Tap to change product image'}
												aria-label="Change product image"
												class="relative block h-full w-full cursor-pointer overflow-hidden rounded-xl border border-blue-300 bg-white shadow-2xs focus-within:ring-2 focus-within:ring-blue-500/30"
											>
												<img
													src={mobileDisplayImageUrl}
													alt={line.name || line.sku || 'Product image'}
													loading={mobilePendingImage ? undefined : 'lazy'}
													onerror={() => {
														if (mobilePendingImage) {
															onImagePreviewError?.(line.clientKey);
														} else if (line.image_url) {
															failedImageUrls[line.image_url] = true;
														}
													}}
													class="h-full w-full object-cover"
												/>
												<span class="pointer-events-none absolute inset-x-0 bottom-0 flex items-center justify-center gap-1 bg-slate-900/60 py-1 text-[10px] font-semibold text-white backdrop-blur-[1px]">
													<svg class="h-3 w-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
														<path stroke-linecap="round" stroke-linejoin="round" d="M14 5.5H8.5L7 7.5H5a2 2 0 00-2 2v8.5a2 2 0 002 2h12a2 2 0 002-2v-5.5" />
														<circle cx="11" cy="13.5" r="3" />
														<path stroke-linecap="round" stroke-linejoin="round" d="M18.5 3.5v5M16 6h5" />
													</svg>
													<span>Change</span>
												</span>
												<input
													type="file"
													accept={ORDER_LINE_IMAGE_ACCEPT}
													onchange={(e) => handleImageInputChange(e, line.clientKey)}
													class="sr-only"
												/>
											</label>
											<button
												type="button"
												onclick={() => handleRemoveUploadedImage(line.clientKey)}
												title="Remove uploaded image"
												aria-label="Remove uploaded image"
												class="absolute -top-2 -right-2 inline-flex h-6 w-6 items-center justify-center rounded-full border border-slate-200 bg-white text-sm font-bold text-slate-600 shadow-sm hover:bg-red-50 hover:text-red-600"
											>
												&times;
											</button>
										</div>
									{:else}
										<label
											title="Upload product image"
											aria-label="Upload product image"
											class="flex h-24 w-24 shrink-0 cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-blue-300 bg-white/85 text-blue-600 transition-colors hover:border-blue-500 hover:bg-blue-50 hover:text-blue-700 focus-within:ring-2 focus-within:ring-blue-500/30 sm:h-28 sm:w-28"
										>
											<svg class="h-8 w-8" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">
												<path stroke-linecap="round" stroke-linejoin="round" d="M14 5.5H8.5L7 7.5H5a2 2 0 00-2 2v8.5a2 2 0 002 2h12a2 2 0 002-2v-5.5" />
												<circle cx="11" cy="13.5" r="3" />
												<path stroke-linecap="round" stroke-linejoin="round" d="M18.5 3.5v5M16 6h5" />
											</svg>
											<span class="text-[11px] font-semibold">Add photo</span>
											<input
												type="file"
												accept={ORDER_LINE_IMAGE_ACCEPT}
												onchange={(e) => handleImageInputChange(e, line.clientKey)}
												class="sr-only"
											/>
										</label>
									{/if}
								{:else if mobileDisplayImageUrl}
									<img
										src={mobileDisplayImageUrl}
										alt={line.name || line.sku || 'Product image'}
										loading="lazy"
										onerror={() => {
											if (!mobilePendingImage && line.image_url) {
												failedImageUrls[line.image_url] = true;
											}
										}}
										class="h-24 w-24 shrink-0 rounded-xl border border-slate-200 bg-white object-contain p-1.5 shadow-2xs sm:h-28 sm:w-28"
									/>
								{:else}
									<div
										class="flex h-24 w-24 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-300 sm:h-28 sm:w-28"
										aria-hidden="true"
									>
										<svg class="h-9 w-9" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
											<path stroke-linecap="round" stroke-linejoin="round" d="M21 7.5l-9-5.25L3 7.5m18 0l-9 5.25m9-5.25v9l-9 5.25M3 7.5l9 5.25M3 7.5v9l9 5.25m0-9v9" />
										</svg>
									</div>
								{/if}

								<div class="min-w-0 flex-1 space-y-2">
									<label
										class="block text-[11px] font-semibold {mobileMaropostConflict
											? 'text-red-600'
											: 'text-slate-500'}"
									>
										SKU
										<input
											type="text"
											maxlength={ORDER_FIELD_LIMITS.sku}
											bind:value={line.sku}
											placeholder="SKU"
											aria-invalid={Boolean(mobileMaropostConflict)}
											oninput={(e) => {
												if (line.from_catalog) {
													line.image_url = null;
												}
												line.from_catalog = false;
												line.buy_price = '';
												line.discount_type = 'percent';
												line.discount_percent = '0.00';
												line.discount_amount = '0.00';
												openInlineSearch(
													line.clientKey,
													'sku',
													e.currentTarget,
													e.currentTarget.value
												);
											}}
											onkeydown={(e) => handleInlineKeydown(e, line.clientKey, 'sku', line.sku)}
											class="mt-0.5 block w-full rounded-lg border px-2.5 py-1.5 font-mono text-xs font-semibold focus:outline-none {mobileMaropostConflict
												? 'border-red-400 bg-red-50/30 text-red-600 focus:border-red-600'
												: 'border-slate-200 bg-white text-slate-800 focus:border-green-700'}"
										/>
									</label>

									<label class="block text-[11px] font-semibold text-slate-500">
										Name
										<input
											type="text"
											maxlength={ORDER_FIELD_LIMITS.line_name}
											bind:value={line.name}
											placeholder="Product name"
											oninput={(e) =>
												openInlineSearch(
													line.clientKey,
													'name',
													e.currentTarget,
													e.currentTarget.value
												)}
											onkeydown={(e) => handleInlineKeydown(e, line.clientKey, 'name', line.name)}
											class="mt-0.5 block w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm font-semibold text-slate-900 focus:border-green-700 focus:outline-none"
										/>
									</label>
								</div>
							</div>

							<input
								type="text"
								maxlength={ORDER_FIELD_LIMITS.line_note}
								bind:value={line.line_note}
								placeholder="Size / pack description (optional)"
								aria-label="Product subtitle or size"
								class="block w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-600 placeholder:text-slate-400 focus:border-green-700 focus:outline-none"
							/>
						</div>

						<!-- 3. Pricing & Margin Grid -->
						<div class="grid grid-cols-2 gap-3">
							<div>
								<span class="block text-[11px] font-semibold text-slate-600">Qty</span>
								<div class="mt-1 inline-flex h-10 w-full items-center rounded-lg border border-slate-200 bg-white">
									<button
										type="button"
										onclick={() => stepQty(line.clientKey, -1)}
										aria-label="Decrease quantity"
										class="inline-flex h-full w-9 items-center justify-center text-base font-medium text-green-700"
									>
										&minus;
									</button>
									<input
										type="number"
										min="0"
										step="1"
										bind:value={line.qty}
										aria-label="Quantity"
										class="h-full min-w-0 flex-1 border-x border-slate-200 text-center text-sm font-semibold tabular-nums text-slate-900 focus:outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
									/>
									<button
										type="button"
										onclick={() => stepQty(line.clientKey, 1)}
										aria-label="Increase quantity"
										class="inline-flex h-full w-9 items-center justify-center text-base font-medium text-green-700"
									>
										+
									</button>
								</div>
							</div>

							<div>
								<span class="block text-[11px] font-semibold text-slate-600">
									List Price ($){mobilePriceRequired ? ' *' : ''}
								</span>
								<div
									class="mt-1 flex h-10 items-center rounded-lg border bg-white px-2.5 focus-within:border-green-700 focus-within:ring-2 focus-within:ring-green-600/15 {mobileMissingUnitPrice
										? 'border-amber-400'
										: 'border-slate-200'}"
								>
									<span class="text-sm font-semibold text-slate-500">$</span>
									<input
										type="number"
										min={mobilePriceRequired ? '0.01' : '0'}
										step="0.01"
										required={mobilePriceRequired}
										placeholder="0.00"
										bind:value={line.unit_price}
										aria-label="List price"
										class="block min-w-0 flex-1 bg-transparent pl-1 text-right text-sm font-bold tabular-nums text-slate-900 placeholder:font-normal placeholder:text-slate-300 focus:outline-none"
									/>
								</div>
								<div
									class="mt-1.5 flex items-center rounded-lg border bg-white px-2.5 focus-within:border-green-700 focus-within:ring-2 focus-within:ring-green-600/15 {mobileMissingBuyPrice
										? 'border-amber-400'
										: 'border-blue-200'}"
								>
									<span class="shrink-0 text-[11px] font-medium text-slate-500">
										Buy{mobilePriceRequired ? '*' : ''} $
									</span>
									<input
										type="number"
										min={mobilePriceRequired ? '0.01' : '0'}
										step="0.01"
										required={mobilePriceRequired}
										placeholder="0.00"
										bind:value={line.buy_price}
										aria-label="Buy price"
										class="block min-w-0 flex-1 bg-transparent py-1.5 pl-1 text-right text-xs font-semibold tabular-nums text-slate-900 placeholder:font-normal placeholder:text-slate-300 focus:outline-none"
									/>
								</div>
							</div>
						</div>

						{#if isSuperadminReviewMode}
							{@const mobileMissingCreateFields = getMissingMaropostProductFields({
								sku: line.sku,
								name: line.name,
								buy_price: line.buy_price,
								unit_price: line.unit_price,
								brand: mobileLineMeta?.brand ?? '',
								supplier_id: mobileLineMeta?.supplier_id ?? ''
							})}
							{@const mobileIsCreatingProduct = Boolean(creatingLineKeys[line.clientKey])}
							<div class="space-y-2.5">
								<div class="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
									<div>
										<span class="mb-1 block text-[11px] font-semibold text-slate-600">Brand</span>
										<SearchableDropdown
											label="Brand"
											placeholder="Select Brand"
											searchPlaceholder="Search brand..."
											value={mobileLineMeta?.brand ?? ''}
											displayValue={mobileLineMeta?.brand ?? ''}
											options={brandDropdownOptions}
											loading={brandsLoading}
											error={brandsError}
											emptyMessage={brandsConfigured
												? 'No brands returned from Maropost.'
												: 'Maropost API is not configured.'}
											noMatchMessage="No matching brands found."
											onOpen={() => {
												if (brandOptions.length === 0 || brandsError) {
													void ensureBrandsLoaded();
												}
											}}
											onRetry={() => void ensureBrandsLoaded(true)}
											onSelect={(option) =>
												updateLineMeta(line, { brand: option?.value ?? '' })}
										/>
									</div>
									<div>
										<span class="mb-1 block text-[11px] font-semibold text-slate-600">Supplier</span>
										<SearchableDropdown
											label="Supplier"
											placeholder="Select Supplier"
											searchPlaceholder="Search company or ID..."
											value={mobileLineMeta?.supplier_id ?? ''}
											displayValue={mobileLineMeta?.supplier_name ?? ''}
											options={supplierDropdownOptions}
											loading={suppliersLoading}
											error={suppliersError}
											emptyMessage={suppliersConfigured
												? 'No suppliers returned from Maropost.'
												: 'Maropost API is not configured.'}
											noMatchMessage="No matching suppliers found."
											onOpen={() => {
												if (supplierOptions.length === 0 || suppliersError) {
													void ensureSuppliersLoaded();
												}
											}}
											onRetry={() => void ensureSuppliersLoaded(true)}
											onSelect={(option) =>
												updateLineMeta(line, {
													supplier_id: option?.value ?? '',
													supplier_name: option?.label ?? ''
												})}
										/>
									</div>
								</div>

								<button
									type="button"
									disabled={mobileIsCreatingProduct || markedForRemoval || Boolean(mobileMaropostConflict)}
									onclick={() => void handleCreateProductInMaropost(line)}
									title={mobileMaropostConflictMessage
										? mobileMaropostConflictMessage
										: mobileMissingCreateFields.length > 0
											? `Fill in ${mobileMissingCreateFields.join(', ')} before creating in Maropost`
											: 'Create this product in Maropost and add to catalog'}
									class="inline-flex min-h-9 w-full items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-60 {!mobileMaropostConflict &&
									mobileMissingCreateFields.length === 0
										? 'bg-green-700 text-white hover:bg-green-800'
										: 'border border-slate-300 bg-white text-slate-600 hover:bg-slate-50'}"
								>
									{#if mobileIsCreatingProduct}
										<svg class="h-3.5 w-3.5 animate-spin" viewBox="0 0 24 24" fill="none" aria-hidden="true">
											<circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="3"></circle>
											<path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v3a5 5 0 00-5 5H4z"></path>
										</svg>
										<span>Creating...</span>
									{:else}
										<span>Create in Maropost</span>
									{/if}
								</button>

								<div
									class="block text-[11px] font-semibold text-slate-600"
									title={grossProfit.marginPercent !== null
										? `Gross profit margin: ${grossProfit.marginPercent.toFixed(2)}% (${formatCurrency(grossProfit.unitProfit ?? 0, 2)}/unit, ${formatCurrency(grossProfit.lineProfit ?? 0, 2)} total)`
										: 'Gross profit margin unavailable (requires buy price and list price)'}
								>
									<span>Gross Profit</span>
									<div
										class="mt-1 flex min-h-10 items-center justify-between gap-2 rounded-lg border border-slate-200/80 bg-white/80 px-2.5 text-sm font-semibold tabular-nums {grossProfit.marginPercent ===
										null
											? 'justify-end font-normal text-slate-400'
											: grossProfit.marginPercent < 20
												? 'text-red-600'
												: 'text-emerald-700'}"
									>
										{#if grossProfit.marginPercent !== null}
											{#if grossProfit.lineProfit !== null}
												<span class="text-xs font-medium text-slate-500">
													{formatCurrency(grossProfit.lineProfit, 2)}
												</span>
											{/if}
											<span>{grossProfit.marginPercent.toFixed(2)}%</span>
										{:else}
											<span>&mdash;</span>
										{/if}
									</div>
								</div>
							</div>
						{:else}
							<div class="grid grid-cols-2 items-end gap-3">
								<div
									class="block min-w-0 text-[11px] font-semibold text-slate-600 opacity-55"
									title="Discounts do not apply to requested products"
								>
									<div class="flex items-center justify-between gap-1">
										<span>Discount</span>
										<div class="inline-flex overflow-hidden rounded border border-slate-200 bg-white" role="group" aria-label="Discount type">
											<button
												type="button"
												disabled={true}
												aria-pressed={line.discount_type === 'percent'}
												title="Percentage discount (%)"
												class="px-1.5 py-0.5 text-[10px] font-semibold disabled:cursor-not-allowed {line.discount_type === 'percent'
													? 'bg-slate-400 text-white'
													: 'text-slate-600'}"
											>
												%
											</button>
											<button
												type="button"
												disabled={true}
												aria-pressed={line.discount_type === 'amount'}
												title="Flat rate discount ($)"
												class="border-l border-slate-200 px-1.5 py-0.5 text-[10px] font-semibold disabled:cursor-not-allowed {line.discount_type === 'amount'
													? 'bg-slate-400 text-white'
													: 'text-slate-600'}"
											>
												$
											</button>
										</div>
									</div>
									{#if line.discount_type === 'amount'}
										<input
											type="number"
											min="0"
											step="0.01"
											disabled={true}
											bind:value={line.discount_amount}
											aria-label="Discount dollar amount"
											class="mt-1 block h-10 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-right text-sm tabular-nums disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-400"
										/>
									{:else}
										<input
											type="number"
											min="0"
											max="100"
											step="0.01"
											disabled={true}
											bind:value={line.discount_percent}
											aria-label="Discount percentage"
											class="mt-1 block h-10 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-right text-sm tabular-nums disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-400"
										/>
									{/if}
								</div>

								<div
									class="block text-[11px] font-semibold text-slate-600"
									title={grossProfit.marginPercent !== null
										? `Gross profit margin: ${grossProfit.marginPercent.toFixed(2)}% (${formatCurrency(grossProfit.unitProfit ?? 0, 2)}/unit, ${formatCurrency(grossProfit.lineProfit ?? 0, 2)} total)`
										: 'Gross profit margin unavailable (requires buy price and list price)'}
								>
									<span>Gross Profit</span>
									<div
										class="mt-1 flex min-h-10 items-center justify-between gap-2 rounded-lg border border-slate-200/80 bg-white/80 px-2.5 text-sm font-semibold tabular-nums {grossProfit.marginPercent ===
										null
											? 'justify-end font-normal text-slate-400'
											: grossProfit.marginPercent < 20
												? 'text-red-600'
												: 'text-emerald-700'}"
									>
										{#if grossProfit.marginPercent !== null}
											{#if grossProfit.lineProfit !== null}
												<span class="text-xs font-medium text-slate-500">
													{formatCurrency(grossProfit.lineProfit, 2)}
												</span>
											{/if}
											<span>{grossProfit.marginPercent.toFixed(2)}%</span>
										{:else}
											<span>&mdash;</span>
										{/if}
									</div>
								</div>
							</div>
						{/if}

						<!-- 4. Card Footer Bar -->
						<div
							class="flex flex-wrap items-center justify-between gap-2 border-t pt-2.5 {markedForRemoval
								? 'border-red-200/80'
								: 'border-blue-200/80'}"
						>
							<div class="flex flex-wrap items-center gap-2 text-[11px] tabular-nums">
								{#if mobilePendingImage}
									<span
										class="inline-flex max-w-[190px] items-center gap-1 rounded-md bg-blue-100/90 px-2 py-0.5 font-medium text-blue-800"
										title={mobilePendingImage.file.name}
									>
										<span class="h-1.5 w-1.5 shrink-0 rounded-full bg-blue-600"></span>
										<span class="truncate">Local · {mobilePendingImage.file.name}</span>
									</span>
								{/if}
								{#if metrics.appliedDiscount > 0}
									<div class="flex items-center gap-1.5 text-slate-500">
										<span>Discount: -{formatCurrency(metrics.appliedDiscount, 2)}</span>
										<button
											type="button"
											onclick={() => clearLineDiscount(line.clientKey)}
											class="font-medium text-blue-700 underline hover:text-blue-900"
										>
											Clear
										</button>
									</div>
								{/if}
							</div>

							<label class="ml-auto inline-flex min-h-8 items-center gap-2 text-xs font-medium text-slate-700">
								<input
									type="checkbox"
									bind:checked={line.tax_free}
									class="h-4 w-4 rounded border-slate-300 text-green-600 accent-green-600"
								/>
								<span>Tax Free</span>
							</label>
						</div>
					</div>
				{:else}
					<div
						class="space-y-2.5 rounded-2xl border p-3.5 shadow-2xs transition-colors {markedForRemoval
							? 'border-red-200 bg-red-50/50'
							: 'border-slate-200 bg-slate-50/60'}"
					>
						<!-- 1. Compact Product Row -->
						<div class="flex items-start gap-3">
							{#if mobileDisplayImageUrl}
								<img
									src={mobileDisplayImageUrl}
									alt={line.name || line.sku || 'Product image'}
									loading="lazy"
									onerror={() => {
										if (!mobilePendingImage && line.image_url) {
											failedImageUrls[line.image_url] = true;
										}
									}}
									class="h-20 w-20 shrink-0 rounded-xl border border-slate-200 bg-white object-contain p-1 shadow-2xs sm:h-24 sm:w-24"
								/>
							{:else}
								<div
									class="flex h-20 w-20 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-300 sm:h-24 sm:w-24"
									aria-hidden="true"
								>
									<svg class="h-8 w-8" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
										<path stroke-linecap="round" stroke-linejoin="round" d="M21 7.5l-9-5.25L3 7.5m18 0l-9 5.25m9-5.25v9l-9 5.25M3 7.5l9 5.25M3 7.5v9l9 5.25m0-9v9" />
									</svg>
								</div>
							{/if}

							<div class="min-w-0 flex-1 space-y-1">
								<div class="flex items-start justify-between gap-2">
									<div class="flex min-w-0 flex-wrap items-center gap-1.5">
										<span class="inline-flex h-5 min-w-5 items-center justify-center rounded-md bg-green-100 px-1.5 text-[11px] font-bold text-green-800">
											#{idx + 1}
										</span>
										{#if line.sku.trim()}
											<span class="truncate font-mono text-xs font-semibold text-slate-600">
												{line.sku}
											</span>
										{/if}
										{#if line.tax_free}
											<span class="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 ring-1 ring-amber-600/20 ring-inset">
												Tax Free
											</span>
										{/if}
										{#if markedForRemoval}
											<span class="inline-flex items-center rounded-md bg-red-100 px-1.5 py-0.5 text-[10px] font-semibold text-red-700">
												Remove on save
											</span>
										{/if}
										{#if refreshingLineKeys[line.clientKey]}
											<span
												title="Checking Maropost for updates..."
												aria-label="Checking Maropost for updates"
												class="inline-flex items-center text-green-700"
											>
												<svg class="h-3.5 w-3.5 animate-spin" viewBox="0 0 24 24" fill="none" aria-hidden="true">
													<circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="3"></circle>
													<path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v3a5 5 0 00-5 5H4z"></path>
												</svg>
											</span>
										{/if}
									</div>

									<div class="flex shrink-0 items-center gap-1.5">
										{#if !isBlankMobileRow}
											<button
												type="button"
												onclick={() => toggleMobileLineEdit(line.clientKey)}
												aria-expanded={isMobileEditing}
												aria-label={isMobileEditing ? 'Done editing line' : 'Edit line details'}
												title={isMobileEditing ? 'Done editing' : 'Edit SKU, name, list price & tax free'}
												class="inline-flex h-8 w-8 items-center justify-center rounded-lg border transition-colors {isMobileEditing
													? 'border-green-700 bg-green-700 text-white hover:bg-green-800'
													: 'border-slate-200 bg-white text-slate-600 hover:bg-slate-100 hover:text-slate-900'}"
											>
												{#if isMobileEditing}
													<svg class="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true">
														<path stroke-linecap="round" stroke-linejoin="round" d="M4.5 12.75l6 6 9-13.5" />
													</svg>
												{:else}
													<svg class="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
														<path stroke-linecap="round" stroke-linejoin="round" d="M16.862 4.487l1.687-1.688a1.875 1.875 0 112.652 2.652L10.582 16.07a4.5 4.5 0 01-1.897 1.13L6 18l.8-2.685a4.5 4.5 0 011.13-1.897l8.932-8.931zm0 0L19.5 7.125" />
													</svg>
												{/if}
											</button>
										{/if}
										<button
											type="button"
											onclick={() => removeLine(line.clientKey)}
											aria-label="Remove line"
											class="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-red-200 bg-white text-red-600 hover:bg-red-50"
										>
											<svg class="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
												<path stroke-linecap="round" stroke-linejoin="round" d="M14.74 9l-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 01-2.244 2.077H8.084a2.25 2.25 0 01-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 00-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 013.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 00-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 00-7.5 0" />
											</svg>
										</button>
									</div>
								</div>

								{#if !isMobileEditing}
									<p class="line-clamp-2 text-sm leading-snug font-bold text-slate-900">
										{line.name || line.sku || 'Untitled product'}
									</p>
									{#if line.line_note.trim()}
										<p class="truncate text-xs text-slate-500">{line.line_note}</p>
									{/if}
									<div class="flex flex-wrap items-center gap-x-3 gap-y-0.5 pt-0.5 text-xs tabular-nums">
										<span class="text-slate-600">
											List <strong class="font-semibold text-slate-900">{formatCurrency(Number(line.unit_price) || 0, 2)}</strong>
										</span>
										<span class="text-slate-400">
											Buy <span class="font-medium text-slate-600">{parsedBuyPrice !== null ? formatCurrency(parsedBuyPrice, 2) : '—'}</span>
										</span>
									</div>
								{/if}
							</div>
						</div>

						<!-- 2. Inline Edit Panel (Expanded on Pencil tap or blank row) -->
						{#if isMobileEditing}
							<div class="space-y-2.5 rounded-xl border border-slate-200/90 bg-white p-3">
								<label class="block text-[11px] font-semibold text-slate-500">
									SKU
									<input
										type="text"
										maxlength={ORDER_FIELD_LIMITS.sku}
										bind:value={line.sku}
										placeholder="SKU"
										oninput={(e) => {
											if (line.from_catalog) {
												line.image_url = null;
											}
											line.from_catalog = false;
											line.buy_price = '';
											line.discount_type = 'percent';
											line.discount_percent = '0.00';
											line.discount_amount = '0.00';
											openInlineSearch(
												line.clientKey,
												'sku',
												e.currentTarget,
												e.currentTarget.value
											);
										}}
										onkeydown={(e) => handleInlineKeydown(e, line.clientKey, 'sku', line.sku)}
										class="mt-0.5 block w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs font-semibold text-slate-800 focus:border-green-700 focus:outline-none"
									/>
								</label>

								<label class="block text-[11px] font-semibold text-slate-500">
									Name
									<input
										type="text"
										maxlength={ORDER_FIELD_LIMITS.line_name}
										bind:value={line.name}
										placeholder="Product name"
										oninput={(e) =>
											openInlineSearch(
												line.clientKey,
												'name',
												e.currentTarget,
												e.currentTarget.value
											)}
										onkeydown={(e) => handleInlineKeydown(e, line.clientKey, 'name', line.name)}
										class="mt-0.5 block w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm font-semibold text-slate-900 focus:border-green-700 focus:outline-none"
									/>
								</label>

								<input
									type="text"
									maxlength={ORDER_FIELD_LIMITS.line_note}
									bind:value={line.line_note}
									placeholder="Size / pack description (optional)"
									aria-label="Product subtitle or size"
									class="block w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-600 placeholder:text-slate-400 focus:border-green-700 focus:outline-none"
								/>

								<div class="grid grid-cols-2 items-end gap-2.5">
									<div>
										<span class="block text-[11px] font-semibold text-slate-500">List Price ($)</span>
										<div class="mt-0.5 flex h-9 items-center rounded-lg border border-slate-200 bg-white px-2.5 focus-within:border-green-700 focus-within:ring-2 focus-within:ring-green-600/15">
											<span class="text-xs font-semibold text-slate-500">$</span>
											<input
												type="number"
												min="0"
												step="0.01"
												placeholder="0.00"
												bind:value={line.unit_price}
												aria-label="List price"
												class="block min-w-0 flex-1 bg-transparent pl-1 text-right text-sm font-bold tabular-nums text-slate-900 placeholder:font-normal placeholder:text-slate-300 focus:outline-none"
											/>
										</div>
										<div class="mt-0.5 flex items-center justify-between px-0.5 text-[11px] text-slate-400">
											<span>Buy</span>
											<span class="tabular-nums">
												{parsedBuyPrice !== null ? formatCurrency(parsedBuyPrice, 2) : '—'}
											</span>
										</div>
									</div>

									<label class="inline-flex min-h-9 items-center justify-end gap-2 pb-1 text-xs font-medium text-slate-700">
										<input
											type="checkbox"
											bind:checked={line.tax_free}
											class="h-4 w-4 rounded border-slate-300 text-green-600 accent-green-600"
										/>
										<span>Tax Free</span>
									</label>
								</div>
							</div>
						{/if}

						<!-- 3. Quick Controls Row (Qty & Discount) -->
						<div class="grid grid-cols-2 gap-2.5">
							<div>
								<div class="flex items-center justify-between gap-1">
									<span class="block text-[11px] font-semibold text-slate-600">Qty</span>
									{#if mobileIsBackorderDetected}
										<label
											title={mobileIsBackorder
												? `${mobileLineStock ? formatProductStockTooltip(mobileLineStock) : 'Ordered quantity exceeds available stock'} — Untick if stock is actually available`
												: 'Maropost stock shortage ignored — full quantity will be sent to Maropost'}
											class="inline-flex cursor-pointer items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-semibold ring-1 ring-inset select-none transition-colors {mobileIsBackorder
												? 'bg-amber-100 text-amber-800 ring-amber-600/25 hover:bg-amber-200/70'
												: 'bg-slate-100 text-slate-500 ring-slate-300/80 hover:bg-slate-200/70'}"
										>
											<input
												type="checkbox"
												checked={mobileIsBackorder}
												onchange={(e) => {
													line.ignore_backorder = !e.currentTarget.checked;
												}}
												aria-label={`Treat ${line.sku || 'item'} as backorder`}
												class="h-3 w-3 rounded border-amber-400 accent-amber-600"
											/>
											<span>Backorder</span>
										</label>
									{/if}
								</div>
								<div
									class="mt-1 inline-flex h-9 w-full items-center rounded-lg border bg-white {mobileIsBackorder
										? 'border-amber-300'
										: 'border-slate-200'}"
								>
									<button
										type="button"
										onclick={() => stepQty(line.clientKey, -1)}
										aria-label="Decrease quantity"
										class="inline-flex h-full w-9 items-center justify-center text-base font-medium text-green-700"
									>
										&minus;
									</button>
									<input
										type="number"
										min="0"
										step="1"
										bind:value={line.qty}
										aria-label="Quantity"
										class="h-full min-w-0 flex-1 border-x border-slate-200 text-center text-sm font-semibold tabular-nums text-slate-900 focus:outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
									/>
									<button
										type="button"
										onclick={() => stepQty(line.clientKey, 1)}
										aria-label="Increase quantity"
										class="inline-flex h-full w-9 items-center justify-center text-base font-medium text-green-700"
									>
										+
									</button>
								</div>
								{#if !markedForRemoval && line.from_catalog}
									{#if mobileLineStockLoading}
										<span class="mt-1 block text-[10px] text-slate-400">Checking stock...</span>
									{:else if mobileLineStock}
										<span
											title={formatProductStockTooltip(mobileLineStock)}
											class="mt-1 block text-[11px] font-medium tabular-nums {mobileLineStock.isVirtual
												? 'text-slate-400'
												: mobileIsBackorder || mobileLineStock.availableQty <= 0
													? 'text-amber-700'
													: 'text-slate-500'}"
										>
											{mobileLineStock.isVirtual ? 'Virtual' : `Avail: ${mobileLineStock.availableQty}`}
										</span>
									{/if}
								{/if}
							</div>

							<div>
								<div class="flex items-center justify-between gap-1 text-[11px] font-semibold text-slate-600">
									<span>Discount</span>
									<div class="inline-flex overflow-hidden rounded border border-slate-200 bg-white" role="group" aria-label="Discount type">
										<button
											type="button"
											onclick={() => setLineDiscountType(line.clientKey, 'percent')}
											aria-pressed={line.discount_type === 'percent'}
											title="Percentage discount (%)"
											class="px-1.5 py-0.5 text-[10px] font-semibold {line.discount_type === 'percent'
												? 'bg-green-700 text-white'
												: 'text-slate-600 hover:bg-slate-100'}"
										>
											%
										</button>
										<button
											type="button"
											onclick={() => setLineDiscountType(line.clientKey, 'amount')}
											aria-pressed={line.discount_type === 'amount'}
											title="Flat rate discount ($)"
											class="border-l border-slate-200 px-1.5 py-0.5 text-[10px] font-semibold {line.discount_type === 'amount'
												? 'bg-green-700 text-white'
												: 'text-slate-600 hover:bg-slate-100'}"
										>
											$
										</button>
									</div>
								</div>
								{#if line.discount_type === 'amount'}
									<input
										type="number"
										min="0"
										step="0.01"
										bind:value={line.discount_amount}
										aria-label="Discount dollar amount"
										class="mt-1 block h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-right text-sm tabular-nums focus:border-green-700 focus:outline-none"
									/>
								{:else}
									<input
										type="number"
										min="0"
										max="100"
										step="0.01"
										bind:value={line.discount_percent}
										aria-label="Discount percentage"
										class="mt-1 block h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-right text-sm tabular-nums focus:border-green-700 focus:outline-none"
									/>
								{/if}
							</div>
						</div>

						{#if metrics.appliedDiscount > 0}
							<div class="text-right text-[11px] tabular-nums text-slate-500">
								{#if line.discount_type === 'amount'}
									Discount: -{formatCurrency(metrics.appliedDiscount, 2)} ({metrics.gross > 0
										? ((metrics.appliedDiscount / metrics.gross) * 100).toFixed(1)
										: '0.0'}% off)
								{:else}
									Discount: -{formatCurrency(metrics.appliedDiscount, 2)}
								{/if}
							</div>
						{/if}

						<!-- 4. Live Gross Profit & Total Bar -->
						<div class="flex items-center justify-between gap-3 rounded-xl border border-slate-200/80 bg-white/90 px-3 py-2">
							<div
								class="flex items-center gap-1.5 text-xs tabular-nums"
								title={grossProfit.marginPercent !== null
									? `Gross profit margin: ${grossProfit.marginPercent.toFixed(2)}% (${formatCurrency(grossProfit.unitProfit ?? 0, 2)}/unit, ${formatCurrency(grossProfit.lineProfit ?? 0, 2)} total)`
									: 'Gross profit margin unavailable (requires buy price and list price)'}
							>
								<span class="font-medium text-slate-500">GP</span>
								{#if grossProfit.marginPercent !== null}
									<span
										class="font-bold {grossProfit.marginPercent < 20
											? 'text-red-600'
											: 'text-emerald-700'}"
									>
										{grossProfit.marginPercent.toFixed(2)}%
									</span>
									{#if grossProfit.lineProfit !== null}
										<span class="text-[11px] text-slate-500">
											({formatCurrency(grossProfit.lineProfit, 2)})
										</span>
									{/if}
								{:else}
									<span class="text-slate-400">&mdash;</span>
								{/if}
							</div>

							<div class="flex items-baseline gap-1.5 tabular-nums">
								<span class="text-xs font-medium text-slate-500">Total</span>
								<span class="text-sm font-bold text-slate-900">
									{formatCurrency(metrics.lineTotal, 2)}
								</span>
							</div>
						</div>
					</div>
				{/if}
			{/each}
		</div>

		<!-- Search / Quick-add Toolbar -->
		<div class="mt-4 flex flex-col gap-2.5 sm:flex-row sm:items-center">
			<div bind:this={searchContainerEl} class="relative flex-1">
				<span
					class="pointer-events-none absolute inset-y-0 left-3.5 flex items-center text-slate-400"
					aria-hidden="true"
				>
					<svg class="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
						<path stroke-linecap="round" stroke-linejoin="round" d="M21 21l-4.35-4.35m1.85-5.15a7 7 0 11-14 0 7 7 0 0114 0z" />
					</svg>
				</span>
				<input
					bind:this={searchInputEl}
					type="text"
					value={quickAddQuery}
					oninput={handleSearchInput}
					onfocus={handleSearchFocus}
					onkeydown={handleSearchKeydown}
					role="combobox"
					aria-expanded={dropdownOpen}
					aria-autocomplete="list"
					aria-controls="order-product-search-listbox"
					placeholder="Search or add product (SKU or product name)"
					aria-label="Search or add product by SKU or product name"
					class="block min-h-10 w-full rounded-xl border border-green-700/30 bg-white py-2 pr-9 pl-10 text-sm text-slate-900 placeholder:text-slate-400 focus:border-green-700 focus:ring-2 focus:ring-green-600/15 focus:outline-none"
				/>
				{#if searching}
					<span
						role="status"
						aria-label="Searching products"
						class="pointer-events-none absolute inset-y-0 right-3 flex items-center text-green-700"
					>
						<svg class="h-4 w-4 animate-spin" viewBox="0 0 24 24" fill="none" aria-hidden="true">
							<circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="3"></circle>
							<path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v3a5 5 0 00-5 5H4z"></path>
						</svg>
					</span>
				{/if}

				{#if dropdownOpen}
					<div
						id="order-product-search-listbox"
						role="listbox"
						class="absolute right-0 left-0 z-30 mt-1.5 max-h-80 overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-lg"
					>
						{#if searchError}
							<div class="px-4 py-3 text-xs text-red-600">{searchError}</div>
						{:else if searching && searchResults.length === 0}
							<div role="status" class="flex items-center gap-2.5 px-4 py-3.5 text-xs font-medium text-slate-600">
								<svg class="h-4 w-4 shrink-0 animate-spin text-green-700" viewBox="0 0 24 24" fill="none" aria-hidden="true">
									<circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="3"></circle>
									<path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v3a5 5 0 00-5 5H4z"></path>
								</svg>
								<span>Searching products...</span>
							</div>
						{:else if searchResults.length === 0}
							<div class="border-b border-slate-100 px-3.5 py-2 text-xs text-slate-500">
								No matching active products found.
							</div>
							<button
								type="button"
								role="option"
								aria-selected="false"
								onclick={handleQuickAdd}
								class="flex w-full items-center gap-3 px-3.5 py-2.5 text-left transition-colors hover:bg-blue-50/70 focus:bg-blue-50/70 focus:outline-none"
							>
								<span
									class="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-blue-100 text-blue-700"
									aria-hidden="true"
								>
									<svg class="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2">
										<path stroke-linecap="round" stroke-linejoin="round" d="M12 5v14M5 12h14" />
									</svg>
								</span>
								<span class="min-w-0 flex-1">
									<span class="block text-sm font-semibold text-blue-900">
										Request/Add this product
									</span>
									<span class="block truncate text-xs text-slate-500">
										{quickAddQuery.trim()
											? `Add "${quickAddQuery.trim()}" as a requested product line`
											: 'Add a new manual / requested product line'}
									</span>
								</span>
								<span class="inline-flex shrink-0 items-center rounded-md bg-blue-100 px-2 py-0.5 text-[11px] font-semibold text-blue-800 ring-1 ring-blue-600/20 ring-inset">
									Will be requested
								</span>
							</button>
						{:else}
							{#if searching}
								<div
									role="status"
									class="flex items-center gap-2 border-b border-green-100 bg-green-50/70 px-3.5 py-2 text-xs font-medium text-green-800"
								>
									<svg class="h-3.5 w-3.5 shrink-0 animate-spin" viewBox="0 0 24 24" fill="none" aria-hidden="true">
										<circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="3"></circle>
										<path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v3a5 5 0 00-5 5H4z"></path>
									</svg>
									<span>Searching products...</span>
								</div>
							{/if}
							{#if quickAddQuery.trim() === '' && searchSuggestionScope && searchSuggestionScope !== 'catalog'}
								<div class="sticky top-0 z-10 flex items-center justify-between gap-2 border-b border-slate-100 bg-slate-50/95 px-3.5 py-1.5 text-[11px] font-semibold backdrop-blur-xs {searchSuggestionScope === 'customer' ? 'text-emerald-800' : 'text-slate-600'}">
									<span>
										{#if searchSuggestionScope === 'customer'}
											Top 10 products for {selectedCustomerLabel || selectedCustomerUsername || 'customer'}
										{:else}
											Top 10 products (Store-wide)
										{/if}
									</span>
									{#if searchSuggestionScope === 'store' && (selectedCustomerId || selectedCustomerUsername) && !searchCustomerHasHistory}
										<span class="font-normal text-slate-500">No past orders for this customer</span>
									{/if}
								</div>
							{/if}
							<div class={searching ? 'pointer-events-none opacity-50 transition-opacity' : ''}>
								{#each searchResults as product, idx (product.id)}
									{@const thumbUrl =
										product.image_url && !failedImageUrls[product.image_url]
											? resolveDisplayProductImageUrl(product.image_url)
											: null}
									<button
										type="button"
										role="option"
										aria-selected={activeIndex === idx}
										onmouseenter={() => (activeIndex = idx)}
										onclick={() => selectProduct(product)}
										class="flex w-full items-center gap-3 border-b border-slate-100 px-3.5 py-2.5 text-left transition-colors last:border-b-0 {activeIndex === idx
											? 'bg-green-50'
											: 'hover:bg-slate-50'}"
									>
										{#if thumbUrl}
											<img
												src={thumbUrl}
												alt={product.model || product.sku}
												onerror={() => {
													if (product.image_url) failedImageUrls[product.image_url] = true;
												}}
												class="h-10 w-10 shrink-0 rounded-lg border border-slate-200 bg-white object-contain p-0.5"
											/>
										{:else}
											<div
												class="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-400"
												aria-hidden="true"
											>
												<svg class="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6">
													<path
														stroke-linecap="round"
														stroke-linejoin="round"
														d="M21 7.5l-9-5.25L3 7.5m18 0l-9 5.25m9-5.25v9l-9 5.25M3 7.5l9 5.25M3 7.5v9l9 5.25m0-9v9"
													/>
												</svg>
											</div>
										{/if}

										<div class="min-w-0 flex-1">
											<div class="flex flex-wrap items-center gap-2">
												<span class="font-mono text-xs font-bold text-slate-900">{product.sku}</span>
												{#if product.tax_free}
													<span class="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 ring-1 ring-amber-600/20 ring-inset">
														Tax Free
													</span>
												{/if}
												{#if product.order_count && product.order_count > 0}
													<span class="rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800 ring-1 ring-emerald-600/20 ring-inset">
														{product.order_count} {product.order_count === 1 ? 'order' : 'orders'}
													</span>
												{/if}
											</div>
											<p class="truncate text-sm font-medium text-slate-700">
												{product.model || product.sku}
											</p>
										</div>

										<span class="shrink-0 text-sm font-semibold tabular-nums text-slate-900">
											{formatCurrency(product.default_price, 2)}
										</span>
									</button>
								{/each}
							</div>
						{/if}
					</div>
				{/if}
			</div>

			<div class="flex items-center gap-2">
				<button
					type="button"
					onclick={focusSearchInput}
					title="Focus SKU / barcode input"
					aria-label="Focus SKU or barcode input"
					class="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white text-green-800 transition-colors hover:bg-green-50"
				>
					<svg class="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
						<path stroke-linecap="round" d="M4 6v12M7 6v12M11 6v12M14 6v12M17 6v12M20 6v12" />
					</svg>
				</button>

				<button
					type="button"
					onclick={handleQuickAdd}
					class="inline-flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-xl border border-green-200/80 bg-green-50 px-4 py-2 text-sm font-semibold text-green-800 transition-colors hover:bg-green-100 sm:flex-none"
				>
					<svg class="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true">
						<path stroke-linecap="round" stroke-linejoin="round" d="M12 5v14M5 12h14" />
					</svg>
					<span>Add Line</span>
				</button>
			</div>
		</div>

		<!-- Footer Toolbar & Inline Totals -->
		<div class="mt-5 flex flex-col gap-4 border-t border-slate-100 pt-4 lg:flex-row lg:items-center lg:justify-between">
			<div class="flex flex-wrap items-center gap-2.5">
				<button
					type="button"
					onclick={clearAllLines}
					class="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-green-200/80 bg-green-50 px-3.5 py-2 text-sm font-semibold text-green-800 transition-colors hover:bg-green-100"
				>
					<svg class="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
						<path
							stroke-linecap="round"
							stroke-linejoin="round"
							d="M14.74 9l-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 01-2.244 2.077H8.084a2.25 2.25 0 01-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 00-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 013.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 00-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 00-7.5 0"
						/>
					</svg>
					<span>Clear Lines</span>
				</button>

				<button
					type="button"
					onclick={() => {
						importError = null;
						importModalOpen = true;
					}}
					class="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm font-semibold text-slate-700 transition-colors hover:bg-slate-50"
				>
					<svg class="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
						<path
							stroke-linecap="round"
							stroke-linejoin="round"
							d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5m-13.5-9L12 3m0 0l4.5 4.5M12 3v13.5"
						/>
					</svg>
					<span>Import Lines</span>
				</button>

				<button
					type="button"
					onclick={() => openSuggestionsModal('recent')}
					class="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm font-semibold text-slate-700 transition-colors hover:bg-slate-50"
				>
					<svg class="h-4 w-4 text-slate-500" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
						<path stroke-linecap="round" stroke-linejoin="round" d="M12 6v6h4.5m4.5 0a9 9 0 11-18 0 9 9 0 0118 0z" />
					</svg>
					<span>Show Recent Products</span>
				</button>

				<button
					type="button"
					onclick={() => openSuggestionsModal('top')}
					class="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm font-semibold text-slate-700 transition-colors hover:bg-slate-50"
				>
					<svg class="h-4 w-4 text-amber-500" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
						<path
							stroke-linecap="round"
							stroke-linejoin="round"
							d="M11.48 3.499a.562.562 0 011.04 0l2.125 5.111a.563.563 0 00.475.345l5.518.442c.499.04.701.663.321.988l-4.204 3.602a.563.563 0 00-.182.557l1.285 5.385a.562.562 0 01-.84.61l-4.725-2.885a.563.563 0 00-.586 0L6.982 20.54a.562.562 0 01-.84-.61l1.285-5.386a.562.562 0 00-.182-.557l-4.204-3.602a.563.563 0 01.321-.988l5.518-.442a.563.563 0 00.475-.345L11.48 3.5z"
						/>
					</svg>
					<span>Show Top Products</span>
				</button>
			</div>

			<div class="flex flex-col gap-3 sm:flex-row sm:items-stretch sm:justify-end">
				<div class="flex items-center justify-between gap-6 rounded-xl border border-slate-200 bg-white px-4 py-2.5 sm:justify-start">
					<div>
						<p class="text-[11px] font-medium text-slate-500">Order Total (ex GST)</p>
						<p class="text-right text-base font-bold tabular-nums text-slate-900">
							{formatCurrency(linesExGst, 2)}
						</p>
					</div>
					<div>
						<p class="text-[11px] font-medium text-slate-500">
							GST ({Math.round(linesTotals.taxRate)}%)
						</p>
						<p class="text-right text-base font-bold tabular-nums text-slate-900">
							{formatCurrency(linesTotals.taxAmount, 2)}
						</p>
					</div>
				</div>

				<div class="flex items-center justify-between gap-5 rounded-xl bg-gradient-to-r from-green-800 to-green-700 px-5 py-2.5 text-white shadow-xs">
					<span class="text-xs font-medium text-green-100">Order Total (inc GST)</span>
					<span class="text-lg font-bold tabular-nums">{formatCurrency(linesIncGst, 2)}</span>
				</div>
			</div>
		</div>
	</div>
</section>

{#if inlineTarget}
	<div
		bind:this={inlineDropdownEl}
		role="listbox"
		aria-label="Matching products"
		style={inlineDropdownStyle}
		class="fixed z-40 flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl"
	>
		<div class="overflow-y-auto">
			{#if inlineError}
				<div class="px-4 py-3 text-xs text-red-600">{inlineError}</div>
			{:else if inlineSearching && inlineResults.length === 0}
				<div role="status" class="flex items-center gap-2.5 px-4 py-3.5 text-xs font-medium text-slate-600">
					<svg class="h-4 w-4 shrink-0 animate-spin text-green-700" viewBox="0 0 24 24" fill="none" aria-hidden="true">
						<circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="3"></circle>
						<path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v3a5 5 0 00-5 5H4z"></path>
					</svg>
					<span>Searching products...</span>
				</div>
			{:else if inlineResults.length === 0}
				<div class="border-b border-slate-100 px-3.5 py-2 text-xs text-slate-500">
					No matching active products found.
				</div>
				<button
					type="button"
					role="option"
					aria-selected="false"
					onmousedown={(e) => e.preventDefault()}
					onclick={handleRequestInlineProduct}
					class="flex w-full items-center gap-3 px-3.5 py-2.5 text-left transition-colors hover:bg-blue-50/70 focus:bg-blue-50/70 focus:outline-none"
				>
					<span
						class="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-blue-100 text-blue-700"
						aria-hidden="true"
					>
						<svg class="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2">
							<path stroke-linecap="round" stroke-linejoin="round" d="M12 5v14M5 12h14" />
						</svg>
					</span>
					<span class="min-w-0 flex-1">
						<span class="block text-xs font-semibold text-blue-900">
							Request/Add this product
						</span>
						<span class="block truncate text-[11px] text-slate-500">
							Use current entry as a requested product
						</span>
					</span>
					<span class="inline-flex shrink-0 items-center rounded-md bg-blue-100 px-1.5 py-0.5 text-[10px] font-semibold text-blue-800 ring-1 ring-blue-600/20 ring-inset">
						Will be requested
					</span>
				</button>
			{:else}
				{#if inlineSearching}
					<div
						role="status"
						class="flex items-center gap-2 border-b border-green-100 bg-green-50/70 px-3.5 py-2 text-xs font-medium text-green-800"
					>
						<svg class="h-3.5 w-3.5 shrink-0 animate-spin" viewBox="0 0 24 24" fill="none" aria-hidden="true">
							<circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="3"></circle>
							<path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v3a5 5 0 00-5 5H4z"></path>
						</svg>
						<span>Searching products...</span>
					</div>
				{/if}
				<div class={inlineSearching ? 'pointer-events-none opacity-50 transition-opacity' : ''}>
					{#each inlineResults as product, idx (product.id)}
						{@const thumbUrl =
							product.image_url && !failedImageUrls[product.image_url]
								? resolveDisplayProductImageUrl(product.image_url)
								: null}
						<button
							type="button"
							role="option"
							aria-selected={inlineActiveIndex === idx}
							onmousedown={(e) => e.preventDefault()}
							onmouseenter={() => (inlineActiveIndex = idx)}
							onclick={() => {
								if (inlineTarget) {
									applyProductToLine(inlineTarget.clientKey, product);
								}
							}}
							class="flex w-full items-center gap-3 border-b border-slate-100 px-3.5 py-2.5 text-left transition-colors last:border-b-0 {inlineActiveIndex === idx
								? 'bg-green-50'
								: 'hover:bg-slate-50'}"
						>
							{#if thumbUrl}
								<img
									src={thumbUrl}
									alt={product.model || product.sku}
									onerror={() => {
										if (product.image_url) failedImageUrls[product.image_url] = true;
									}}
									class="h-9 w-9 shrink-0 rounded-lg border border-slate-200 bg-white object-contain p-0.5"
								/>
							{:else}
								<div
									class="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-400"
									aria-hidden="true"
								>
									<svg class="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6">
										<path
											stroke-linecap="round"
											stroke-linejoin="round"
											d="M21 7.5l-9-5.25L3 7.5m18 0l-9 5.25m9-5.25v9l-9 5.25M3 7.5l9 5.25M3 7.5v9l9 5.25m0-9v9"
										/>
									</svg>
								</div>
							{/if}

							<div class="min-w-0 flex-1">
								<div class="flex flex-wrap items-center gap-2">
									<span class="font-mono text-xs font-bold text-slate-900">{product.sku}</span>
									{#if product.tax_free}
										<span class="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 ring-1 ring-amber-600/20 ring-inset">
											Tax Free
										</span>
									{/if}
								</div>
								<p class="truncate text-xs font-medium text-slate-700">
									{product.model || product.sku}
								</p>
							</div>

							<span class="shrink-0 text-xs font-semibold tabular-nums text-slate-900">
								{formatCurrency(product.default_price, 2)}
							</span>
						</button>
					{/each}
				</div>
			{/if}
		</div>

		<div class="border-t border-slate-100 bg-slate-50 px-3 py-1.5 text-[11px] text-slate-500">
			Select a product to update this line, or keep typing for a custom entry.
		</div>
	</div>
{/if}

{#if importModalOpen}
	<div class="fixed inset-0 z-50 flex items-center justify-center p-4">
		<button
			type="button"
			aria-label="Close import modal"
			disabled={importing}
			onclick={() => (importModalOpen = false)}
			class="fixed inset-0 bg-slate-900/50 backdrop-blur-[1px]"
		></button>

		<div
			role="dialog"
			aria-modal="true"
			aria-labelledby="import-lines-title"
			class="relative z-10 w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-6 shadow-xl"
		>
			<div class="flex items-center justify-between gap-3">
				<h3 id="import-lines-title" class="text-base font-semibold text-slate-900">
					Import Order Lines
				</h3>
				<button
					type="button"
					disabled={importing}
					onclick={() => (importModalOpen = false)}
					aria-label="Close"
					class="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-50"
				>
					&times;
				</button>
			</div>

			<p class="mt-1 text-xs text-slate-500">
				Paste CSV or tab-separated rows with or without headers (e.g.
				<code class="rounded bg-slate-100 px-1 py-0.5">SKU, Qty</code> or
				<code class="rounded bg-slate-100 px-1 py-0.5">SKU, Name, Qty, Price, Disc%/Disc$, Note</code>).
				Prefix a discount with <code class="rounded bg-slate-100 px-1 py-0.5">$</code> (e.g.
				<code class="rounded bg-slate-100 px-1 py-0.5">$15</code>) to import as a flat-rate amount.
				Matching active SKUs automatically fill name, price, tax-free status, and image.
			</p>

			{#if importError}
				<div class="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
					{importError}
				</div>
			{/if}

			<div class="mt-4 space-y-3">
				<label class="block">
					<span class="sr-only">Upload CSV file</span>
					<input
						type="file"
						accept=".csv,.txt,.tsv,text/csv,text/tab-separated-values"
						disabled={importing}
						onchange={handleImportFile}
						class="block w-full text-xs text-slate-600 file:mr-3 file:rounded-lg file:border file:border-slate-300 file:bg-slate-50 file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-slate-700 hover:file:bg-slate-100"
					/>
				</label>

				<textarea
					rows="6"
					disabled={importing}
					bind:value={importText}
					placeholder={"SKU, Qty\n140420, 2\n140430, 1\n\nOr: SKU, Name, Qty, Price, Disc%/Disc$, Note"}
					class="block w-full rounded-xl border border-slate-300 bg-white p-3 font-mono text-xs text-slate-900 focus:border-green-700 focus:ring-2 focus:ring-green-600/15 focus:outline-none disabled:opacity-60"
				></textarea>
			</div>

			<div class="mt-4 flex items-center justify-end gap-2">
				<button
					type="button"
					disabled={importing}
					onclick={() => (importModalOpen = false)}
					class="min-h-10 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
				>
					Cancel
				</button>
				<button
					type="button"
					disabled={importing}
					onclick={handleApplyImport}
					class="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg bg-green-700 px-4 py-2 text-sm font-semibold text-white hover:bg-green-800 disabled:cursor-not-allowed disabled:opacity-70"
				>
					{#if importing}
						<svg class="h-4 w-4 animate-spin" viewBox="0 0 24 24" fill="none" aria-hidden="true">
							<circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="3"></circle>
							<path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v3a5 5 0 00-5 5H4z"></path>
						</svg>
						<span>Importing...</span>
					{:else}
						<span>Import Lines</span>
					{/if}
				</button>
			</div>
		</div>
	</div>
{/if}

{#if skuConflictTooltip}
	<div
		role="tooltip"
		class="pointer-events-none fixed z-50 max-w-xs -translate-y-1/2 rounded-lg border border-red-400/40 bg-slate-900 px-3 py-2 text-xs leading-snug font-medium text-white shadow-lg"
		style="top: {skuConflictTooltip.top}px; left: {skuConflictTooltip.left}px;"
	>
		<div class="flex items-start gap-2">
			<span
				class="mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-red-600 text-[10px] font-bold text-white"
				aria-hidden="true"
			>
				!
			</span>
			<span>{skuConflictTooltip.message}</span>
		</div>
	</div>
{/if}

<OrderSuggestedProductsModal
	open={suggestionsModalOpen}
	initialTab={suggestionsModalInitialTab}
	customerId={selectedCustomerId}
	customerUsername={selectedCustomerUsername}
	customerLabel={selectedCustomerLabel}
	{existingQtyBySku}
	onAddProduct={handleAddSuggestedProduct}
	onClose={() => (suggestionsModalOpen = false)}
/>
