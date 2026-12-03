import {
	CUSTOMER_FIELD_LIMITS,
	DOCUMENT_TEMPLATE_OPTIONS,
	INVOICE_TERMS_OPTIONS,
	USER_GROUP_OPTIONS,
	type CustomerFormValues,
	type ShippingAddressDraft
} from './constants.ts';

export interface ValidatedShippingAddress {
	id: number | null;
	clientKey: string;
	title: string;
	contact_name: string;
	street_address: string | null;
	street_address_2: string | null;
	suburb_city: string | null;
	state: string | null;
	postal_code: string | null;
	country: string;
	phone: string | null;
	fax: string | null;
	status: 'active' | 'inactive';
}

export interface ValidatedCustomerPayload {
	username: string;
	password: string | null;
	company: string | null;
	first_name: string | null;
	middle_name: string | null;
	last_name: string | null;
	email: string;
	secondary_emails: string | null;
	phone: string | null;
	fax: string | null;
	abn_acn: string | null;
	user_group: string;
	account_manager_id: string | null;
	internal_note: string | null;
	billing_street_address: string | null;
	billing_street_address_2: string | null;
	billing_country: string;
	billing_postal_code: string | null;
	billing_suburb_city: string | null;
	billing_state: string | null;
	default_document_template: string;
	default_invoice_terms: string;
	default_discount_percentage: number;
	defaultShippingAddressKey: string;
	shippingAddresses: ValidatedShippingAddress[];
}

export type CustomerValidationResult =
	| {
			ok: true;
			data: ValidatedCustomerPayload;
			values: CustomerFormValues;
	  }
	| {
			ok: false;
			error: string;
			fieldErrors: Record<string, string>;
			values: CustomerFormValues;
	  };

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function readString(formData: FormData, key: string): string {
	const raw = formData.get(key);
	return typeof raw === 'string' ? raw.trim() : '';
}

function readRawString(formData: FormData, key: string): string {
	const raw = formData.get(key);
	return typeof raw === 'string' ? raw : '';
}

function nullIfEmpty(value: string): string | null {
	return value.length > 0 ? value : null;
}

function checkMaxLength(
	fieldErrors: Record<string, string>,
	field: string,
	value: string,
	max: number,
	label: string
): void {
	if (value.length > max) {
		fieldErrors[field] = `${label} must be ${max} characters or fewer.`;
	}
}

export function parseAndValidateCustomerForm(
	formData: FormData,
	options?: { maxUsernameLength?: number }
): CustomerValidationResult {
	const maxUsernameLength = options?.maxUsernameLength ?? CUSTOMER_FIELD_LIMITS.username;
	const fieldErrors: Record<string, string> = {};

	const username = readString(formData, 'username');
	const password = readRawString(formData, 'password');
	const company = readString(formData, 'company');
	const first_name = readString(formData, 'first_name');
	const middle_name = readString(formData, 'middle_name');
	const last_name = readString(formData, 'last_name');
	const email = readString(formData, 'email');
	const secondary_emails = readString(formData, 'secondary_emails');
	const phone = readString(formData, 'phone');
	const fax = readString(formData, 'fax');
	const abn_acn = readString(formData, 'abn_acn');
	const user_group = readString(formData, 'user_group') || USER_GROUP_OPTIONS[0];
	const account_manager_id = readString(formData, 'account_manager_id');
	const internal_note = readRawString(formData, 'internal_note').trim();
	const billing_street_address = readString(formData, 'billing_street_address');
	const billing_street_address_2 = readString(formData, 'billing_street_address_2');
	const billing_country = readString(formData, 'billing_country') || 'Australia';
	const billing_postal_code = readString(formData, 'billing_postal_code');
	const billing_suburb_city = readString(formData, 'billing_suburb_city');
	const billing_state = readString(formData, 'billing_state');
	const default_document_template =
		readString(formData, 'default_document_template') || DOCUMENT_TEMPLATE_OPTIONS[0];
	const default_invoice_terms =
		readString(formData, 'default_invoice_terms') || INVOICE_TERMS_OPTIONS[0];
	const discountRaw = readString(formData, 'default_discount_percentage') || '0.00';
	const defaultShippingAddressKey = readString(formData, 'defaultShippingAddressKey');
	const shippingAddressesRaw = readRawString(formData, 'shippingAddressesJson');

	let parsedShippingAddresses: ShippingAddressDraft[] = [];
	if (shippingAddressesRaw.trim().length > 0) {
		try {
			const parsed = JSON.parse(shippingAddressesRaw);
			if (!Array.isArray(parsed)) {
				fieldErrors.shippingAddresses = 'Shipping addresses payload must be a list.';
			} else {
				parsedShippingAddresses = parsed.map((item, index) => {
					const obj = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
					const rawId = obj.id;
					const parsedId =
						typeof rawId === 'number' && Number.isInteger(rawId) && rawId > 0 ? rawId : null;
					const status = obj.status === 'inactive' ? 'inactive' : 'active';
					return {
						clientKey:
							typeof obj.clientKey === 'string' && obj.clientKey.trim().length > 0
								? obj.clientKey.trim()
								: `addr-${index + 1}`,
						id: parsedId,
						title: typeof obj.title === 'string' ? obj.title.trim() : '',
						contact_name: typeof obj.contact_name === 'string' ? obj.contact_name.trim() : '',
						street_address: typeof obj.street_address === 'string' ? obj.street_address.trim() : '',
						street_address_2:
							typeof obj.street_address_2 === 'string' ? obj.street_address_2.trim() : '',
						suburb_city: typeof obj.suburb_city === 'string' ? obj.suburb_city.trim() : '',
						state: typeof obj.state === 'string' ? obj.state.trim() : '',
						postal_code: typeof obj.postal_code === 'string' ? obj.postal_code.trim() : '',
						country:
							typeof obj.country === 'string' && obj.country.trim().length > 0
								? obj.country.trim()
								: 'Australia',
						phone: typeof obj.phone === 'string' ? obj.phone.trim() : '',
						fax: typeof obj.fax === 'string' ? obj.fax.trim() : '',
						status
					};
				});
			}
		} catch {
			fieldErrors.shippingAddresses = 'Invalid shipping addresses data submitted.';
		}
	}

	const values: CustomerFormValues = {
		username,
		password: '',
		company,
		first_name,
		middle_name,
		last_name,
		email,
		secondary_emails,
		phone,
		fax,
		abn_acn,
		user_group,
		account_manager_id,
		internal_note,
		billing_street_address,
		billing_street_address_2,
		billing_country,
		billing_postal_code,
		billing_suburb_city,
		billing_state,
		default_document_template,
		default_invoice_terms,
		default_discount_percentage: discountRaw,
		defaultShippingAddressKey,
		shippingAddresses: parsedShippingAddresses
	};

	if (!username) {
		fieldErrors.username = 'Username is required.';
	} else if (/\s/.test(username)) {
		fieldErrors.username = 'Username cannot contain spaces.';
	} else {
		checkMaxLength(fieldErrors, 'username', username, maxUsernameLength, 'Username');
	}

	if (password.length > CUSTOMER_FIELD_LIMITS.password) {
		fieldErrors.password = `Password must be ${CUSTOMER_FIELD_LIMITS.password} characters or fewer.`;
	}

	if (!company && !first_name) {
		fieldErrors.company = 'Enter a Company name or a First Name.';
	}

	checkMaxLength(fieldErrors, 'company', company, CUSTOMER_FIELD_LIMITS.company, 'Company');
	checkMaxLength(
		fieldErrors,
		'first_name',
		first_name,
		CUSTOMER_FIELD_LIMITS.first_name,
		'First Name'
	);
	checkMaxLength(
		fieldErrors,
		'middle_name',
		middle_name,
		CUSTOMER_FIELD_LIMITS.middle_name,
		'Middle Name'
	);
	checkMaxLength(fieldErrors, 'last_name', last_name, CUSTOMER_FIELD_LIMITS.last_name, 'Last Name');

	if (!email) {
		fieldErrors.email = 'E-mail Address is required.';
	} else if (!EMAIL_PATTERN.test(email)) {
		fieldErrors.email = 'Enter a valid E-mail Address.';
	} else {
		checkMaxLength(fieldErrors, 'email', email, CUSTOMER_FIELD_LIMITS.email, 'E-mail Address');
	}

	let normalizedSecondaryEmails = '';
	if (secondary_emails) {
		checkMaxLength(
			fieldErrors,
			'secondary_emails',
			secondary_emails,
			CUSTOMER_FIELD_LIMITS.secondary_emails,
			'Secondary E-mail(s)'
		);
		const parts = secondary_emails
			.split(/[,;]+/)
			.map((part) => part.trim())
			.filter(Boolean);
		const invalidEmail = parts.find((part) => !EMAIL_PATTERN.test(part));
		if (invalidEmail) {
			fieldErrors.secondary_emails = `Invalid secondary e-mail address: "${invalidEmail}".`;
		} else {
			normalizedSecondaryEmails = parts.join(', ');
			values.secondary_emails = normalizedSecondaryEmails;
		}
	}

	checkMaxLength(fieldErrors, 'phone', phone, CUSTOMER_FIELD_LIMITS.phone, 'Phone');
	checkMaxLength(fieldErrors, 'fax', fax, CUSTOMER_FIELD_LIMITS.fax, 'Fax');
	checkMaxLength(fieldErrors, 'abn_acn', abn_acn, CUSTOMER_FIELD_LIMITS.abn_acn, 'ABN / ACN');
	checkMaxLength(
		fieldErrors,
		'billing_street_address',
		billing_street_address,
		CUSTOMER_FIELD_LIMITS.billing_street_address,
		'Billing Street Address'
	);
	checkMaxLength(
		fieldErrors,
		'billing_street_address_2',
		billing_street_address_2,
		CUSTOMER_FIELD_LIMITS.billing_street_address_2,
		'Street Address 2'
	);
	checkMaxLength(
		fieldErrors,
		'billing_postal_code',
		billing_postal_code,
		CUSTOMER_FIELD_LIMITS.billing_postal_code,
		'Postal Code'
	);
	checkMaxLength(
		fieldErrors,
		'billing_suburb_city',
		billing_suburb_city,
		CUSTOMER_FIELD_LIMITS.billing_suburb_city,
		'Suburb / City'
	);
	checkMaxLength(
		fieldErrors,
		'billing_state',
		billing_state,
		CUSTOMER_FIELD_LIMITS.billing_state,
		'State'
	);

	if (account_manager_id && !UUID_PATTERN.test(account_manager_id)) {
		fieldErrors.account_manager_id = 'Invalid Account Manager selected.';
	}

	const discountNum = Number(discountRaw);
	if (Number.isNaN(discountNum) || !Number.isFinite(discountNum) || discountNum < 0 || discountNum > 100) {
		fieldErrors.default_discount_percentage = 'Discount percentage must be between 0.00 and 100.00.';
	}

	const seenClientKeys = new Set<string>();
	for (let i = 0; i < parsedShippingAddresses.length; i++) {
		const addr = parsedShippingAddresses[i];
		if (seenClientKeys.has(addr.clientKey)) {
			fieldErrors.shippingAddresses = 'Duplicate shipping address keys submitted.';
			break;
		}
		seenClientKeys.add(addr.clientKey);

		if (!addr.title) {
			fieldErrors.shippingAddresses = `Shipping address #${i + 1} requires a Shipping Address Title.`;
			break;
		}
		if (addr.title.length > CUSTOMER_FIELD_LIMITS.shipping_title) {
			fieldErrors.shippingAddresses = `Shipping address #${i + 1} title exceeds ${CUSTOMER_FIELD_LIMITS.shipping_title} characters.`;
			break;
		}
		if (!addr.contact_name) {
			fieldErrors.shippingAddresses = `Shipping address #${i + 1} requires a Name.`;
			break;
		}
		if (addr.contact_name.length > CUSTOMER_FIELD_LIMITS.shipping_contact_name) {
			fieldErrors.shippingAddresses = `Shipping address #${i + 1} name exceeds ${CUSTOMER_FIELD_LIMITS.shipping_contact_name} characters.`;
			break;
		}
		if (
			addr.street_address.length > CUSTOMER_FIELD_LIMITS.shipping_street_address ||
			addr.street_address_2.length > CUSTOMER_FIELD_LIMITS.shipping_street_address_2 ||
			addr.suburb_city.length > CUSTOMER_FIELD_LIMITS.shipping_suburb_city ||
			addr.state.length > CUSTOMER_FIELD_LIMITS.shipping_state ||
			addr.postal_code.length > CUSTOMER_FIELD_LIMITS.shipping_postal_code ||
			addr.phone.length > CUSTOMER_FIELD_LIMITS.shipping_phone ||
			addr.fax.length > CUSTOMER_FIELD_LIMITS.shipping_fax
		) {
			fieldErrors.shippingAddresses = `Shipping address #${i + 1} has a field exceeding its maximum character limit.`;
			break;
		}
	}

	if (defaultShippingAddressKey && !seenClientKeys.has(defaultShippingAddressKey)) {
		fieldErrors.defaultShippingAddressKey = 'Selected default shipping address was not found in the address list.';
	}

	if (Object.keys(fieldErrors).length > 0) {
		const firstError = Object.values(fieldErrors)[0] ?? 'Please check the highlighted fields.';
		return {
			ok: false,
			error: firstError,
			fieldErrors,
			values
		};
	}

	const roundedDiscount = Math.round(discountNum * 100) / 100;
	values.default_discount_percentage = roundedDiscount.toFixed(2);

	return {
		ok: true,
		values,
		data: {
			username,
			password: password.length > 0 ? password : null,
			company: nullIfEmpty(company),
			first_name: nullIfEmpty(first_name),
			middle_name: nullIfEmpty(middle_name),
			last_name: nullIfEmpty(last_name),
			email,
			secondary_emails: nullIfEmpty(normalizedSecondaryEmails),
			phone: nullIfEmpty(phone),
			fax: nullIfEmpty(fax),
			abn_acn: nullIfEmpty(abn_acn),
			user_group,
			account_manager_id: nullIfEmpty(account_manager_id),
			internal_note: nullIfEmpty(internal_note),
			billing_street_address: nullIfEmpty(billing_street_address),
			billing_street_address_2: nullIfEmpty(billing_street_address_2),
			billing_country,
			billing_postal_code: nullIfEmpty(billing_postal_code),
			billing_suburb_city: nullIfEmpty(billing_suburb_city),
			billing_state: nullIfEmpty(billing_state),
			default_document_template,
			default_invoice_terms,
			default_discount_percentage: roundedDiscount,
			defaultShippingAddressKey,
			shippingAddresses: parsedShippingAddresses.map((addr) => ({
				id: addr.id,
				clientKey: addr.clientKey,
				title: addr.title,
				contact_name: addr.contact_name,
				street_address: nullIfEmpty(addr.street_address),
				street_address_2: nullIfEmpty(addr.street_address_2),
				suburb_city: nullIfEmpty(addr.suburb_city),
				state: nullIfEmpty(addr.state),
				postal_code: nullIfEmpty(addr.postal_code),
				country: addr.country,
				phone: nullIfEmpty(addr.phone),
				fax: nullIfEmpty(addr.fax),
				status: addr.status
			}))
		}
	};
}
