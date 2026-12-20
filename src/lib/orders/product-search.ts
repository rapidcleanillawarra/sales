export interface HybridProductSearchPlan {
	rawQuery: string;
	tsQuery: string | null;
	tokenGroups: string[][];
	fuzzyQuery: string;
}

const MAX_TOKEN_GROUPS = 8;

const US_TO_AU_SPELLING: ReadonlyArray<readonly [RegExp, string]> = [
	[/\bmicrofiber(s?)\b/gi, 'microfibre$1'],
	[/\bsanitizer(s?)\b/gi, 'sanitiser$1'],
	[/\bodor(s?)\b/gi, 'odour$1'],
	[/\bmold(s?|y)?\b/gi, 'mould$1'],
	[/\bcolor(s?|ed)?\b/gi, 'colour$1'],
	[/\bliter(s?)\b/gi, 'litre$1'],
	[/\bmeter(s?)\b/gi, 'metre$1'],
	[/\baluminum\b/gi, 'aluminium']
];

const SYNONYM_GROUPS: ReadonlyArray<readonly string[]> = [
	['microfibre', 'microfiber'],
	['sanitiser', 'sanitizer'],
	['disinfectant', 'disinfect'],
	['odour', 'odor'],
	['colour', 'color'],
	['mould', 'mold'],
	['litre', 'liter'],
	['metre', 'meter'],
	['aluminium', 'aluminum'],
	['vacuum', 'vac', 'vacbag'],
	['garbage', 'bin', 'trash', 'rubbish'],
	['bag', 'bags', 'liner', 'liners'],
	['detergent', 'dishwash', 'dishwashing'],
	['bleach', 'chlorine'],
	['degreaser', 'degreasing'],
	['polisher', 'buffer', 'burnisher'],
	['squeegee', 'wiper'],
	['cloth', 'wipe', 'rag'],
	['broom', 'sweeper'],
	['pack', 'pk', 'pkt'],
	['carton', 'ctn'],
	['hose', 'tube'],
	['cable', 'cord', 'lead', 'powercord'],
	['paper', 'tissue'],
	['glove', 'gloves']
];

const TOKEN_SYNONYM_MAP = new Map<string, readonly string[]>();
for (const group of SYNONYM_GROUPS) {
	for (const term of group) {
		TOKEN_SYNONYM_MAP.set(term, group);
	}
}

interface PhraseRewriteRule {
	pattern: RegExp;
	extraGroups: readonly (readonly string[])[];
}

const PHRASE_RULES: readonly PhraseRewriteRule[] = [
	{
		pattern: /\b(?:bin|garbage|trash|rubbish)\s+(?:liner|liners|bag|bags)\b/gi,
		extraGroups: [
			['bin', 'garbage', 'trash', 'rubbish'],
			['liner', 'bag']
		]
	},
	{
		pattern: /\btoilet\s+(?:paper|tissue|roll|rolls)\b/gi,
		extraGroups: [['toilet'], ['paper', 'tissue', 'roll']]
	},
	{
		pattern: /\b(?:paper|hand)\s+(?:towel|towels)\b/gi,
		extraGroups: [
			['paper', 'hand'],
			['towel']
		]
	},
	{
		pattern: /\b(?:vacuum\s+bags?|vac\s+bags?|vacbags?)\b/gi,
		extraGroups: [['vacbag', 'vac', 'vacuum']]
	},
	{
		pattern: /\bdish\s*(?:soap|liquid|wash|washing)\b/gi,
		extraGroups: [['detergent', 'dishwash', 'dishwashing']]
	}
];

const UNIT_ALIAS_MAP: Record<string, string> = {
	litre: 'l',
	litres: 'l',
	liter: 'l',
	liters: 'l',
	l: 'l',
	ml: 'ml',
	cm: 'cm',
	mm: 'mm',
	metre: 'm',
	metres: 'm',
	meter: 'm',
	meters: 'm',
	m: 'm',
	pack: 'pk',
	packs: 'pk',
	pk: 'pk',
	pkt: 'pk',
	kg: 'kg',
	g: 'g'
};

function sanitizeTsToken(raw: string): string {
	return raw
		.toLowerCase()
		.replace(/[&|!():*'\\<>]/g, ' ')
		.replace(/[^\p{L}\p{N}_-]+/gu, ' ')
		.trim();
}

function normalizeFuzzyQuery(raw: string): string {
	let result = raw.replace(/\s+/g, ' ').trim();
	for (const [pattern, replacement] of US_TO_AU_SPELLING) {
		result = result.replace(pattern, replacement);
	}
	return result;
}

function uniqueStrings(values: Iterable<string>): string[] {
	const seen = new Set<string>();
	const out: string[] = [];
	for (const value of values) {
		const cleaned = value.trim().toLowerCase();
		if (!cleaned || seen.has(cleaned)) continue;
		seen.add(cleaned);
		out.push(cleaned);
	}
	return out;
}

function expandTokenGroup(token: string): string[] {
	const lower = token.trim().toLowerCase();
	if (!lower) return [];

	const combinedUnitMatch = /^(\d+(?:\.\d+)?)(litre|litres|liter|liters|l|ml|cm|mm|metre|metres|meter|meters|m|pack|packs|pk|pkt|kg|g)$/i.exec(
		lower
	);
	if (combinedUnitMatch) {
		const num = combinedUnitMatch[1];
		const unit = UNIT_ALIAS_MAP[combinedUnitMatch[2].toLowerCase()] ?? combinedUnitMatch[2].toLowerCase();
		const variants = [lower, `${num}${unit}`];
		if (unit === 'l') variants.push(`${num} litre`, `${num}l`);
		if (unit === 'pk') variants.push(`${num} pack`, `${num}pk`);
		if (unit === 'm') variants.push(`${num} metre`, `${num}m`);
		return uniqueStrings(variants);
	}

	const synonymGroup = TOKEN_SYNONYM_MAP.get(lower);
	if (synonymGroup) {
		return uniqueStrings([lower, ...synonymGroup]);
	}

	return [lower];
}

function toTsQueryTerm(term: string): string | null {
	const cleaned = sanitizeTsToken(term);
	if (!cleaned) return null;
	const parts = cleaned
		.split(/[\s-]+/)
		.map((part) => part.replace(/[^\p{L}\p{N}_]+/gu, ''))
		.filter(Boolean);
	if (parts.length === 0) return null;
	if (parts.length === 1) {
		return `${parts[0]}:*`;
	}
	return `(${parts.map((p) => `${p}:*`).join(' & ')})`;
}

export function buildHybridProductSearchPlan(rawInput: string): HybridProductSearchPlan {
	const rawQuery = (rawInput ?? '').replace(/\s+/g, ' ').trim();
	if (!rawQuery) {
		return {
			rawQuery: '',
			tsQuery: null,
			tokenGroups: [],
			fuzzyQuery: ''
		};
	}

	const fuzzyQuery = normalizeFuzzyQuery(rawQuery);
	let working = rawQuery.toLowerCase();

	const tokenGroups: string[][] = [];
	const seenGroupKeys = new Set<string>();

	const pushGroup = (rawTerms: readonly string[]) => {
		if (tokenGroups.length >= MAX_TOKEN_GROUPS) return;
		const expanded = uniqueStrings(rawTerms);
		if (expanded.length === 0) return;
		const groupKey = [...expanded].sort().join('|');
		if (seenGroupKeys.has(groupKey)) return;
		seenGroupKeys.add(groupKey);
		tokenGroups.push(expanded);
	};

	// 1. Phrase-level cleaning synonym rewrites
	for (const rule of PHRASE_RULES) {
		rule.pattern.lastIndex = 0;
		if (rule.pattern.test(working)) {
			rule.pattern.lastIndex = 0;
			working = working.replace(rule.pattern, ' ');
			for (const grp of rule.extraGroups) {
				pushGroup(grp);
			}
		}
	}

	// 2. Normalize spaced numeric units (e.g. "5 litre" -> "5l", "35 cm" -> "35cm", "5 pack" -> "5pk")
	working = working.replace(
		/\b(\d+(?:\.\d+)?)\s+(litre|litres|liter|liters|l|ml|cm|mm|metre|metres|meter|meters|m|pack|packs|pk|pkt|kg|g)\b/gi,
		(_match, num: string, rawUnit: string) => {
			const unit = UNIT_ALIAS_MAP[rawUnit.toLowerCase()] ?? rawUnit.toLowerCase();
			return `${num}${unit}`;
		}
	);

	// 3. Tokenize remaining text safely
	const rawTokens = working
		.replace(/[&|!():*'\\<>",;]+/g, ' ')
		.split(/\s+/)
		.map((token) => token.trim())
		.filter(Boolean);

	for (const token of rawTokens) {
		if (tokenGroups.length >= MAX_TOKEN_GROUPS) break;
		const expanded = expandTokenGroup(token);
		pushGroup(expanded);
	}

	// 4. Build safe prefix-enabled tsquery clauses joined by AND
	const tsClauses: string[] = [];
	for (const group of tokenGroups) {
		const termExprs = uniqueStrings(
			group
				.map((term) => toTsQueryTerm(term))
				.filter((expr): expr is string => Boolean(expr))
		);
		if (termExprs.length === 0) continue;
		tsClauses.push(termExprs.length === 1 ? termExprs[0] : `(${termExprs.join(' | ')})`);
	}

	return {
		rawQuery,
		tsQuery: tsClauses.length > 0 ? tsClauses.join(' & ') : null,
		tokenGroups,
		fuzzyQuery
	};
}
