export interface CustomerAvailabilityMatch {
	source: 'maropost' | 'local';
	localCustomerId: number | null;
	maropostId: string | null;
	username: string;
	email: string | null;
	displayName: string;
	active: boolean;
}

export interface CustomerFieldAvailability {
	value: string;
	existsInMaropost: boolean;
	existsLocally: boolean;
	maropostMatches: CustomerAvailabilityMatch[];
	localMatches: CustomerAvailabilityMatch[];
	maropostError: string | null;
}

export interface CustomerAvailabilityResult {
	isMaropostConfigured: boolean;
	username: CustomerFieldAvailability | null;
	email: CustomerFieldAvailability | null;
}

export function combineAvailabilityMatches(
	result: CustomerFieldAvailability
): CustomerAvailabilityMatch[] {
	const combined: CustomerAvailabilityMatch[] = [...result.maropostMatches];
	const seenUsernames = new Set(combined.map((m) => m.username.toLowerCase()));
	for (const localMatch of result.localMatches) {
		if (!seenUsernames.has(localMatch.username.toLowerCase())) {
			combined.push(localMatch);
			seenUsernames.add(localMatch.username.toLowerCase());
		}
	}
	return combined;
}

export function formatUsernameConflictError(
	availability: CustomerFieldAvailability | null
): { error: string; fieldError: string } | null {
	if (!availability) {
		return null;
	}

	if (availability.existsInMaropost && availability.existsLocally) {
		return {
			error: 'A customer with this username already exists in Maropost and locally.',
			fieldError:
				'This username already exists in Maropost and locally. Choose or generate another username.'
		};
	}

	if (availability.existsInMaropost) {
		return {
			error: 'A customer with this username already exists in Maropost.',
			fieldError: 'This username already exists in Maropost. Choose or generate another username.'
		};
	}

	if (availability.existsLocally) {
		return {
			error: 'A customer with this username already exists.',
			fieldError: 'This username is already in use locally. Choose or generate another username.'
		};
	}

	return null;
}
