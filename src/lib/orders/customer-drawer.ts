import { MAROPOST_USERNAME_MAX_LENGTH } from '#lib/customers/constants.ts';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const CUSTOMER_ADDRESS_EXACT_KEYS = new Set([
	'sales_channel',
	'order_type',
	'doc_template',
	'purchase_order_number',
	'date_required',
	'tax_reference',
	'customer_id',
	'shipping_address_id',
	'save_to_account',
	'save_to_address_book',
	'create_new_customer'
]);

export interface RequiredCustomerAddressFieldsInput {
	creatingNewCustomer: boolean;
	newCustomerUsername: string;
	newCustomerPassword: string;
	billingFirstName: string;
	billingLastName: string;
	billingPhone: string;
	billingEmail: string;
	shippingFirstName: string;
	shippingLastName: string;
	shippingPhone: string;
}

const NON_DRAWER_SHIPPING_KEYS = new Set(['shipping_option', 'shipping_cost']);

export function isCustomerOrAddressFieldKey(key: string): boolean {
	if (!key) return false;
	return (
		key.startsWith('billing_') ||
		(key.startsWith('shipping_') && !NON_DRAWER_SHIPPING_KEYS.has(key)) ||
		key.startsWith('new_customer_') ||
		CUSTOMER_ADDRESS_EXACT_KEYS.has(key)
	);
}

export function countCustomerAddressFieldErrors(
	fieldErrors: Record<string, string> | null | undefined
): number {
	if (!fieldErrors) return 0;
	let count = 0;
	for (const [key, message] of Object.entries(fieldErrors)) {
		if (isCustomerOrAddressFieldKey(key) && typeof message === 'string' && message.trim().length > 0) {
			count += 1;
		}
	}
	return count;
}

export function findMissingRequiredCustomerAddressFields(
	input: RequiredCustomerAddressFieldsInput
): string[] {
	const missing: string[] = [];

	if (input.creatingNewCustomer) {
		const trimmedUsername = input.newCustomerUsername.trim();
		if (
			!trimmedUsername ||
			/\s/.test(trimmedUsername) ||
			trimmedUsername.length > MAROPOST_USERNAME_MAX_LENGTH
		) {
			missing.push('Username');
		}
		if (!input.newCustomerPassword) {
			missing.push('Password');
		}
	}

	if (!input.billingFirstName.trim()) {
		missing.push('Billing First Name');
	}
	if (!input.billingLastName.trim()) {
		missing.push('Billing Last Name');
	}
	if (!input.billingPhone.trim()) {
		missing.push('Billing Phone');
	}
	const trimmedEmail = input.billingEmail.trim();
	if (!trimmedEmail || !EMAIL_PATTERN.test(trimmedEmail)) {
		missing.push('Billing Email Address');
	}
	if (!input.shippingFirstName.trim()) {
		missing.push('Shipping First Name');
	}
	if (!input.shippingLastName.trim()) {
		missing.push('Shipping Last Name');
	}
	if (!input.shippingPhone.trim()) {
		missing.push('Shipping Phone');
	}

	return missing;
}
