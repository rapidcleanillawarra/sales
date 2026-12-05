import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { MAROPOST_USERNAME_MAX_LENGTH } from '../src/lib/customers/constants.ts';
import {
	buildNameBasedUsername,
	generateCustomerPassword,
	generateRandomDigits
} from '../src/lib/customers/password-generator.ts';

describe('generateCustomerPassword', () => {
	it('generates 8-character alphanumeric passwords with 2 uppercase, 4 lowercase, and 2 digits', () => {
		const samples: string[] = [];
		const digitPositions = new Set<number>();

		for (let i = 0; i < 200; i++) {
			const password = generateCustomerPassword();
			samples.push(password);

			assert.equal(password.length, 8);
			assert.match(password, /^[A-Za-z0-9]{8}$/);

			const upperMatches = password.match(/[A-Z]/g) ?? [];
			const lowerMatches = password.match(/[a-z]/g) ?? [];
			const digitMatches = password.match(/[0-9]/g) ?? [];

			assert.equal(upperMatches.length, 2);
			assert.equal(lowerMatches.length, 4);
			assert.equal(digitMatches.length, 2);

			for (let idx = 0; idx < password.length; idx++) {
				if (/[0-9]/.test(password[idx])) {
					digitPositions.add(idx);
				}
			}
		}

		assert.ok(new Set(samples).size > 1, 'Expected randomized password outputs');
		assert.ok(digitPositions.size > 1, 'Expected varied character-class positions across samples');
	});
});

describe('generateRandomDigits', () => {
	it('generates numeric strings of the requested length', () => {
		for (let i = 0; i < 50; i++) {
			const digits = generateRandomDigits(4);
			assert.match(digits, /^[0-9]{4}$/);
		}
		assert.match(generateRandomDigits(0), /^[0-9]{1}$/);
	});
});

describe('buildNameBasedUsername', () => {
	it('combines cleaned first and last name with the provided 4-digit suffix', () => {
		assert.equal(buildNameBasedUsername('Jane', 'Doe', '4821'), 'janedoe4821');
	});

	it('strips accents, spaces, hyphens, and punctuation', () => {
		assert.equal(
			buildNameBasedUsername('José-María', "O'Connor Smith", '0042'),
			'josemariaoconnorsmith0042'
		);
	});

	it('truncates long names so total length stays within Maropost max length while preserving suffix', () => {
		const username = buildNameBasedUsername('AlexanderMaximilian', 'BartholomewWellington', '9876');
		assert.equal(username.length, MAROPOST_USERNAME_MAX_LENGTH);
		assert.ok(username.endsWith('9876'));
		assert.match(username, /^[a-z0-9]+$/);
	});

	it('supports single-name inputs and returns empty string when both names are blank', () => {
		assert.equal(buildNameBasedUsername('Jane', '', '1234'), 'jane1234');
		assert.equal(buildNameBasedUsername('', 'Doe', '1234'), 'doe1234');
		assert.equal(buildNameBasedUsername('   ', '---', '1234'), '');
	});

	it('appends 4 random digits when suffix is omitted', () => {
		const username = buildNameBasedUsername('Jane', 'Doe');
		assert.match(username, /^janedoe[0-9]{4}$/);
	});
});
