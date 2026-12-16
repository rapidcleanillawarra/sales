import {
	MAROPOST_API_KEY,
	MAROPOST_API_URL,
	MAROPOST_API_USERNAME
} from '$app/env/private';

export interface MaropostConfig {
	url: string;
	username: string;
	apiKey: string;
	isConfigured: boolean;
}

export interface MaropostMessageEntry {
	Message?: string;
	Description?: string;
	SeverityCode?: string;
}

export interface MaropostMessages {
	Error?: MaropostMessageEntry | MaropostMessageEntry[];
	Warning?: MaropostMessageEntry | MaropostMessageEntry[];
}

export interface MaropostBaseResponse {
	Ack: 'Success' | 'Warning' | 'Error' | string;
	CurrentTime?: string;
	Messages?: MaropostMessages | MaropostMessages[];
}

export interface MaropostRequestOptions {
	fetch?: typeof fetch;
	signal?: AbortSignal;
	config?: MaropostConfig;
}

export interface MaropostGetItemFilter {
	SKU?: string | string[];
	InventoryID?: string | string[];
	ParentSKU?: string | string[];
	Brand?: string | string[];
	Model?: string | string[];
	Name?: string | string[];
	PrimarySupplier?: string | string[];
	Approved?: boolean | boolean[];
	ApprovedForPOS?: boolean;
	ApprovedForMobileStore?: boolean;
	SalesChannel?: string | string[];
	Visible?: boolean | boolean[];
	IsActive?: boolean | boolean[];
	DateAddedFrom?: string;
	DateAddedTo?: string;
	DateUpdatedFrom?: string;
	DateUpdatedTo?: string;
	CategoryID?: string | string[];
	Priority?: number;
	Page?: number;
	Limit?: number;
	OutputSelector?: string[];
	[key: string]: unknown;
}

export interface MaropostItemImage {
	Name?: string;
	URL?: string;
	ThumbURL?: string;
	MediumThumbURL?: string;
	Timestamp?: string;
}

export interface MaropostItem {
	ID?: string;
	InventoryID?: string;
	SKU?: string;
	ParentSKU?: string;
	Name?: string;
	Model?: string;
	Brand?: string;
	DefaultPrice?: string;
	DefaultPurchasePrice?: string;
	RRP?: string;
	IsActive?: string;
	Virtual?: string | boolean;
	AvailableSellQuantity?: string | number;
	CommittedQuantity?: string | number;
	PreOrderQuantity?: string | number;
	TaxFreeItem?: string | boolean;
	Approved?: string;
	Visible?: string;
	DateAdded?: string;
	DateUpdated?: string;
	Images?: MaropostItemImage[] | MaropostItemImage;
	WarehouseQuantity?: unknown;
	PriceGroups?: unknown;
	[key: string]: unknown;
}

export interface MaropostGetItemResponse extends MaropostBaseResponse {
	Item: MaropostItem[];
}

export interface MaropostGetCustomerFilter {
	Username?: string | string[];
	Type?: 'Prospect' | 'Customer' | Array<'Prospect' | 'Customer'>;
	Active?: boolean | boolean[];
	Email?: string | string[];
	Company?: string | string[];
	OnCreditHold?: boolean | boolean[];
	NewsletterSubscriber?: boolean | boolean[];
	UserGroup?: string | string[];
	BillState?: string | string[];
	DateAddedFrom?: string;
	DateAddedTo?: string;
	DateUpdatedFrom?: string;
	DateUpdatedTo?: string;
	Page?: number;
	Limit?: number;
	OutputSelector?: string[];
	[key: string]: unknown;
}

export interface MaropostBillingAddress {
	BillFirstName?: string;
	BillLastName?: string;
	BillCompany?: string;
	BillStreetLine1?: string;
	BillStreetLine2?: string;
	BillCity?: string;
	BillState?: string;
	BillPostCode?: string;
	BillCountry?: string;
	BillPhone?: string;
	BillFax?: string;
}

export interface MaropostShippingAddress {
	ShipTitle?: string;
	ShipFirstName?: string;
	ShipLastName?: string;
	ShipCompany?: string;
	ShipStreetLine1?: string;
	ShipStreetLine2?: string;
	ShipCity?: string;
	ShipState?: string;
	ShipPostCode?: string;
	ShipCountry?: string;
	ShipPhone?: string;
	ShipFax?: string;
}

export interface MaropostCustomerRecord {
	ID?: string | number;
	Username?: string;
	Type?: string;
	EmailAddress?: string;
	SecondaryEmailAddress?: string;
	DefaultDiscounts?: string | number;
	DefaultDocumentTemplate?: string;
	InternalNotes?: string;
	ABN?: string;
	DefaultInvoiceTerms?: string;
	Active?: string | boolean;
	UserGroup?: string;
	BillingAddress?: MaropostBillingAddress | MaropostBillingAddress[];
	ShippingAddress?: MaropostShippingAddress | MaropostShippingAddress[];
	DateAdded?: string;
	DateUpdated?: string;
	[key: string]: unknown;
}

export interface MaropostCustomerMutationInput {
	Username: string;
	Type?: 'Customer' | 'Prospect';
	Password?: string;
	EmailAddress?: string;
	SecondaryEmailAddress?: string;
	DefaultDiscounts?: string | number;
	DefaultDocumentTemplate?: string;
	InternalNotes?: string;
	ABN?: string;
	DefaultInvoiceTerms?: string;
	Active?: boolean;
	UserGroup?: string;
	BillingAddress?: MaropostBillingAddress;
	ShippingAddress?: MaropostShippingAddress;
}

export interface MaropostGetCustomerResponse extends MaropostBaseResponse {
	Customer: MaropostCustomerRecord[];
}

export interface MaropostCustomerMutationResponse extends MaropostBaseResponse {
	Customer: Array<{ Username?: string }>;
	Warnings: MaropostMessageEntry[];
}

export interface MaropostGetSupplierFilter {
	SupplierID?: string | string[];
	LeadTime1?: number | number[];
	LeadTime2?: number | number[];
	SupplierCompany?: string | string[];
	SupplierCurrencyCode?: string | string[];
	SupplierCity?: string | string[];
	SupplierState?: string | string[];
	SupplierCountry?: string | string[];
	SupplierEmail?: string | string[];
	Page?: number;
	Limit?: number;
	OutputSelector?: string[];
	[key: string]: unknown;
}

export interface MaropostSupplierRecord {
	ID?: string | number;
	SupplierID?: string | number;
	SupplierReference?: string;
	SupplierCompany?: string;
	SupplierEmail?: string;
	SupplierPhone?: string;
	SupplierCurrencyCode?: string;
	AccountCode?: string;
	[key: string]: unknown;
}

export interface MaropostGetSupplierResponse extends MaropostBaseResponse {
	Supplier: MaropostSupplierRecord[];
}

export interface MaropostGetContentFilter {
	Active?: boolean;
	ContentType?: number | string;
	Page?: number;
	Limit?: number;
	OutputSelector?: string[];
	[key: string]: unknown;
}

export interface MaropostContentRecord {
	ContentID?: string | number;
	ContentName?: string;
	ContentType?: string | number;
	[key: string]: unknown;
}

export interface MaropostGetContentResponse extends MaropostBaseResponse {
	Content: MaropostContentRecord[];
}

export interface MaropostAddItemPriceGroup {
	Group: string;
	Price: number;
}

export interface MaropostAddItemImage {
	Name: string;
	URL: string;
}

export interface MaropostAddItemInput {
	SKU: string;
	Model: string;
	Brand: string;
	PrimarySupplier: string;
	DefaultPurchasePrice: number;
	RRP: number;
	Misc02: number;
	Misc09: number;
	Active: boolean;
	Approved: boolean;
	PriceGroups: {
		PriceGroup: MaropostAddItemPriceGroup[];
	};
	TaxInclusive: boolean;
	TaxFreeItem: boolean;
	SortOrder1: number;
	SortOrder2: number;
	Images?: {
		Image: MaropostAddItemImage[];
	};
}

export interface MaropostAddItemResponse extends MaropostBaseResponse {
	Item: Array<{ SKU?: string; InventoryID?: string | number }>;
	Warnings: MaropostMessageEntry[];
}

export interface MaropostAddOrderLineInput {
	SKU: string;
	Quantity: number;
	UnitPrice?: number;
	UnitCost?: number;
	TaxFree?: boolean;
	ItemDescription?: string;
	ItemNotes?: string;
	DiscountPercent?: number;
	DiscountAmount?: number;
}

export interface MaropostAddOrderInput {
	OrderID?: string;
	OrderType: 'sales' | 'dropshipping' | 'quote';
	OrderStatus: string;
	Email: string;
	BillCompany: string;
	BillFirstName?: string;
	BillLastName?: string;
	BillStreet1?: string;
	BillStreet2?: string;
	BillCity?: string;
	BillState?: string;
	BillPostCode?: string;
	BillCountry: string;
	BillContactPhone?: string;
	ShipCompany: string;
	ShipFirstName?: string;
	ShipLastName?: string;
	ShipStreet1?: string;
	ShipStreet2?: string;
	ShipCity?: string;
	ShipState?: string;
	ShipPostCode?: string;
	ShipCountry: string;
	ShipContactPhone?: string;
	Username?: string;
	PurchaseOrderNumber?: string;
	DateRequired?: string;
	SalesChannel?: string;
	DocumentTemplate?: string;
	ShipInstructions?: string;
	InternalOrderNotes?: string;
	CustomerRef1?: string;
	TaxInclusive?: boolean;
	TaxFreeShipping?: boolean;
	ShippingMethod?: string;
	ShippingCost?: number;
	OrderLine: MaropostAddOrderLineInput[];
}

export interface MaropostAddOrderResponse extends MaropostBaseResponse {
	Order: Array<{ OrderID?: string }>;
	Warnings: MaropostMessageEntry[];
	Errors: MaropostMessageEntry[];
}

export interface MaropostGetOrderFilter {
	OrderID?: string | string[];
	OrderStatus?: string | string[];
	Username?: string | string[];
	DatePlacedFrom?: string;
	DatePlacedTo?: string;
	DateUpdatedFrom?: string;
	DateUpdatedTo?: string;
	Page?: number;
	Limit?: number;
	OutputSelector?: string[];
	[key: string]: unknown;
}

export interface MaropostGetOrderLine {
	OrderLineID?: string;
	SKU?: string;
	ProductName?: string;
	Quantity?: string | number;
	PickQuantity?: string | number;
	BackorderQuantity?: string | number;
	UnitPrice?: string | number;
	CostPrice?: string | number;
	PercentDiscount?: string | number;
	ProductDiscount?: string | number;
	CouponDiscount?: string | number;
	TaxFree?: string | boolean;
	ItemNotes?: string;
	WarehouseID?: string | number;
	WarehouseName?: string;
	[key: string]: unknown;
}

export interface MaropostGetOrderAddress {
	BillFirstName?: string;
	BillLastName?: string;
	BillCompany?: string;
	BillStreet1?: string;
	BillStreet2?: string;
	BillStreetLine1?: string;
	BillStreetLine2?: string;
	BillCity?: string;
	BillState?: string;
	BillPostCode?: string;
	BillCountry?: string;
	BillContactPhone?: string;
	BillPhone?: string;
	BillFax?: string;
	ShipFirstName?: string;
	ShipLastName?: string;
	ShipCompany?: string;
	ShipStreet1?: string;
	ShipStreet2?: string;
	ShipStreetLine1?: string;
	ShipStreetLine2?: string;
	ShipCity?: string;
	ShipState?: string;
	ShipPostCode?: string;
	ShipCountry?: string;
	ShipContactPhone?: string;
	ShipPhone?: string;
	ShipFax?: string;
	[key: string]: unknown;
}

export interface MaropostGetOrderPayment {
	PaymentID?: string | number;
	PaymentType?: string;
	Amount?: string | number;
	PaymentAmount?: string | number;
	DatePaid?: string;
	[key: string]: unknown;
}

export interface MaropostGetOrderRecord {
	OrderID?: string;
	OrderType?: string;
	OrderStatus?: string;
	Username?: string;
	Email?: string;
	PurchaseOrderNumber?: string;
	DateRequired?: string;
	SalesChannel?: string;
	ShippingOption?: string;
	ShippingTotal?: string | number;
	ShippingDiscount?: string | number;
	TaxInclusive?: string | boolean;
	TaxFreeShipping?: string | boolean;
	SurchargeTotal?: string | number;
	GrandTotal?: string | number;
	InternalOrderNotes?: string;
	DeliveryInstruction?: string;
	DatePlaced?: string;
	DateUpdated?: string;
	BillFirstName?: string;
	BillLastName?: string;
	BillCompany?: string;
	BillStreet1?: string;
	BillStreet2?: string;
	BillStreetLine1?: string;
	BillStreetLine2?: string;
	BillCity?: string;
	BillState?: string;
	BillPostCode?: string;
	BillCountry?: string;
	BillContactPhone?: string;
	BillPhone?: string;
	BillFax?: string;
	ShipFirstName?: string;
	ShipLastName?: string;
	ShipCompany?: string;
	ShipStreet1?: string;
	ShipStreet2?: string;
	ShipStreetLine1?: string;
	ShipStreetLine2?: string;
	ShipCity?: string;
	ShipState?: string;
	ShipPostCode?: string;
	ShipCountry?: string;
	ShipContactPhone?: string;
	ShipPhone?: string;
	ShipFax?: string;
	BillAddress?: MaropostGetOrderAddress | MaropostGetOrderAddress[];
	ShipAddress?: MaropostGetOrderAddress | MaropostGetOrderAddress[];
	OrderPayment?: MaropostGetOrderPayment | MaropostGetOrderPayment[];
	OrderLine?: MaropostGetOrderLine | MaropostGetOrderLine[];
	[key: string]: unknown;
}

export interface MaropostGetOrderResponse extends MaropostBaseResponse {
	Order: MaropostGetOrderRecord[];
}

export interface MaropostUpdateOrderLineInput {
	OrderLineID?: number;
	OrderLineNumber?: number;
	SKU?: string;
	ItemDescription?: string;
	ItemNotes?: string;
}

export interface MaropostUpdateOrderInput {
	OrderID: string;
	PurchaseOrderNumber?: string;
	Email?: string;
	BillFirstName?: string;
	BillLastName?: string;
	BillCompany?: string;
	BillStreet1?: string;
	BillStreet2?: string;
	BillCity?: string;
	BillState?: string;
	BillPostCode?: string;
	BillCountry?: string;
	BillContactPhone?: string;
	ShipFirstName?: string;
	ShipLastName?: string;
	ShipCompany?: string;
	ShipStreet1?: string;
	ShipStreet2?: string;
	ShipCity?: string;
	ShipState?: string;
	ShipPostCode?: string;
	ShipCountry?: string;
	ShipContactPhone?: string;
	DateRequired?: string;
	SalesChannel?: string;
	CustomerRef1?: string;
	ShipInstructions?: string;
	InternalOrderNotes?: string;
	OrderStatus?: string;
	OrderLine?: MaropostUpdateOrderLineInput[];
}

export interface MaropostUpdateOrderResponse extends MaropostBaseResponse {
	Order: Array<{ OrderID?: string }>;
	Warnings: MaropostMessageEntry[];
	Errors: MaropostMessageEntry[];
}

export class MaropostApiError extends Error {
	readonly action: string;
	readonly status?: number;
	readonly ack?: string;
	readonly details?: MaropostMessageEntry[];

	constructor(
		message: string,
		options: {
			action: string;
			status?: number;
			ack?: string;
			details?: MaropostMessageEntry[];
		}
	) {
		super(message);
		this.name = 'MaropostApiError';
		this.action = options.action;
		this.status = options.status;
		this.ack = options.ack;
		this.details = options.details;
	}
}

const NETO_API_SUFFIX = '/do/WS/NetoAPI';

export function normalizeMaropostApiUrl(rawUrl: string): string {
	const trimmed = rawUrl.trim().replace(/\/+$/, '');
	if (!trimmed) {
		return '';
	}

	if (trimmed.toLowerCase().endsWith(NETO_API_SUFFIX.toLowerCase())) {
		return trimmed;
	}

	return `${trimmed}${NETO_API_SUFFIX}`;
}

export function getMaropostConfig(): MaropostConfig {
	const url = normalizeMaropostApiUrl(MAROPOST_API_URL ?? '');
	const username = (MAROPOST_API_USERNAME ?? '').trim();
	const apiKey = (MAROPOST_API_KEY ?? '').trim();

	return {
		url,
		username,
		apiKey,
		isConfigured: Boolean(url && apiKey)
	};
}

export function requireMaropostConfig(): MaropostConfig {
	const config = getMaropostConfig();

	if (!config.isConfigured) {
		const missing: string[] = [];
		if (!config.url) missing.push('MAROPOST_API_URL');
		if (!config.apiKey) missing.push('MAROPOST_API_KEY');

		throw new MaropostApiError(
			`Maropost API is not configured. Missing environment variables: ${missing.join(', ')}.`,
			{ action: 'config' }
		);
	}

	return config;
}

function toArray<T>(value: T | T[] | undefined): T[] {
	if (!value) return [];
	return Array.isArray(value) ? value : [value];
}

export function extractMaropostErrors(
	messages?: MaropostMessages | MaropostMessages[]
): MaropostMessageEntry[] {
	const entries: MaropostMessageEntry[] = [];

	for (const group of toArray(messages)) {
		for (const err of toArray(group.Error)) {
			entries.push(err);
		}
	}

	return entries;
}

export function extractMaropostWarnings(
	messages?: MaropostMessages | MaropostMessages[]
): MaropostMessageEntry[] {
	const entries: MaropostMessageEntry[] = [];

	for (const group of toArray(messages)) {
		for (const warning of toArray(group.Warning)) {
			entries.push(warning);
		}
	}

	return entries;
}

export function formatMaropostErrorMessage(
	action: string,
	details: MaropostMessageEntry[]
): string {
	const parts = details
		.map((entry) => {
			if (entry.Message && entry.Description && entry.Message !== entry.Description) {
				return `${entry.Message}: ${entry.Description}`;
			}
			return entry.Description || entry.Message || '';
		})
		.filter(Boolean);

	if (parts.length > 0) {
		return `Maropost ${action} failed: ${parts.join('; ')}`;
	}

	return `Maropost ${action} returned an error response.`;
}

const DEFAULT_MAROPOST_TIMEOUT_MS = 25_000;

export async function maropostRequest<
	TResponse extends MaropostBaseResponse = MaropostBaseResponse
>(
	action: string,
	payload: Record<string, unknown>,
	options: MaropostRequestOptions = {}
): Promise<TResponse> {
	const config = options.config ?? requireMaropostConfig();
	const fetchFn = options.fetch ?? fetch;

	const headers: Record<string, string> = {
		'Content-Type': 'application/json',
		Accept: 'application/json',
		'Netoapi-Action': action,
		'Netoapi-Key': config.apiKey
	};

	if (config.username) {
		headers['Netoapi-Username'] = config.username;
	}

	const signal =
		options.signal ??
		(typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
			? AbortSignal.timeout(DEFAULT_MAROPOST_TIMEOUT_MS)
			: undefined);

	let response: Response;
	try {
		response = await fetchFn(config.url, {
			method: 'POST',
			headers,
			body: JSON.stringify(payload),
			signal
		});
	} catch (err) {
		if (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
			throw new MaropostApiError(
				`Maropost ${action} timed out after ${DEFAULT_MAROPOST_TIMEOUT_MS / 1000}s.`,
				{ action, status: 504 }
			);
		}
		throw new MaropostApiError(
			`Maropost ${action} network error: ${err instanceof Error ? err.message : 'Unknown error'}`,
			{ action, status: 502 }
		);
	}

	const rawText = await response.text();
	let data: TResponse;

	try {
		data = JSON.parse(rawText) as TResponse;
	} catch {
		throw new MaropostApiError(
			`Maropost ${action} returned invalid JSON (HTTP ${response.status}).`,
			{
				action,
				status: response.status
			}
		);
	}

	if (!response.ok) {
		const errorDetails = extractMaropostErrors(data.Messages);
		const details =
			errorDetails.length > 0 ? errorDetails : extractMaropostWarnings(data.Messages);
		throw new MaropostApiError(
			details.length > 0
				? formatMaropostErrorMessage(action, details)
				: `Maropost ${action} failed with HTTP ${response.status}.`,
			{
				action,
				status: response.status,
				ack: data.Ack,
				details
			}
		);
	}

	if (data.Ack === 'Error') {
		const errorDetails = extractMaropostErrors(data.Messages);
		const details =
			errorDetails.length > 0 ? errorDetails : extractMaropostWarnings(data.Messages);
		throw new MaropostApiError(formatMaropostErrorMessage(action, details), {
			action,
			status: response.status,
			ack: data.Ack,
			details
		});
	}

	return data;
}

export async function getMaropostItems(
	filter: MaropostGetItemFilter,
	options: MaropostRequestOptions = {}
): Promise<MaropostGetItemResponse> {
	const response = await maropostRequest<
		MaropostBaseResponse & { Item?: MaropostItem | MaropostItem[] }
	>('GetItem', { Filter: filter }, options);

	return {
		...response,
		Item: toArray(response.Item)
	};
}

export async function getMaropostCustomers(
	filter: MaropostGetCustomerFilter,
	options: MaropostRequestOptions = {}
): Promise<MaropostGetCustomerResponse> {
	const response = await maropostRequest<
		MaropostBaseResponse & { Customer?: MaropostCustomerRecord | MaropostCustomerRecord[] }
	>('GetCustomer', { Filter: filter }, options);

	return {
		...response,
		Customer: toArray(response.Customer)
	};
}

async function mutateMaropostCustomer(
	action: 'AddCustomer' | 'UpdateCustomer',
	customer: MaropostCustomerMutationInput | MaropostCustomerMutationInput[],
	options: MaropostRequestOptions = {}
): Promise<MaropostCustomerMutationResponse> {
	const response = await maropostRequest<
		MaropostBaseResponse & {
			Customer?: Array<{ Username?: string }> | { Username?: string };
		}
	>(action, { Customer: toArray(customer) }, options);

	const customers = toArray(response.Customer);
	const warnings = extractMaropostWarnings(response.Messages);

	if (customers.length === 0 && (response.Ack === 'Warning' || warnings.length > 0)) {
		throw new MaropostApiError(formatMaropostErrorMessage(action, warnings), {
			action,
			ack: response.Ack,
			details: warnings
		});
	}

	return {
		...response,
		Customer: customers,
		Warnings: warnings
	};
}

export async function addMaropostCustomer(
	customer: MaropostCustomerMutationInput | MaropostCustomerMutationInput[],
	options: MaropostRequestOptions = {}
): Promise<MaropostCustomerMutationResponse> {
	return mutateMaropostCustomer('AddCustomer', customer, options);
}

export async function updateMaropostCustomer(
	customer: MaropostCustomerMutationInput | MaropostCustomerMutationInput[],
	options: MaropostRequestOptions = {}
): Promise<MaropostCustomerMutationResponse> {
	return mutateMaropostCustomer('UpdateCustomer', customer, options);
}

export async function getMaropostSuppliers(
	filter: MaropostGetSupplierFilter,
	options: MaropostRequestOptions = {}
): Promise<MaropostGetSupplierResponse> {
	const response = await maropostRequest<
		MaropostBaseResponse & { Supplier?: MaropostSupplierRecord | MaropostSupplierRecord[] }
	>('GetSupplier', { Filter: filter }, options);

	return {
		...response,
		Supplier: toArray(response.Supplier)
	};
}

export async function getMaropostContent(
	filter: MaropostGetContentFilter,
	options: MaropostRequestOptions = {}
): Promise<MaropostGetContentResponse> {
	const response = await maropostRequest<
		MaropostBaseResponse & { Content?: MaropostContentRecord | MaropostContentRecord[] }
	>('GetContent', { Filter: filter }, options);

	return {
		...response,
		Content: toArray(response.Content)
	};
}

export async function addMaropostItem(
	item: MaropostAddItemInput | MaropostAddItemInput[],
	options: MaropostRequestOptions = {}
): Promise<MaropostAddItemResponse> {
	const response = await maropostRequest<
		MaropostBaseResponse & {
			Item?:
				| Array<{ SKU?: string; InventoryID?: string | number }>
				| { SKU?: string; InventoryID?: string | number };
		}
	>('AddItem', { Item: toArray(item) }, options);

	return {
		...response,
		Item: toArray(response.Item),
		Warnings: extractMaropostWarnings(response.Messages)
	};
}

export async function addMaropostOrder(
	order: MaropostAddOrderInput | MaropostAddOrderInput[],
	options: MaropostRequestOptions = {}
): Promise<MaropostAddOrderResponse> {
	const response = await maropostRequest<
		MaropostBaseResponse & {
			Order?: Array<{ OrderID?: string }> | { OrderID?: string };
		}
	>('AddOrder', { Order: toArray(order) }, options);

	return {
		...response,
		Order: toArray(response.Order),
		Warnings: extractMaropostWarnings(response.Messages),
		Errors: extractMaropostErrors(response.Messages)
	};
}

export async function getMaropostOrders(
	filter: MaropostGetOrderFilter,
	options: MaropostRequestOptions = {}
): Promise<MaropostGetOrderResponse> {
	const response = await maropostRequest<
		MaropostBaseResponse & {
			Order?: MaropostGetOrderRecord | MaropostGetOrderRecord[];
		}
	>('GetOrder', { Filter: filter }, options);

	return {
		...response,
		Order: toArray(response.Order).map((record) => ({
			...record,
			OrderLine: toArray(record.OrderLine),
			OrderPayment: toArray(record.OrderPayment)
		}))
	};
}

export async function updateMaropostOrder(
	order: MaropostUpdateOrderInput | MaropostUpdateOrderInput[],
	options: MaropostRequestOptions = {}
): Promise<MaropostUpdateOrderResponse> {
	const response = await maropostRequest<
		MaropostBaseResponse & {
			Order?: Array<{ OrderID?: string }> | { OrderID?: string };
		}
	>('UpdateOrder', { Order: toArray(order) }, options);

	return {
		...response,
		Order: toArray(response.Order),
		Warnings: extractMaropostWarnings(response.Messages),
		Errors: extractMaropostErrors(response.Messages)
	};
}
