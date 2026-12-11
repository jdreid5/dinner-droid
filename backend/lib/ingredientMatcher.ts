/**
 * Map a parsed ingredient name onto the shared Ingredient catalogue.
 *
 * Order is exact (raw, then `normalizeIngredientName`), singular/plural,
 * UK/US synonyms, then a conservative typo match. Anything ambiguous or
 * below the fuzzy threshold is no match — callers must not invent a row.
 * This module does not read or write the database.
 */

import { normalizeIngredientName } from "./ingredientNormalizer";

export type CatalogueIngredient = {
	id: number;
	name: string;
};

export type IngredientMatchType = "exact" | "plural" | "synonym" | "fuzzy" | "none";

export type IngredientMatch = {
	ingredientId: number | null;
	matchedName: string | null;
	confidence: number;
	matchType: IngredientMatchType;
};

export const EXACT_MATCH_CONFIDENCE = 1;
export const PLURAL_MATCH_CONFIDENCE = 0.96;
export const SYNONYM_MATCH_CONFIDENCE = 0.93;
export const FUZZY_MATCH_MIN_SCORE = 0.82;
export const FUZZY_MATCH_MIN_GAP = 0.05;

const NO_MATCH: IngredientMatch = {
	ingredientId: null,
	matchedName: null,
	confidence: 0,
	matchType: "none",
};

/**
 * Equivalent names. Each group is one shopping-list ingredient.
 * Keep entries as full phrases — a shorter name is not implied by a longer one.
 */
export const INGREDIENT_SYNONYM_GROUPS: readonly (readonly string[])[] = [
	["courgette", "zucchini"],
	["aubergine", "eggplant"],
	["coriander", "cilantro", "coriander leaves", "cilantro leaves"],
	["spring onion", "scallion", "salad onion", "green onion"],
	["rocket", "arugula", "roquette", "rocket leaves"],
	["beetroot", "beet"],
	["mangetout", "mange tout", "snow pea"],
	["sugar snap pea", "sugar snap", "snap pea"],
	["pak choi", "pak choy", "bok choy", "bok choi"],
	["swede", "rutabaga"],
	["prawn", "shrimp"],
	["king prawn", "jumbo prawn", "jumbo shrimp"],
	["squid", "calamari"],
	["chickpea", "chick pea", "garbanzo", "garbanzo bean"],
	["french bean", "green bean", "string bean"],
	["broad bean", "fava bean"],
	["butter bean", "lima bean"],
	["haricot bean", "navy bean"],
	["cannellini bean", "cannellini", "white kidney bean"],
	["kidney bean", "red kidney bean"],
	["borlotti bean", "borlotti", "cranberry bean"],
	["red lentil", "split red lentil"],
	["puy lentil", "french green lentil"],
	["beef mince", "minced beef", "ground beef"],
	["pork mince", "minced pork", "ground pork"],
	["lamb mince", "minced lamb", "ground lamb"],
	["turkey mince", "minced turkey", "ground turkey"],
	["chicken mince", "minced chicken", "ground chicken"],
	["plain flour", "all-purpose flour", "all purpose flour"],
	["self-raising flour", "self raising flour", "self-rising flour", "self rising flour"],
	["strong white flour", "strong bread flour", "bread flour"],
	["wholemeal flour", "whole wheat flour", "wholewheat flour"],
	["cornflour", "corn flour", "cornstarch", "corn starch"],
	["icing sugar", "powdered sugar", "confectioners sugar", "confectioner's sugar"],
	["caster sugar", "castor sugar", "superfine sugar"],
	["granulated sugar", "white sugar"],
	["demerara sugar", "demerara", "turbinado sugar"],
	["soft light brown sugar", "light brown sugar", "light muscovado sugar"],
	["soft dark brown sugar", "dark brown sugar", "dark muscovado sugar"],
	["bicarbonate of soda", "bicarb", "bi-carb", "baking soda", "sodium bicarbonate"],
	["double cream", "heavy cream", "heavy whipping cream"],
	["single cream", "light cream", "pouring cream"],
	["soured cream", "sour cream"],
	["natural yoghurt", "natural yogurt", "plain yoghurt", "plain yogurt"],
	["greek yoghurt", "greek yogurt", "greek-style yoghurt", "greek style yogurt"],
	["yoghurt", "yogurt"],
	["crème fraîche", "creme fraiche"],
	["rapeseed oil", "canola oil"],
	["groundnut oil", "peanut oil"],
	["peanut", "groundnut"],
	["soy sauce", "soya sauce"],
	["light soy sauce", "light soya sauce"],
	["dark soy sauce", "dark soya sauce"],
	["fish sauce", "nam pla"],
	["tomato purée", "tomato puree", "tomato paste"],
	["chopped tomatoes", "tinned chopped tomatoes", "canned chopped tomatoes"],
	["passata", "tomato passata"],
	["sun-dried tomatoes", "sun dried tomatoes", "sundried tomatoes"],
	["chicken stock", "chicken broth"],
	["vegetable stock", "vegetable broth"],
	["beef stock", "beef broth"],
	["fish stock", "fish broth"],
	["chicken stock cube", "chicken bouillon cube"],
	["sultana", "golden raisin"],
	["bell pepper", "sweet pepper", "capsicum"],
	["red pepper", "red bell pepper"],
	["green pepper", "green bell pepper"],
	["yellow pepper", "yellow bell pepper"],
	["orange pepper", "orange bell pepper"],
	["chilli", "chili", "chile"],
	["chilli flakes", "chili flakes", "red pepper flakes", "crushed chilli flakes"],
	["chilli powder", "chili powder"],
	["black treacle", "molasses"],
	["cider vinegar", "apple cider vinegar"],
	["wholegrain mustard", "whole grain mustard"],
	["parmesan", "parmesan cheese", "parmigiano", "parmigiano reggiano"],
	["cheddar", "cheddar cheese"],
	["mature cheddar", "mature cheddar cheese"],
	["mozzarella", "mozzarella cheese"],
	["feta", "feta cheese"],
	["halloumi", "halloumi cheese"],
	["ricotta", "ricotta cheese"],
	["goats cheese", "goat cheese", "goat's cheese", "goats' cheese"],
	["semi-skimmed milk", "semi skimmed milk", "reduced-fat milk"],
	["skimmed milk", "skim milk"],
	["whole milk", "full-fat milk", "full fat milk"],
	["extra virgin olive oil", "extra-virgin olive oil", "evoo"],
	["fast-action yeast", "fast action yeast", "instant yeast", "easy-bake yeast", "easy bake yeast"],
	["vanilla extract", "vanilla essence"],
	["ground almonds", "almond flour", "almond meal"],
	["flaked almonds", "sliced almonds"],
	["pine nut", "pignoli"],
	["pumpkin seed", "pepita"],
	["tenderstem broccoli", "broccolini"],
	["chestnut mushroom", "cremini", "cremini mushroom"],
	["button mushroom", "white mushroom", "closed cup mushroom"],
	["portobello", "portobello mushroom", "portabella", "portabella mushroom"],
	["little gem", "little gem lettuce", "gem lettuce"],
	["cos lettuce", "romaine", "romaine lettuce"],
	["baby spinach", "spinach"],
	["basil", "basil leaves"],
	["parsley", "parsley leaves"],
	["flat-leaf parsley", "flat leaf parsley", "italian parsley"],
	["mint", "mint leaves"],
	["plum tomato", "roma tomato"],
	["beef tomato", "beefsteak tomato"],
	["sweetcorn", "sweet corn", "corn kernels"],
	["baby corn", "baby sweetcorn"],
	["gelatine", "gelatin"],
	["pitta", "pita", "pitta bread", "pita bread"],
	["naan", "naan bread"],
	["hummus", "houmous", "humous"],
	["arborio", "arborio rice", "risotto rice"],
	["bulgur", "bulgur wheat", "burghul", "bulgar wheat"],
	["lasagne sheet", "lasagna sheet", "lasagna noodle"],
	["hispi cabbage", "sweetheart cabbage", "pointed cabbage"],
	["cavolo nero", "tuscan kale", "lacinato kale"],
	["garlic", "garlic clove"],
	["ginger", "root ginger"],
	["lemongrass", "lemon grass"],
	["bird's eye chilli", "birds eye chilli", "thai chilli"],
	["scotch bonnet", "scotch bonnet chilli"],
	["jalapeño", "jalapeno"],
	["smoked paprika", "pimenton", "pimentón"],
	["cayenne", "cayenne pepper"],
	["cumin", "ground cumin"],
	["cinnamon", "ground cinnamon"],
	["nutmeg", "ground nutmeg"],
	["turmeric", "ground turmeric"],
	["paprika", "sweet paprika"],
	["black pepper", "ground black pepper"],
	["worcestershire sauce", "worcestershire"],
	["hoisin sauce", "hoisin"],
	["sriracha", "sriracha sauce"],
	["tahini", "tahini paste"],
	["balsamic vinegar", "balsamic"],
	["dijon mustard", "dijon"],
	["mayonnaise", "mayo"],
	["tomato ketchup", "ketchup"],
	["rice vinegar", "rice wine vinegar"],
	["shaoxing wine", "shaoxing", "chinese rice wine"],
	["cocoa powder", "unsweetened cocoa powder"],
	["dark chocolate", "plain chocolate"],
	["honey", "runny honey", "clear honey"],
];

const UNCOUNTABLE = new Set([
	"rice",
	"flour",
	"sugar",
	"milk",
	"cream",
	"oil",
	"water",
	"stock",
	"broth",
	"pasta",
	"spaghetti",
	"linguine",
	"couscous",
	"quinoa",
	"bulgur",
	"asparagus",
	"hummus",
	"houmous",
	"humous",
	"molasses",
	"salt",
	"honey",
	"syrup",
	"vinegar",
	"sauce",
	"juice",
	"zest",
	"paste",
	"puree",
	"powder",
	"yeast",
	"wine",
	"oats",
	"cornflour",
	"cornstarch",
	"bicarb",
	"cumin",
	"turmeric",
	"paprika",
	"cinnamon",
	"nutmeg",
	"ginger",
]);

const SINGULAR_IRREGULAR: Record<string, string> = {
	tomatoes: "tomato",
	potatoes: "potato",
	leaves: "leaf",
	loaves: "loaf",
	halves: "half",
	chillies: "chilli",
	chilies: "chili",
	chiles: "chile",
	chillis: "chilli",
	geese: "goose",
	anchovies: "anchovy",
};

const PLURAL_IRREGULAR: Record<string, readonly string[]> = {
	tomato: ["tomatoes"],
	potato: ["potatoes"],
	leaf: ["leaves"],
	loaf: ["loaves"],
	half: ["halves"],
	chilli: ["chillies", "chilis"],
	chili: ["chilies", "chilis"],
	chile: ["chiles"],
	goose: ["geese"],
	anchovy: ["anchovies"],
};

export function foldIngredientKey(name: string): string {
	return name
		.normalize("NFD")
		.replace(/\p{M}+/gu, "")
		.toLowerCase()
		.replace(/&/g, " and ")
		.replace(/['’]/g, "")
		.replace(/[-_/]+/g, " ")
		.replace(/[^a-z0-9\s]/g, " ")
		.replace(/\s+/g, " ")
		.trim();
}

/** Catalogue key using the shared ingredient normaliser, then the same folding. */
export function normalisedIngredientKey(name: string): string {
	return foldIngredientKey(normalizeIngredientName(name));
}

function singularForms(word: string): string[] {
	if (word.length <= 2 || UNCOUNTABLE.has(word)) return [];
	const irregular = SINGULAR_IRREGULAR[word];
	if (irregular) return [irregular];
	if (word.endsWith("ies") && word.length > 4) return [word.slice(0, -3) + "y"];
	if (
		word.endsWith("ses") ||
		word.endsWith("xes") ||
		word.endsWith("zes") ||
		word.endsWith("ches") ||
		word.endsWith("shes")
	) {
		return [word.slice(0, -2)];
	}
	if (word.endsWith("s") && !word.endsWith("ss") && !word.endsWith("us") && !word.endsWith("is")) {
		return [word.slice(0, -1)];
	}
	return [];
}

function pluralForms(word: string): string[] {
	if (word.length <= 2 || UNCOUNTABLE.has(word)) return [];
	const irregular = PLURAL_IRREGULAR[word];
	if (irregular) return [...irregular];
	if (/[^aeiou]y$/.test(word)) return [word.slice(0, -1) + "ies"];
	if (/(?:s|x|z|ch|sh)$/.test(word)) return [word + "es"];
	if (word.endsWith("o")) return [word + "es", word + "s"];
	return [word + "s"];
}

function phraseVariants(phrase: string): string[] {
	const words = phrase.split(" ").filter(Boolean);
	const last = words[words.length - 1];
	if (!last) return [];
	const head = words.slice(0, -1);
	const forms = new Set<string>([phrase]);
	for (const form of [...singularForms(last), ...pluralForms(last)]) {
		forms.add([...head, form].join(" "));
	}
	return [...forms];
}

function expandKeys(phrase: string): string[] {
	// Fold only. Running the prep-word normaliser here would collapse
	// "chopped tomatoes" onto "tomatoes" and steal an unrelated catalogue row.
	const folded = foldIngredientKey(phrase);
	if (!folded) return [];
	return phraseVariants(folded);
}

const synonymKeyToGroup = new Map<string, number>();
for (let groupIndex = 0; groupIndex < INGREDIENT_SYNONYM_GROUPS.length; groupIndex++) {
	const group = INGREDIENT_SYNONYM_GROUPS[groupIndex] ?? [];
	for (const alias of group) {
		for (const key of expandKeys(alias)) {
			const existing = synonymKeyToGroup.get(key);
			if (existing !== undefined && existing !== groupIndex) {
				throw new Error(
					`Ingredient synonym key "${key}" belongs to groups ${existing} and ${groupIndex}`,
				);
			}
			synonymKeyToGroup.set(key, groupIndex);
		}
	}
}

type IndexedIngredient = {
	item: CatalogueIngredient;
	rawKey: string;
	normalKey: string;
};

function indexCatalogue(catalogue: readonly CatalogueIngredient[]): IndexedIngredient[] {
	return catalogue.map((item) => ({
		item,
		rawKey: foldIngredientKey(item.name),
		normalKey: normalisedIngredientKey(item.name),
	}));
}

function distinct(hits: readonly IndexedIngredient[]): IndexedIngredient[] {
	const byId = new Map<number, IndexedIngredient>();
	for (const hit of hits) byId.set(hit.item.id, hit);
	return [...byId.values()];
}

function matched(item: CatalogueIngredient, confidence: number, matchType: Exclude<IngredientMatchType, "none">): IngredientMatch {
	return {
		ingredientId: item.id,
		matchedName: item.name,
		confidence,
		matchType,
	};
}

function lookupExact(queryRaw: string, queryNormal: string, items: readonly IndexedIngredient[]): IngredientMatch | "ambiguous" | null {
	if (queryRaw) {
		const rawHits = distinct(items.filter((item) => item.rawKey === queryRaw));
		if (rawHits.length > 1) return "ambiguous";
		const rawHit = rawHits[0];
		if (rawHit) return matched(rawHit.item, EXACT_MATCH_CONFIDENCE, "exact");
	}

	if (!queryNormal) return null;
	const normalHits = distinct(items.filter((item) => item.normalKey === queryNormal));
	if (normalHits.length === 1) {
		const hit = normalHits[0];
		return hit ? matched(hit.item, EXACT_MATCH_CONFIDENCE, "exact") : null;
	}
	if (normalHits.length > 1) {
		const base = normalHits.filter((item) => item.rawKey === queryNormal);
		if (base.length === 1) {
			const hit = base[0];
			return hit ? matched(hit.item, EXACT_MATCH_CONFIDENCE, "exact") : "ambiguous";
		}
		return "ambiguous";
	}
	return null;
}

function variantKeys(key: string): Set<string> {
	const variants = new Set(phraseVariants(key));
	variants.delete(key);
	return variants;
}

function lookupPlural(queryRaw: string, queryNormal: string, items: readonly IndexedIngredient[]): IngredientMatch | "ambiguous" | null {
	const variants = new Set<string>([...variantKeys(queryRaw), ...variantKeys(queryNormal)]);
	variants.delete(queryRaw);
	variants.delete(queryNormal);
	if (variants.size === 0) return null;
	const hits = distinct(
		items.filter((item) => variants.has(item.rawKey) || variants.has(item.normalKey)),
	);
	if (hits.length > 1) return "ambiguous";
	const hit = hits[0];
	return hit ? matched(hit.item, PLURAL_MATCH_CONFIDENCE, "plural") : null;
}

function groupsForKeys(keys: readonly string[]): Set<number> {
	const groups = new Set<number>();
	for (const key of keys) {
		const group = synonymKeyToGroup.get(key);
		if (group !== undefined) groups.add(group);
	}
	return groups;
}

function lookupSynonym(
	queryRaw: string,
	queryNormal: string,
	items: readonly IndexedIngredient[],
): IngredientMatch | "ambiguous" | null {
	const queryGroups = groupsForKeys([
		queryRaw,
		queryNormal,
		...phraseVariants(queryRaw),
		...phraseVariants(queryNormal),
	]);
	if (queryGroups.size === 0) return null;
	if (queryGroups.size > 1) return "ambiguous";
	const groupId = [...queryGroups][0];
	const hits = distinct(
		items.filter((item) => {
			const itemGroups = groupsForKeys([
				item.rawKey,
				item.normalKey,
				...phraseVariants(item.rawKey),
				...phraseVariants(item.normalKey),
			]);
			return groupId !== undefined && itemGroups.has(groupId);
		}),
	);
	if (hits.length > 1) return "ambiguous";
	const hit = hits[0];
	return hit ? matched(hit.item, SYNONYM_MATCH_CONFIDENCE, "synonym") : null;
}

function levenshtein(a: string, b: string): number {
	if (a === b) return 0;
	if (a.length === 0) return b.length;
	if (b.length === 0) return a.length;
	let previous = Array.from({ length: b.length + 1 }, (_value, index) => index);
	for (let i = 1; i <= a.length; i++) {
		const current: number[] = [i];
		for (let j = 1; j <= b.length; j++) {
			const cost = a.charAt(i - 1) === b.charAt(j - 1) ? 0 : 1;
			const insert = (current[j - 1] ?? 0) + 1;
			const remove = (previous[j] ?? 0) + 1;
			const replace = (previous[j - 1] ?? 0) + cost;
			current[j] = Math.min(insert, remove, replace);
		}
		previous = current;
	}
	return previous[b.length] ?? 0;
}

function fuzzyScore(query: string, candidate: string): number | null {
	if (!query || !candidate || query === candidate) return null;
	const leftWords = query.split(" ");
	const rightWords = candidate.split(" ");
	if (leftWords.length !== rightWords.length) return null;
	let total = 0;
	for (let i = 0; i < leftWords.length; i++) {
		const left = leftWords[i];
		const right = rightWords[i];
		if (!left || !right) return null;
		if (left === right) {
			total += 1;
			continue;
		}
		if (left.charAt(0) !== right.charAt(0)) return null;
		if (left.length < 5 || right.length < 5) return null;
		const distance = levenshtein(left, right);
		const maxLength = Math.max(left.length, right.length);
		const maxDistance = maxLength >= 10 ? 2 : 1;
		if (distance === 0 || distance > maxDistance) return null;
		const similarity = 1 - distance / maxLength;
		if (similarity < FUZZY_MATCH_MIN_SCORE) return null;
		total += similarity;
	}
	const score = Math.round((total / leftWords.length) * 1000) / 1000;
	return score >= FUZZY_MATCH_MIN_SCORE ? score : null;
}

function lookupFuzzy(queryRaw: string, items: readonly IndexedIngredient[]): IngredientMatch | "ambiguous" | null {
	if (queryRaw.length < 4) return null;
	const scored: Array<{ item: IndexedIngredient; score: number }> = [];
	for (const item of items) {
		const score = fuzzyScore(queryRaw, item.rawKey);
		if (score === null) continue;
		scored.push({ item, score });
	}
	scored.sort((a, b) => b.score - a.score || a.item.item.id - b.item.item.id);
	const best = scored[0];
	if (!best) return null;
	const second = scored[1];
	if (second && best.score - second.score < FUZZY_MATCH_MIN_GAP) return "ambiguous";
	return matched(best.item.item, best.score, "fuzzy");
}

/**
 * Match `name` against catalogue rows. `name` should already be the parser's
 * ingredient name, but raw lines also work because matching reuses
 * `normalizeIngredientName`.
 */
export function matchIngredient(
	name: string,
	catalogue: readonly CatalogueIngredient[],
): IngredientMatch {
	const queryRaw = foldIngredientKey(name);
	const queryNormal = normalisedIngredientKey(name);
	if (!queryRaw && !queryNormal) return NO_MATCH;

	const items = indexCatalogue(catalogue);
	const exact = lookupExact(queryRaw, queryNormal, items);
	if (exact === "ambiguous") return NO_MATCH;
	if (exact) return exact;

	const plural = lookupPlural(queryRaw, queryNormal, items);
	if (plural === "ambiguous") return NO_MATCH;
	if (plural) return plural;

	const synonym = lookupSynonym(queryRaw, queryNormal, items);
	if (synonym === "ambiguous") return NO_MATCH;
	if (synonym) return synonym;

	const fuzzy = lookupFuzzy(queryRaw, items);
	if (fuzzy === "ambiguous" || !fuzzy) return NO_MATCH;
	return fuzzy;
}
