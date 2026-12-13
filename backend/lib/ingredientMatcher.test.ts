import { describe, expect, it } from "vitest";
import { normalizeIngredientName } from "./ingredientNormalizer";
import {
	EXACT_MATCH_CONFIDENCE,
	FUZZY_MATCH_MIN_SCORE,
	INGREDIENT_SYNONYM_GROUPS,
	PLURAL_MATCH_CONFIDENCE,
	SYNONYM_MATCH_CONFIDENCE,
	foldIngredientKey,
	matchIngredient,
	type CatalogueIngredient,
} from "./ingredientMatcher";

function catalogue(names: string[]): CatalogueIngredient[] {
	return names.map((name, index) => ({ id: index + 1, name }));
}

const BASE = catalogue([
	"olive oil",
	"chicken breast",
	"onion",
	"onions",
	"tomato",
	"chopped tomatoes",
	"courgette",
	"aubergine",
	"coriander",
	"spring onion",
	"salt",
	"black pepper",
	"red pepper",
	"plain flour",
	"crème fraîche",
	"self-raising flour",
	"garlic cloves",
	"basil",
	"tomatoes",
]);

describe("matchIngredient", () => {
	it("exact-matches folded catalogue names", () => {
		const match = matchIngredient("Olive Oil", BASE);
		expect(match).toEqual({
			ingredientId: 1,
			matchedName: "olive oil",
			confidence: EXACT_MATCH_CONFIDENCE,
			matchType: "exact",
		});
	});

	it("prefers the raw catalogue row over a normalised collision", () => {
		const match = matchIngredient("chopped tomatoes", BASE);
		expect(match.matchType).toBe("exact");
		expect(match.matchedName).toBe("chopped tomatoes");
		expect(match.ingredientId).toBe(6);
	});

	it("exact-matches accent and hyphen folding", () => {
		expect(matchIngredient("creme fraiche", BASE).matchedName).toBe("crème fraîche");
		expect(matchIngredient("self raising flour", BASE).matchedName).toBe("self-raising flour");
		expect(matchIngredient("crème fraîche", BASE).matchType).toBe("exact");
	});

	it("uses normalizeIngredientName for a normalised exact match", () => {
		expect(normalizeIngredientName("fresh basil")).toBe("basil");
		expect(normalizeIngredientName("tin of tomatoes")).toBe("tomatoes");
		expect(matchIngredient("fresh basil", BASE)).toMatchObject({
			matchedName: "basil",
			matchType: "exact",
			confidence: EXACT_MATCH_CONFIDENCE,
		});
		expect(matchIngredient("tin of tomatoes", BASE)).toMatchObject({
			matchedName: "tomatoes",
			matchType: "exact",
		});
	});

	it("prefers the more specific row when fresh and plain forms both exist", () => {
		const rows = catalogue(["basil", "fresh basil"]);
		expect(matchIngredient("fresh basil", rows).matchedName).toBe("fresh basil");
		expect(matchIngredient("basil", rows).matchedName).toBe("basil");
	});

	it("matches plurals of the last word", () => {
		const match = matchIngredient("chicken breasts", BASE);
		expect(match).toMatchObject({
			matchedName: "chicken breast",
			matchType: "plural",
			confidence: PLURAL_MATCH_CONFIDENCE,
		});
	});

	it("does not let a plural hit steal an exact catalogue name", () => {
		expect(matchIngredient("onions", BASE)).toMatchObject({
			matchedName: "onions",
			matchType: "exact",
		});
		expect(matchIngredient("tomatoes", BASE)).toMatchObject({
			matchedName: "tomatoes",
			matchType: "exact",
		});
	});

	it("singularises when only the plural is absent", () => {
		const rows = catalogue(["tomato", "potato"]);
		expect(matchIngredient("tomatoes", rows)).toMatchObject({
			matchedName: "tomato",
			matchType: "plural",
		});
		expect(matchIngredient("potatoes", rows).matchedName).toBe("potato");
	});

	it("pluralises a singular query onto a plural catalogue row", () => {
		const rows = catalogue(["spring onions"]);
		expect(matchIngredient("spring onion", rows)).toMatchObject({
			matchedName: "spring onions",
			matchType: "plural",
		});
	});

	it("matches UK and US synonyms", () => {
		expect(matchIngredient("zucchini", BASE)).toMatchObject({
			matchedName: "courgette",
			matchType: "synonym",
			confidence: SYNONYM_MATCH_CONFIDENCE,
		});
		expect(matchIngredient("eggplant", BASE).matchedName).toBe("aubergine");
		expect(matchIngredient("cilantro", BASE).matchedName).toBe("coriander");
		expect(matchIngredient("scallion", BASE).matchedName).toBe("spring onion");
		expect(matchIngredient("salad onion", BASE).matchedName).toBe("spring onion");
		expect(matchIngredient("all-purpose flour", BASE).matchedName).toBe("plain flour");
		expect(matchIngredient("ground beef", catalogue(["beef mince"])).matchedName).toBe("beef mince");
		expect(matchIngredient("heavy cream", catalogue(["double cream"])).matchedName).toBe("double cream");
		expect(matchIngredient("cornstarch", catalogue(["cornflour"])).matchedName).toBe("cornflour");
		expect(matchIngredient("baking soda", catalogue(["bicarbonate of soda"])).matchedName).toBe(
			"bicarbonate of soda",
		);
		expect(matchIngredient("cilantro leaves", BASE).matchedName).toBe("coriander");
	});

	it("keeps an exact synonym member when both UK and US names are in the catalogue", () => {
		const rows = catalogue(["courgette", "zucchini"]);
		expect(matchIngredient("zucchini", rows)).toMatchObject({
			matchedName: "zucchini",
			matchType: "exact",
		});
		expect(matchIngredient("courgette", rows).matchType).toBe("exact");
	});

	it("returns no match when one synonym could be several catalogue rows", () => {
		const rows = catalogue(["spring onion", "scallion"]);
		const match = matchIngredient("green onion", rows);
		expect(match).toEqual({
			ingredientId: null,
			matchedName: null,
			confidence: 0,
			matchType: "none",
		});
	});

	it("fuzzy-matches a single typo and reports a score at or above the threshold", () => {
		const match = matchIngredient("chicken brest", BASE);
		expect(match.matchType).toBe("fuzzy");
		expect(match.matchedName).toBe("chicken breast");
		expect(match.confidence).toBeGreaterThanOrEqual(FUZZY_MATCH_MIN_SCORE);
		expect(match.confidence).toBeLessThan(1);

		const tomato = matchIngredient("tomatoe", catalogue(["tomato"]));
		expect(tomato.matchType).toBe("fuzzy");
		expect(tomato.matchedName).toBe("tomato");
	});

	it("fuzzy-matches one mistyped token inside a phrase", () => {
		const match = matchIngredient("red peper", BASE);
		expect(match).toMatchObject({ matchedName: "red pepper", matchType: "fuzzy" });
	});

	it("does not fuzzy-match below the threshold", () => {
		expect(matchIngredient("flour", catalogue(["floor"]))).toMatchObject({ matchType: "none" });
		expect(matchIngredient("xyzzyplugh", BASE)).toEqual({
			ingredientId: null,
			matchedName: null,
			confidence: 0,
			matchType: "none",
		});
		expect(matchIngredient("chocolate cake", BASE).matchType).toBe("none");
		expect(matchIngredient("salt", catalogue(["sage"])).matchType).toBe("none");
	});

	it("does not treat a shorter name as a fuzzy prefix of a longer one", () => {
		expect(matchIngredient("chicken", BASE).matchType).toBe("none");
		expect(matchIngredient("pepper", BASE).matchType).toBe("none");
		expect(matchIngredient("oil", catalogue(["olive oil", "sesame oil"])).matchType).toBe("none");
	});

	it("returns no match when two fuzzy candidates are too close", () => {
		const rows = catalogue(["tomato", "tomate"]);
		expect(matchIngredient("tomatoe", rows)).toMatchObject({
			ingredientId: null,
			matchType: "none",
		});
	});

	it("returns no match for an empty name or an empty catalogue", () => {
		expect(matchIngredient("", BASE).matchType).toBe("none");
		expect(matchIngredient("   ", BASE).matchType).toBe("none");
		expect(matchIngredient("basil", []).matchType).toBe("none");
	});

	it("returns no match when two catalogue rows fold to the same key", () => {
		const rows = catalogue(["crème fraîche", "creme fraiche"]);
		expect(matchIngredient("creme fraiche", rows).matchType).toBe("none");
	});

	it("does not mutate the catalogue", () => {
		const rows = catalogue(["basil", "courgette"]);
		const snapshot = rows.map((row) => ({ ...row }));
		matchIngredient("zucchini", rows);
		expect(rows).toEqual(snapshot);
	});

	it("keeps each folded synonym key inside a single group", () => {
		expect(INGREDIENT_SYNONYM_GROUPS.length).toBeGreaterThan(40);
		const owner = new Map<string, readonly string[]>();
		for (const group of INGREDIENT_SYNONYM_GROUPS) {
			for (const alias of group) {
				const key = foldIngredientKey(alias);
				const existing = owner.get(key);
				expect(existing === undefined || existing === group, key).toBe(true);
				owner.set(key, group);
			}
		}
		expect(owner.size).toBeGreaterThan(40);
	});

	it("includes the UK pairs recipes actually swap", () => {
		const joined = INGREDIENT_SYNONYM_GROUPS.map((group) => group.join("|")).join("\n");
		expect(joined).toMatch(/courgette/);
		expect(joined).toMatch(/zucchini/);
		expect(joined).toMatch(/aubergine/);
		expect(joined).toMatch(/eggplant/);
		expect(joined).toMatch(/coriander/);
		expect(joined).toMatch(/cilantro/);
		expect(joined).toMatch(/spring onion/);
		expect(joined).toMatch(/scallion/);
	});
});
