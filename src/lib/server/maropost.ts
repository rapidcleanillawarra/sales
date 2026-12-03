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
	RRP?: string;
	IsActive?: string;
	TaxFreeItem?: string | boolean;
	Approved?: string;
	Visible?: string;
	DateAdded?: string;
	DateUpdated?: string;
	Images?: MaropostItemImage[] | MaropostItemImage;
	WarehouseQuantity?: unknown;
	[key: string]: unknown;
}

export interface MaropostGetItemResponse extends MaropostBaseResponse {
	Item: MaropostItem[];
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

function formatMaropostErrorMessage(action: string, details: MaropostMessageEntry[]): string {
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
		const details = extractMaropostErrors(data.Messages);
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
		const details = extractMaropostErrors(data.Messages);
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
