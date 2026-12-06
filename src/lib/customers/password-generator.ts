import { MAROPOST_USERNAME_MAX_LENGTH } from './constants.ts';

const UPPERCASE = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const LOWERCASE = 'abcdefghijkmnopqrstuvwxyz';
const DIGITS = '23456789';
const SYMBOLS = '!@#$%&*_-+=';
const PASSWORD_ALL = UPPERCASE + LOWERCASE + DIGITS + SYMBOLS;

const USERNAME_CHARS = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';

const ALPHANUMERIC_UPPERCASE = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const ALPHANUMERIC_LOWERCASE = 'abcdefghijklmnopqrstuvwxyz';
const ALPHANUMERIC_DIGITS = '0123456789';

function randomInt(maxExclusive: number): number {
	const array = new Uint32Array(1);
	const limit = Math.floor(0x100000000 / maxExclusive) * maxExclusive;
	let value: number;
	do {
		crypto.getRandomValues(array);
		value = array[0];
	} while (value >= limit);
	return value % maxExclusive;
}

function pickRandomChar(charset: string): string {
	return charset[randomInt(charset.length)];
}

export function generateRandomPassword(length = 16): string {
	const targetLength = Math.max(8, length);
	const chars = [
		pickRandomChar(UPPERCASE),
		pickRandomChar(LOWERCASE),
		pickRandomChar(DIGITS),
		pickRandomChar(SYMBOLS)
	];

	while (chars.length < targetLength) {
		chars.push(pickRandomChar(PASSWORD_ALL));
	}

	// Fisher-Yates shuffle using Web Crypto
	for (let i = chars.length - 1; i > 0; i--) {
		const j = randomInt(i + 1);
		[chars[i], chars[j]] = [chars[j], chars[i]];
	}

	return chars.join('');
}

export function generateCustomerPassword(): string {
	const chars = [
		pickRandomChar(ALPHANUMERIC_UPPERCASE),
		pickRandomChar(ALPHANUMERIC_UPPERCASE),
		pickRandomChar(ALPHANUMERIC_LOWERCASE),
		pickRandomChar(ALPHANUMERIC_LOWERCASE),
		pickRandomChar(ALPHANUMERIC_LOWERCASE),
		pickRandomChar(ALPHANUMERIC_LOWERCASE),
		pickRandomChar(ALPHANUMERIC_DIGITS),
		pickRandomChar(ALPHANUMERIC_DIGITS)
	];

	for (let i = chars.length - 1; i > 0; i--) {
		const j = randomInt(i + 1);
		[chars[i], chars[j]] = [chars[j], chars[i]];
	}

	return chars.join('');
}

export function generateRandomDigits(length = 4): string {
	const targetLength = Math.max(1, length);
	let result = '';
	for (let i = 0; i < targetLength; i++) {
		result += pickRandomChar(ALPHANUMERIC_DIGITS);
	}
	return result;
}

export function buildNameBasedUsername(
	firstName: string,
	lastName: string,
	suffix?: string,
	maxLength = MAROPOST_USERNAME_MAX_LENGTH
): string {
	const normalizePart = (value: string) =>
		value
			.normalize('NFKD')
			.replace(/[\u0300-\u036f]/g, '')
			.toLowerCase()
			.replace(/[^a-z0-9]/g, '');

	const base = `${normalizePart(firstName).slice(0, 3)}${normalizePart(lastName).slice(0, 3)}`;
	if (!base) return '';

	const digitSuffix =
		(suffix ?? generateRandomDigits(4)).replace(/[^0-9]/g, '') || generateRandomDigits(4);
	const maxBaseLength = Math.max(1, maxLength - digitSuffix.length);
	return `${base.slice(0, maxBaseLength)}${digitSuffix}`;
}

export function generateRandomUsername(length = 15): string {
	const targetLength = Math.max(6, length);
	let result = '';
	for (let i = 0; i < targetLength; i++) {
		result += pickRandomChar(USERNAME_CHARS);
	}
	return result;
}
