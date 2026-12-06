import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
	combineAvailabilityMatches,
	formatUsernameConflictError,
	type CustomerAvailabilityMatch,
	type CustomerFieldAvailability
} from '../src/lib/customers/availability.ts';

function makeAvailability(
	overrides: Partial<CustomerFieldAvailability> = {}
): CustomerFieldAvailability {
	return {
		value: 'jandoe1234',
		existsInMaropost: false,
		existsLocally: false,
		maropostMatches: [],
		localMatches: [],
		maropostError: null,
		...overrides
	};
}

function makeMatch(
	overrides: Partial<CustomerAvailabilityMatch> = {}
): CustomerAvailabilityMatch {
	return {
		source: 'maropost',
		localCustomerId: null,
		maropostId: '1001',
		username: 'jandoe1234',
		email: 'jan@example.com',
		displayName: 'Jan Doe',
		active: true,
		...overrides
	};
}

describe('formatUsernameConflictError', () => {
	it('returns null for null input or when username does not exist in Maropost or locally', () => {
		assert.equal(formatUsernameConflictError(null), null);
		assert.equal(formatUsernameConflictError(makeAvailability()), null);
	});

	it('returns combined conflict message when username exists in both Maropost and locally', () => {
		const conflict = formatUsernameConflictError(
			makeAvailability({
				existsInMaropost: true,
				existsLocally: true
			})
		);

		assert.deepEqual(conflict, {
			error: 'A customer with this username already exists in Maropost and locally.',
			fieldError:
				'This username already exists in Maropost and locally. Choose or generate another username.'
		});
	});

	it('returns Maropost conflict message when username exists only in Maropost', () => {
		const conflict = formatUsernameConflictError(
			makeAvailability({
				existsInMaropost: true,
				existsLocally: false
			})
		);

		assert.deepEqual(conflict, {
			error: 'A customer with this username already exists in Maropost.',
			fieldError:
				'This username already exists in Maropost. Choose or generate another username.'
		});
	});

	it('returns local conflict message when username exists only locally', () => {
		const conflict = formatUsernameConflictError(
			makeAvailability({
				existsInMaropost: false,
				existsLocally: true
			})
		);

		assert.deepEqual(conflict, {
			error: 'A customer with this username already exists.',
			fieldError: 'This username is already in use locally. Choose or generate another username.'
		});
	});

	it('fails open when maropostError is present and existsLocally is false, but still blocks local conflicts', () => {
		assert.equal(
			formatUsernameConflictError(
				makeAvailability({
					existsInMaropost: false,
					existsLocally: false,
					maropostError: 'Maropost GetCustomer timed out'
				})
			),
			null
		);

		assert.deepEqual(
			formatUsernameConflictError(
				makeAvailability({
					existsInMaropost: false,
					existsLocally: true,
					maropostError: 'Maropost GetCustomer timed out'
				})
			),
			{
				error: 'A customer with this username already exists.',
				fieldError:
					'This username is already in use locally. Choose or generate another username.'
			}
		);
	});
});

describe('combineAvailabilityMatches', () => {
	it('deduplicates matches case-insensitively by username while preferring Maropost matches', () => {
		const maropostMatch = makeMatch({
			source: 'maropost',
			username: 'JanDoe1234',
			maropostId: 'MP-42',
			localCustomerId: 7,
			displayName: 'Maropost Jan'
		});
		const duplicateLocalMatch = makeMatch({
			source: 'local',
			username: 'jandoe1234',
			maropostId: null,
			localCustomerId: 7,
			displayName: 'Local Jan'
		});
		const uniqueLocalMatch = makeMatch({
			source: 'local',
			username: 'otheruser',
			maropostId: null,
			localCustomerId: 12,
			displayName: 'Other User'
		});

		const combined = combineAvailabilityMatches(
			makeAvailability({
				existsInMaropost: true,
				existsLocally: true,
				maropostMatches: [maropostMatch],
				localMatches: [duplicateLocalMatch, uniqueLocalMatch]
			})
		);

		assert.deepEqual(combined, [maropostMatch, uniqueLocalMatch]);
	});
});
