const UPPERCASE = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const LOWERCASE = 'abcdefghijkmnopqrstuvwxyz';
const DIGITS = '23456789';
const SYMBOLS = '!@#$%&*_-+=';
const PASSWORD_ALL = UPPERCASE + LOWERCASE + DIGITS + SYMBOLS;

const USERNAME_CHARS = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';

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

export function generateRandomUsername(length = 15): string {
	const targetLength = Math.max(6, length);
	let result = '';
	for (let i = 0; i < targetLength; i++) {
		result += pickRandomChar(USERNAME_CHARS);
	}
	return result;
}
