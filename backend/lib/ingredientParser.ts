/**
 * Pure parser for one free-text ingredient line.
 *
 * Quantity, unit, name, and prep notes are split here. Name cleaning for
 * catalogue lookup stays in the matcher, which reuses `normalizeIngredientName`
 * (prep words, leading quantities, and "tin of X") rather than a second copy.
 * This module does not read or write the database.
 */

import { formatQuantityUnit, normalizeUnit, PREP_WORDS } from "./ingredientNormalizer";

export type IngredientQuantity = number | { min: number; max: number };

export type ParsedIngredientLine = {
	quantity: IngredientQuantity | null;
	unit: string | null;
	name: string;
	notes: string | null;
	original: string;
};

const UNICODE_FRACTIONS: Record<string, number> = {
	"½": 1 / 2,
	"⅓": 1 / 3,
	"⅔": 2 / 3,
	"¼": 1 / 4,
	"¾": 3 / 4,
	"⅕": 1 / 5,
	"⅖": 2 / 5,
	"⅗": 3 / 5,
	"⅘": 4 / 5,
	"⅙": 1 / 6,
	"⅚": 5 / 6,
	"⅛": 1 / 8,
	"⅜": 3 / 8,
	"⅝": 5 / 8,
	"⅞": 7 / 8,
};

const NUMBER_WORDS: Record<string, number> = {
	one: 1,
	two: 2,
	three: 3,
	four: 4,
	five: 5,
	six: 6,
	seven: 7,
	eight: 8,
	nine: 9,
	ten: 10,
	dozen: 12,
};

/**
 * Units the existing normaliser does not canonicalise. Values it does know
 * (tablespoon, gram, millilitre, …) are resolved through `normalizeUnit`.
 */
const EXTRA_UNITS: Record<string, string> = {
	gramme: "g",
	grammes: "g",
	gms: "g",
	kilo: "kg",
	kilos: "kg",
	kilogramme: "kg",
	kilogrammes: "kg",
	kgs: "kg",
	mg: "mg",
	milligram: "mg",
	milligrams: "mg",
	milligramme: "mg",
	milligrammes: "mg",
	mls: "ml",
	ltr: "l",
	ltrs: "l",
	tsp: "tsp",
	tsps: "tsp",
	tbsp: "tbsp",
	tbsps: "tbsp",
	tbs: "tbsp",
	tbl: "tbsp",
	tbls: "tbsp",
	tb: "tbsp",
	cup: "cup",
	cups: "cup",
	pinch: "pinch",
	pinches: "pinch",
	clove: "clove",
	cloves: "clove",
	tin: "tin",
	tins: "tin",
	can: "tin",
	cans: "tin",
	pack: "pack",
	packs: "pack",
	packet: "pack",
	packets: "pack",
	pkt: "pack",
	pkts: "pack",
	jar: "jar",
	jars: "jar",
	bottle: "bottle",
	bottles: "bottle",
	bunch: "bunch",
	bunches: "bunch",
	handful: "handful",
	handfuls: "handful",
	sprig: "sprig",
	sprigs: "sprig",
	stick: "stick",
	sticks: "stick",
	slice: "slice",
	slices: "slice",
	rasher: "rasher",
	rashers: "rasher",
	head: "head",
	heads: "head",
	bulb: "bulb",
	bulbs: "bulb",
	stalk: "stalk",
	stalks: "stalk",
	sheet: "sheet",
	sheets: "sheet",
	dash: "dash",
	dashes: "dash",
	drop: "drop",
	drops: "drop",
	knob: "knob",
	knobs: "knob",
	splash: "splash",
	splashes: "splash",
	glug: "glug",
	glugs: "glug",
	drizzle: "drizzle",
	drizzles: "drizzle",
	piece: "pc",
	pieces: "pc",
	pc: "pc",
	pcs: "pc",
	pint: "pint",
	pints: "pint",
	pt: "pint",
	cl: "cl",
	centilitre: "cl",
	centilitres: "cl",
	centiliter: "cl",
	centiliters: "cl",
	"fl oz": "fl oz",
	"fl. oz": "fl oz",
	floz: "fl oz",
	"fluid ounce": "fl oz",
	"fluid ounces": "fl oz",
	glass: "glass",
	glasses: "glass",
	carton: "carton",
	cartons: "carton",
	tub: "tub",
	tubs: "tub",
	pouch: "pouch",
	pouches: "pouch",
	punnet: "punnet",
	punnets: "punnet",
	bag: "bag",
	bags: "bag",
	box: "box",
	boxes: "box",
	pot: "pot",
	pots: "pot",
	sachet: "sachet",
	sachets: "sachet",
	g: "g",
	kg: "kg",
	ml: "ml",
	l: "l",
	oz: "oz",
	lb: "lb",
	lbs: "lb",
};

const UNIT_WORDS_FOR_NORMALISER = [
	"tablespoon",
	"tablespoons",
	"teaspoon",
	"teaspoons",
	"kilogram",
	"kilograms",
	"gram",
	"grams",
	"milliliter",
	"milliliters",
	"millilitre",
	"millilitres",
	"liter",
	"liters",
	"litre",
	"litres",
	"ounce",
	"ounces",
	"pound",
	"pounds",
] as const;

const MEASURABLE_UNITS = new Set([
	"g",
	"kg",
	"mg",
	"ml",
	"l",
	"cl",
	"tsp",
	"tbsp",
	"cup",
	"oz",
	"lb",
	"fl oz",
	"pint",
]);

const CONTAINER_UNITS = new Set([
	"tin",
	"pack",
	"jar",
	"bottle",
	"carton",
	"tub",
	"pouch",
	"punnet",
	"bag",
	"box",
	"pot",
	"sachet",
]);

const LEADING_DESCRIPTORS = new Set([
	"large",
	"medium",
	"small",
	"big",
	"extra-large",
	"ripe",
	"fresh",
	"unwaxed",
	"organic",
	"free-range",
	"heaped",
	"level",
	"scant",
	"generous",
	"rounded",
	"packed",
	"boneless",
	"skinless",
	"skin-on",
	"bone-in",
	"deboned",
	"skinned",
]);

const PREP_ADVERBS = new Set([
	"finely",
	"roughly",
	"thinly",
	"thickly",
	"coarsely",
	"freshly",
	"lightly",
	"gently",
	"loosely",
	"very",
]);

const EXTRA_PARTICIPLES = new Set([
	"beaten",
	"whisked",
	"sifted",
	"softened",
	"melted",
	"drained",
	"rinsed",
	"soaked",
	"divided",
	"separated",
	"snipped",
	"torn",
	"shredded",
	"deseeded",
	"seeded",
	"stoned",
	"de-seeded",
	"washed",
	"dried",
	"picked",
	"roughly",
]);

const PREP_CLAUSE_WORDS = new Set([
	...PREP_WORDS,
	...PREP_ADVERBS,
	...EXTRA_PARTICIPLES,
	...LEADING_DESCRIPTORS,
	"and",
	"or",
	"then",
	"to",
	"taste",
	"serve",
	"garnish",
	"frying",
	"greasing",
	"dusting",
	"drizzling",
	"roasting",
	"rubbing",
	"cut",
	"into",
	"chunks",
	"pieces",
	"strips",
	"cubes",
	"wedges",
	"rounds",
	"dice",
	"batons",
	"matchsticks",
	"cm",
	"mm",
	"removed",
	"discarded",
	"seeds",
	"membranes",
	"only",
	"if",
	"needed",
	"about",
	"approx",
	"approximately",
	"roughly",
	"around",
	"circa",
	"optional",
	"plus",
	"extra",
	"room",
	"temperature",
	"skinless",
	"bone-in",
	"skin-on",
	"greasing",
	"browning",
	"serving",
]);

const unitAliases: Array<[string, string]> = buildUnitAliases();

function buildUnitAliases(): Array<[string, string]> {
	const map = new Map<string, string>();
	for (const [alias, canonical] of Object.entries(EXTRA_UNITS)) {
		map.set(alias, canonical);
	}
	for (const word of UNIT_WORDS_FOR_NORMALISER) {
		const canonical = normalizeUnit(word);
		if (canonical) map.set(word, canonical);
	}
	return [...map.entries()].sort((a, b) => b[0].length - a[0].length);
}

export function roundIngredientQuantity(value: number): number {
	if (!Number.isFinite(value)) return value;
	return Math.round((value + Number.EPSILON) * 10000) / 10000;
}

function emptyParse(original: string): ParsedIngredientLine {
	return { quantity: null, unit: null, name: "", notes: null, original };
}

function isHeading(text: string): boolean {
	const trimmed = text.trim().replace(/:+$/, "").trim();
	if (!trimmed) return true;
	if (/^(ingredients|method|instructions|equipment|notes)$/i.test(trimmed)) return true;
	if (/^(for the|to serve|to garnish|you will need)\b/i.test(trimmed) && !/\d/.test(trimmed)) {
		return true;
	}
	return false;
}

function isJunk(text: string): boolean {
	const trimmed = text.trim();
	if (!trimmed) return true;
	if (!/[a-z0-9½⅓⅔¼¾⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞]/i.test(trimmed)) return true;
	if (/^(n\/a|none|nil|tbc|tba)$/i.test(trimmed)) return true;
	return false;
}

function normaliseWhitespace(input: string): string {
	return input
		.replace(/[\u00a0\u2007\u2009\u200a\u202f]/g, " ")
		.replace(/[‐‑‒–—]/g, "-")
		.replace(/\s+/g, " ")
		.trim();
}

function extractBrackets(input: string): { text: string; notes: string[] } {
	const notes: string[] = [];
	const text = input
		.replace(/[(\[]([^)\]]*)[)\]]/g, (_match, inner: string) => {
			const trimmed = inner.trim();
			if (trimmed) notes.push(trimmed);
			return " ";
		})
		.replace(/\s+/g, " ")
		.trim();
	return { text, notes };
}

function stripListMarker(input: string): string {
	return input
		.replace(/^[-*•]\s+/, "")
		.replace(/^\d+[).]\s+(?=\d)/, "")
		.trim();
}

function isPrepClause(clause: string): boolean {
	const trimmed = clause.trim();
	if (!trimmed) return false;
	if (/^(to taste|to serve|to garnish|plus extra|optional|for frying|for greasing|for dusting)$/i.test(trimmed)) {
		return true;
	}
	const words = trimmed
		.toLowerCase()
		.replace(/[.;:!?]+/g, " ")
		.split(/[\s,/]+/)
		.map((word) => word.trim())
		.filter(Boolean);
	if (words.length === 0) return false;
	return words.every((word) => PREP_CLAUSE_WORDS.has(word) || /\d/.test(word));
}

function splitPrepComma(input: string): { text: string; note: string | null } {
	if (!input.includes(",")) return { text: input, note: null };
	const parts = input.split(",");
	for (let i = 1; i < parts.length; i++) {
		const left = parts.slice(0, i).join(",").trim();
		const right = parts.slice(i).join(",").trim();
		if (left && isPrepClause(right)) {
			return { text: left, note: right };
		}
	}
	return { text: input.replace(/,/g, " ").replace(/\s+/g, " ").trim(), note: null };
}

function stripTrailingPurpose(input: string): { text: string; note: string | null } {
	const match =
		/^(.*?)(?:\s*,)?\s+(to taste|to serve|to garnish|for frying|for greasing|for dusting|plus extra(?:\s+for\s+[a-z]+)?)$/i.exec(
			input,
		);
	if (!match?.[1] || !match[2]) return { text: input, note: null };
	return { text: match[1].trim(), note: match[2].trim() };
}

type ParsedNumber = { value: number; end: number };

function parseNumberAt(input: string, start: number): ParsedNumber | null {
	const slice = input.slice(start);
	const unicode = /^(\d+)?([½⅓⅔¼¾⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞])/.exec(slice);
	if (unicode?.[2]) {
		const fraction = UNICODE_FRACTIONS[unicode[2]];
		if (fraction === undefined) return null;
		const whole = unicode[1] ? Number(unicode[1]) : 0;
		return { value: whole + fraction, end: start + unicode[0].length };
	}

	const mixed = /^(\d+)\s+(\d+)\s*\/\s*(\d+)/.exec(slice);
	if (mixed?.[1] && mixed[2] && mixed[3]) {
		const numerator = Number(mixed[2]);
		const denominator = Number(mixed[3]);
		if (denominator !== 0 && numerator < denominator) {
			return {
				value: Number(mixed[1]) + numerator / denominator,
				end: start + mixed[0].length,
			};
		}
	}

	const fraction = /^(\d+)\s*\/\s*(\d+)/.exec(slice);
	if (fraction?.[1] && fraction[2]) {
		const denominator = Number(fraction[2]);
		if (denominator !== 0) {
			return { value: Number(fraction[1]) / denominator, end: start + fraction[0].length };
		}
	}

	const decimal = /^(\d+)\.(\d+)/.exec(slice);
	if (decimal) {
		return { value: Number(decimal[0]), end: start + decimal[0].length };
	}

	const integer = /^(\d+)/.exec(slice);
	if (integer) {
		return { value: Number(integer[0]), end: start + integer[0].length };
	}

	return null;
}

function canonicalUnitToken(token: string): string | null {
	const folded = token.toLowerCase().replace(/\./g, "").replace(/\s+/g, " ").trim();
	for (const [alias, canonical] of unitAliases) {
		if (alias.replace(/\./g, "") === folded) return canonical;
	}
	const fromNormaliser = normalizeUnit(folded);
	if (fromNormaliser && fromNormaliser !== folded) return fromNormaliser;
	return null;
}

type ParsedUnit = { unit: string; end: number };

function parseUnitAt(input: string, start: number): ParsedUnit | null {
	const slice = input.slice(start);
	const leading = /^\s+/.exec(slice);
	const from = start + (leading?.[0].length ?? 0);
	const lower = input.slice(from).toLowerCase();
	for (const [alias, canonical] of unitAliases) {
		if (!lower.startsWith(alias)) continue;
		const after = lower.charAt(alias.length);
		if (after && /[a-z]/i.test(after)) continue;
		return { unit: canonical, end: from + alias.length };
	}
	return null;
}

function parseContainerAt(input: string, start: number): ParsedUnit | null {
	const parsed = parseUnitAt(input, start);
	if (!parsed || !CONTAINER_UNITS.has(parsed.unit)) return null;
	return parsed;
}

function skipOf(input: string, start: number): number {
	const match = /^\s+of\b/i.exec(input.slice(start));
	return match ? start + match[0].length : start;
}

function matchRangeSeparator(input: string, start: number): { end: number } | null {
	const match = /^(?:\s*-\s*|\s+to\s+)/i.exec(input.slice(start));
	if (!match) return null;
	return { end: start + match[0].length };
}

function matchMultiplier(input: string, start: number): { end: number } | null {
	const match = /^\s*[x×*]\s*/i.exec(input.slice(start));
	if (!match) return null;
	const after = input.slice(start + match[0].length);
	if (!/^\d/.test(after) && !/^[½⅓⅔¼¾⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞]/.test(after)) {
		// "2 x salmon" has a space after x and a word, which is still a multiplier.
		if (!/^\s*[x×*]\s+\S/i.test(input.slice(start))) return null;
	}
	return { end: start + match[0].length };
}

function formatPack(quantity: number, unit: string): string {
	return formatQuantityUnit(quantity, unit) || `${roundIngredientQuantity(quantity)}${unit}`;
}

function formatCount(value: number): string {
	const rounded = roundIngredientQuantity(value);
	return Number.isInteger(rounded) ? String(rounded) : String(rounded);
}

type Prefix = {
	quantity: IngredientQuantity | null;
	unit: string | null;
	packNote: string | null;
	rest: string;
};

function asQuantity(value: number): number {
	return roundIngredientQuantity(value);
}

function rangeQuantity(a: number, b: number): IngredientQuantity {
	const min = asQuantity(Math.min(a, b));
	const max = asQuantity(Math.max(a, b));
	return min === max ? min : { min, max };
}

function parseNumericPrefix(text: string): Prefix | null {
	const first = parseNumberAt(text, 0);
	if (!first || first.value <= 0) return null;

	const unit1 = parseUnitAt(text, first.end);
	const afterFirstUnit = unit1 ? unit1.end : first.end;
	const range = matchRangeSeparator(text, afterFirstUnit);
	if (range) {
		const second = parseNumberAt(text, range.end);
		if (second && second.value > 0) {
			const unit2 = parseUnitAt(text, second.end);
			const left = unit1?.unit ?? null;
			const right = unit2?.unit ?? null;
			if (left && right && left !== right) return null;
			const unit = left ?? right;
			let end = unit2 ? unit2.end : second.end;
			const container = unit && MEASURABLE_UNITS.has(unit) ? parseContainerAt(text, end) : null;
			if (container && unit) {
				end = skipOf(text, container.end);
				return {
					quantity: rangeQuantity(first.value, second.value),
					unit: container.unit,
					packNote: formatPack(second.value, unit),
					rest: text.slice(end).trim(),
				};
			}
			// "2-3 x 400g tins tomatoes"
			const mult = matchMultiplier(text, end);
			if (mult) {
				const sized = parseNumberAt(text, mult.end);
				if (sized && sized.value > 0) {
					const sizedUnit = parseUnitAt(text, sized.end);
					if (sizedUnit && MEASURABLE_UNITS.has(sizedUnit.unit)) {
						const sizedContainer = parseContainerAt(text, sizedUnit.end);
						if (sizedContainer) {
							const containerEnd = skipOf(text, sizedContainer.end);
							return {
								quantity: rangeQuantity(first.value, second.value),
								unit: sizedContainer.unit,
								packNote: formatPack(sized.value, sizedUnit.unit),
								rest: text.slice(containerEnd).trim(),
							};
						}
					}
				}
			}
			end = skipOf(text, end);
			return {
				quantity: rangeQuantity(first.value, second.value),
				unit,
				packNote: null,
				rest: text.slice(end).trim(),
			};
		}
	}

	const mult = matchMultiplier(text, first.end);
	if (mult) {
		const second = parseNumberAt(text, mult.end);
		if (second && second.value > 0) {
			const unit2 = parseUnitAt(text, second.end);
			if (unit2) {
				const container = parseContainerAt(text, unit2.end);
				if (container) {
					const end = skipOf(text, container.end);
					return {
						quantity: asQuantity(first.value),
						unit: container.unit,
						packNote: formatPack(second.value, unit2.unit),
						rest: text.slice(end).trim(),
					};
				}
				const end = skipOf(text, unit2.end);
				return {
					quantity: asQuantity(first.value * second.value),
					unit: unit2.unit,
					packNote: `${formatCount(first.value)} x ${formatPack(second.value, unit2.unit)}`,
					rest: text.slice(end).trim(),
				};
			}
		}
		return {
			quantity: asQuantity(first.value),
			unit: null,
			packNote: null,
			rest: text.slice(mult.end).trim(),
		};
	}

	if (unit1) {
		if (MEASURABLE_UNITS.has(unit1.unit)) {
			const container = parseContainerAt(text, unit1.end);
			if (container) {
				const end = skipOf(text, container.end);
				return {
					quantity: 1,
					unit: container.unit,
					packNote: formatPack(first.value, unit1.unit),
					rest: text.slice(end).trim(),
				};
			}
		}
		const end = skipOf(text, unit1.end);
		return {
			quantity: asQuantity(first.value),
			unit: unit1.unit,
			packNote: null,
			rest: text.slice(end).trim(),
		};
	}

	const spaced = /^\s+/.exec(text.slice(first.end));
	if (spaced) {
		const secondStart = first.end + spaced[0].length;
		const second = parseNumberAt(text, secondStart);
		if (second && second.value > 0 && secondStart === first.end + spaced[0].length) {
			const unit2 = parseUnitAt(text, second.end);
			if (unit2 && MEASURABLE_UNITS.has(unit2.unit)) {
				const container = parseContainerAt(text, unit2.end);
				if (container) {
					const end = skipOf(text, container.end);
					return {
						quantity: asQuantity(first.value),
						unit: container.unit,
						packNote: formatPack(second.value, unit2.unit),
						rest: text.slice(end).trim(),
					};
				}
			}
		}
	}

	return {
		quantity: asQuantity(first.value),
		unit: null,
		packNote: null,
		rest: text.slice(first.end).replace(/^[\s.]+/, "").trim(),
	};
}

function matchLeadingUnit(text: string): { unit: string; rest: string } | null {
	const lower = text.toLowerCase();
	for (const [alias, canonical] of unitAliases) {
		if (!lower.startsWith(alias)) continue;
		const afterIndex = alias.length;
		const after = lower.charAt(afterIndex);
		if (after && /[a-z]/i.test(after)) continue;
		const tail = text.slice(afterIndex);
		const ofMatch = /^\s+of\b\s*/i.exec(tail);
		if (alias.length <= 2 && !ofMatch) continue;
		if (ofMatch) {
			return { unit: canonical, rest: tail.slice(ofMatch[0].length).trim() };
		}
		if (/^\s+/.test(tail) || tail.trim() === "") {
			return { unit: canonical, rest: tail.trim() };
		}
	}
	return null;
}

function stripMeasureModifier(text: string, notes: string[]): string {
	return text.replace(
		/^((?:\d+[\d\s./]*)|[½⅓⅔¼¾⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞]+)\s+(heaped|level|scant|rounded|packed)\s+/i,
		(_match, qty: string, word: string) => {
			notes.push(word.toLowerCase());
			return `${qty} `;
		},
	);
}

function replaceLeadingNumberWord(text: string): string {
	const match = /^(one|two|three|four|five|six|seven|eight|nine|ten|dozen)\b\s*/i.exec(text);
	if (!match?.[1]) return text;
	const value = NUMBER_WORDS[match[1].toLowerCase()];
	if (value === undefined) return text;
	return `${value} ${text.slice(match[0].length)}`.trim();
}

/** Words that change which product you buy, so they stay in the name. */
const PRODUCT_FORM_WORDS = new Set([
	"frozen",
	"dried",
	"ground",
	"smoked",
	"raw",
	"whole",
	"sweet",
	"sour",
	"plain",
	"hot",
	"cold",
	"warm",
]);

function isTrailingPrep(word: string): boolean {
	if (PRODUCT_FORM_WORDS.has(word)) return false;
	if (word === "optional") return true;
	if (PREP_ADVERBS.has(word)) return true;
	if (EXTRA_PARTICIPLES.has(word)) return true;
	return PREP_WORDS.has(word);
}

function peelWords(
	words: string[],
	notes: string[],
	fromStart: boolean,
	predicate: (word: string) => boolean,
): string[] {
	const next = [...words];
	const peeled: string[] = [];
	while (next.length > 1) {
		const index = fromStart ? 0 : next.length - 1;
		const word = next[index];
		if (word === undefined) break;
		if ((word === "and" || word === "or") && peeled.length > 0) {
			next.splice(index, 1);
			continue;
		}
		if (!predicate(word)) break;
		peeled.push(word);
		next.splice(index, 1);
	}
	if (peeled.length === 0) return words;
	const ordered = fromStart ? peeled : [...peeled].reverse();
	notes.push(ordered.join(" "));
	return next;
}

function tidyName(raw: string, unit: string | null, notes: string[]): { name: string; unit: string | null } {
	const text = raw
		.replace(/&/g, " & ")
		.replace(/[,;]+/g, " ")
		.replace(/\s+/g, " ")
		.trim()
		.replace(/^[\s.'":-]+/, "")
		.replace(/[\s.'":-]+$/, "");

	let words = text
		.toLowerCase()
		.split(/\s+/)
		.filter(Boolean);

	// "finely chopped onions" -> prep note. A leading participle with no adverb
	// stays in the name ("chopped tomatoes").
	if (
		words.length >= 3 &&
		words[0] &&
		words[1] &&
		PREP_ADVERBS.has(words[0]) &&
		(PREP_WORDS.has(words[1]) || EXTRA_PARTICIPLES.has(words[1]) || words[1] === "ground")
	) {
		notes.push(`${words[0]} ${words[1]}`);
		words = words.slice(2);
	}

	if (words[0] === "free" && words[1] === "range") {
		notes.push("free-range");
		words = words.slice(2);
	} else if (words[0] === "extra" && words[1] === "large") {
		notes.push("extra large");
		words = words.slice(2);
	}

	words = peelWords(words, notes, false, isTrailingPrep);
	words = peelWords(words, notes, true, (word) => LEADING_DESCRIPTORS.has(word));

	let name = words.join(" ").trim();
	let nextUnit = unit;
	if (!nextUnit) {
		const garlic = /^(?:(.*)\s+)?garlic\s+cloves?$/.exec(name);
		if (garlic) {
			const prefix = garlic[1]?.trim() ?? "";
			name = prefix ? `${prefix} garlic` : "garlic";
			nextUnit = "clove";
		}
	}

	return { name, unit: nextUnit };
}

function joinNotes(parts: Array<string | null | undefined>): string | null {
	const seen = new Set<string>();
	const out: string[] = [];
	for (const part of parts) {
		if (!part) continue;
		for (const piece of part.split(",")) {
			const trimmed = piece.trim().toLowerCase().replace(/\s+/g, " ");
			if (!trimmed || seen.has(trimmed)) continue;
			seen.add(trimmed);
			out.push(trimmed);
		}
	}
	return out.length > 0 ? out.join(", ") : null;
}

function parseJuice(text: string): Prefix | null {
	const match =
		/^(zest and juice|juice and zest|juice|zest)\s+of\s+(?:(a|an|one|half|quarter|\d+\s+\d+\s*\/\s*\d+|\d+\s*\/\s*\d+|\d+(?:\.\d+)?)\s+)?(?:(a|an)\s+)?(.+)$/i.exec(
			text,
		);
	if (!match?.[1] || !match[4]) return null;
	const kind = match[1].toLowerCase();
	const amount = match[2]?.toLowerCase() ?? null;
	let quantity: IngredientQuantity | null = null;
	if (amount === "a" || amount === "an" || amount === "one") quantity = 1;
	else if (amount === "half") quantity = 0.5;
	else if (amount === "quarter") quantity = 0.25;
	else if (amount) {
		const parsed = parseNumberAt(amount, 0);
		if (parsed && parsed.end === amount.length) quantity = asQuantity(parsed.value);
	}
	const fruit = match[4].trim();
	if (kind === "juice") {
		return { quantity, unit: null, packNote: null, rest: `${fruit} juice` };
	}
	if (kind === "zest") {
		return { quantity, unit: null, packNote: null, rest: `${fruit} zest` };
	}
	return { quantity, unit: null, packNote: kind, rest: fruit };
}

/**
 * Parse one ingredient line. Empty, heading, and punctuation-only lines return
 * an empty name and null quantity/unit/notes. `original` is the input unchanged.
 */
export function parseIngredientLine(line: string): ParsedIngredientLine {
	const original = typeof line === "string" ? line : "";
	if (typeof line !== "string" || isJunk(line) || isHeading(line)) {
		return emptyParse(original);
	}

	let text = normaliseWhitespace(line);
	const bracket = extractBrackets(text);
	text = stripListMarker(bracket.text);
	if (isJunk(text) || isHeading(text)) {
		return { ...emptyParse(original), notes: joinNotes(bracket.notes) };
	}

	const purpose = stripTrailingPurpose(text);
	text = purpose.text;
	const comma = splitPrepComma(text);
	text = comma.text;

	const notes: string[] = [];
	const approx = /^(about|approx\.?|approximately|roughly|around|circa)\s+(?=(?:\d|one|two|three|four|five|six|seven|eight|nine|ten|dozen|half|quarter|[½⅓⅔¼¾⅛]))/i.exec(
		text,
	);
	if (approx?.[1]) {
		notes.push(approx[1].replace(/\./g, "").toLowerCase());
		text = text.slice(approx[0].length);
	}

	text = text.replace(/^(?:a|an)\s+(?=\d)/i, "");

	let quantity: IngredientQuantity | null = null;
	let unit: string | null = null;
	let packNote: string | null = null;
	let quantityLocked = false;

	if (/^an?\s+little\s+gem\b/i.test(text)) {
		quantity = 1;
		text = text.replace(/^an?\s+/i, "");
	} else {
		const few = /^an?\s+(few|bit)\b(?:\s+of)?\s+/i.exec(text);
		const little = /^an?\s+little\b(?:\s+of)?\s+/i.exec(text);
		const some = /^some\s+/i.exec(text);
		if (few?.[1]) {
			notes.push(`a ${few[1].toLowerCase()}`);
			text = text.slice(few[0].length);
			quantityLocked = true;
		} else if (little) {
			notes.push("a little");
			text = text.slice(little[0].length);
			quantityLocked = true;
		} else if (some) {
			notes.push("some");
			text = text.slice(some[0].length);
			quantityLocked = true;
		}
	}

	const couple = /^(?:a\s+)?couple\s+of\s+/i.exec(text);
	if (couple) {
		quantity = 2;
		quantityLocked = true;
		text = text.slice(couple[0].length);
	}

	const half = /^(half|quarter)\b(?:\s+of)?(?:\s+(?:a|an))?\s+/i.exec(text);
	if (half?.[1] && quantity === null) {
		quantity = half[1].toLowerCase() === "half" ? 0.5 : 0.25;
		quantityLocked = true;
		text = text.slice(half[0].length);
	}

	const articleUnit =
		/^(?:(a|an)\s+)?(?:(generous|large|small|heaped|scant|big)\s+)?([a-z]+)\s+of\s+/i.exec(text);
	if (articleUnit?.[3]) {
		const canonical = canonicalUnitToken(articleUnit[3]);
		if (canonical) {
			if (!quantityLocked) quantity = 1;
			unit = canonical;
			if (articleUnit[2]) notes.push(articleUnit[2].toLowerCase());
			text = text.slice(articleUnit[0].length);
			quantityLocked = true;
		}
	}

	if (!quantityLocked) {
		const article = /^(a|an)\s+/i.exec(text);
		if (article) {
			quantity = 1;
			quantityLocked = true;
			text = text.slice(article[0].length);
		}
	}

	if (!quantityLocked) {
		const juice = parseJuice(text);
		if (juice) {
			quantity = juice.quantity;
			unit = juice.unit;
			packNote = juice.packNote;
			text = juice.rest;
			quantityLocked = true;
		}
	}

	if (!quantityLocked) {
		text = replaceLeadingNumberWord(text);
		text = stripMeasureModifier(text, notes);
		const numeric = parseNumericPrefix(text);
		if (numeric) {
			quantity = numeric.quantity;
			unit = numeric.unit;
			packNote = numeric.packNote;
			text = numeric.rest;
			quantityLocked = true;
		}
	}

	if (unit === null) {
		const leading = matchLeadingUnit(text);
		if (leading) {
			unit = leading.unit;
			text = leading.rest;
			if (!quantityLocked && (CONTAINER_UNITS.has(leading.unit) || leading.unit === "clove" || leading.unit === "pinch" || leading.unit === "handful" || leading.unit === "bunch" || leading.unit === "sprig" || leading.unit === "stick" || leading.unit === "slice" || leading.unit === "head" || leading.unit === "bulb" || leading.unit === "knob" || leading.unit === "dash" || leading.unit === "splash" || leading.unit === "glug" || leading.unit === "drizzle" || leading.unit === "sheet" || leading.unit === "stalk" || leading.unit === "rasher" || leading.unit === "drop" || leading.unit === "glass" || leading.unit === "pc")) {
				quantity = 1;
			}
		}
	}

	const descriptorNotes: string[] = [];
	const tidied = tidyName(text, unit, descriptorNotes);
	const name = tidied.name;
	unit = tidied.unit;
	const combinedNotes = joinNotes([
		...descriptorNotes,
		...notes,
		comma.note,
		purpose.note,
		...bracket.notes,
		packNote,
	]);

	if (!name && quantity === null && unit === null) {
		return { ...emptyParse(original), notes: combinedNotes };
	}

	return {
		quantity,
		unit,
		name,
		notes: combinedNotes,
		original,
	};
}
