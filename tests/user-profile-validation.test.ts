import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
	USER_PROFILE_FIELD_LIMITS,
	validateUserProfileFields
} from '../src/lib/users/profile-validation.ts';

describe('validateUserProfileFields', () => {
	it('trims values and converts blank strings to null', () => {
		const res = validateUserProfileFields({
			fullName: '  Jane Doe  ',
			position: '  ',
			contactNumber: '   '
		});
		assert.equal(res.ok, true);
		if (!res.ok) return;

		assert.deepEqual(res.values, {
			fullName: 'Jane Doe',
			position: null,
			contactNumber: null
		});
	});

	it('accepts valid Australian, international, and extension contact numbers', () => {
		for (const contactNumber of [
			'0412 345 678',
			'(02) 4200 0000',
			'+61 412 345 678',
			'02 4200 0000 ext 12',
			'02-4200-0000 x45'
		]) {
			const res = validateUserProfileFields({
				fullName: 'Alex Smith',
				position: 'Sales Manager',
				contactNumber
			});
			assert.equal(res.ok, true, `Expected "${contactNumber}" to be valid`);
		}
	});

	it('rejects invalid contact numbers without digits or with disallowed characters', () => {
		for (const contactNumber of ['abc', '---', '0412345678 <script>', 'call me at 0412']) {
			const res = validateUserProfileFields({ contactNumber });
			assert.equal(res.ok, false, `Expected "${contactNumber}" to fail`);
			if (!res.ok) {
				assert.match(res.error, /valid contact number/);
			}
		}
	});

	it('rejects fields exceeding maximum lengths', () => {
		const longName = validateUserProfileFields({
			fullName: 'A'.repeat(USER_PROFILE_FIELD_LIMITS.fullName + 1)
		});
		assert.equal(longName.ok, false);

		const longPosition = validateUserProfileFields({
			position: 'B'.repeat(USER_PROFILE_FIELD_LIMITS.position + 1)
		});
		assert.equal(longPosition.ok, false);

		const longContact = validateUserProfileFields({
			contactNumber: '1'.repeat(USER_PROFILE_FIELD_LIMITS.contactNumber + 1)
		});
		assert.equal(longContact.ok, false);
	});
});
