import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildHybridProductSearchPlan } from '../src/lib/orders/product-search.ts';

describe('buildHybridProductSearchPlan', () => {
	it('returns an empty plan for blank or whitespace-only queries', () => {
		assert.deepEqual(buildHybridProductSearchPlan(''), {
			rawQuery: '',
			tsQuery: null,
			tokenGroups: [],
			fuzzyQuery: ''
		});
		assert.deepEqual(buildHybridProductSearchPlan('   \t  '), {
			rawQuery: '',
			tsQuery: null,
			tokenGroups: [],
			fuzzyQuery: ''
		});
	});

	it('splits multi-word out-of-order queries into prefix-enabled AND groups', () => {
		const plan = buildHybridProductSearchPlan('nitrile black gloves');
		assert.equal(plan.rawQuery, 'nitrile black gloves');
		assert.equal(plan.fuzzyQuery, 'nitrile black gloves');
		assert.equal(plan.tsQuery, 'nitrile:* & black:* & (gloves:* | glove:*)');
		assert.deepEqual(plan.tokenGroups, [['nitrile'], ['black'], ['gloves', 'glove']]);
	});

	it('expands AU/US spelling and cleaning phrase synonyms and normalizes fuzzyQuery to AU spelling', () => {
		const microfiber = buildHybridProductSearchPlan('microfiber pad');
		assert.equal(microfiber.fuzzyQuery, 'microfibre pad');
		assert.ok(microfiber.tokenGroups[0]?.includes('microfibre'));
		assert.ok(microfiber.tokenGroups[0]?.includes('microfiber'));
		assert.match(microfiber.tsQuery ?? '', /microfiber:\* \| microfibre:\*/);

		const garbageBag = buildHybridProductSearchPlan('garbage bag');
		assert.ok(garbageBag.tokenGroups.some((g) => g.includes('bin') && g.includes('garbage')));
		assert.ok(garbageBag.tokenGroups.some((g) => g.includes('liner') && g.includes('bag')));

		const vacBag = buildHybridProductSearchPlan('vacuum bag');
		assert.ok(vacBag.tokenGroups.some((g) => g.includes('vacbag') && g.includes('vacuum')));
	});

	it('normalizes spaced and compact numeric units bidirectionally', () => {
		const fiveLitre = buildHybridProductSearchPlan('5 litre cleaner');
		assert.ok(fiveLitre.tokenGroups.some((g) => g.includes('5l') && g.includes('5 litre')));
		assert.match(fiveLitre.tsQuery ?? '', /5l:\*/);

		const ml = buildHybridProductSearchPlan('500ml sanitizer');
		assert.equal(ml.fuzzyQuery, '500ml sanitiser');
		assert.ok(ml.tokenGroups.some((g) => g.includes('500ml')));
		assert.ok(ml.tokenGroups.some((g) => g.includes('sanitiser') && g.includes('sanitizer')));

		const cm = buildHybridProductSearchPlan('35 cm pad');
		assert.ok(cm.tokenGroups.some((g) => g.includes('35cm')));

		const pk = buildHybridProductSearchPlan('5 pack');
		assert.ok(pk.tokenGroups.some((g) => g.includes('5pk') && g.includes('5 pack')));
	});

	it('handles dotted/hyphenated SKUs and strips unsafe tsquery operators', () => {
		const skuPlan = buildHybridProductSearchPlan('2.111-013.0');
		assert.equal(skuPlan.rawQuery, '2.111-013.0');
		assert.equal(skuPlan.tsQuery, '(2:* & 111:* & 013:* & 0:*)');
		assert.doesNotMatch(skuPlan.tsQuery ?? '', /[!'\\<>]|:(?!\*)/);

		const unsafePlan = buildHybridProductSearchPlan('foo & (bar):* !baz\\');
		assert.equal(unsafePlan.tsQuery, 'foo:* & bar:* & baz:*');
		assert.doesNotMatch(unsafePlan.tsQuery ?? '', /[!'\\<>]|:(?!\*)/);
	});
});
