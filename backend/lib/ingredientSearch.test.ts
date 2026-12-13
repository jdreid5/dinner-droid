import { describe, expect, it } from "vitest";
import {
	INGREDIENT_SEARCH_LIMIT,
	rankIngredientSearchHits,
	validateIngredientSearchQuery,
} from "./ingredientSearch";

describe("validateIngredientSearchQuery", () => {
	it("requires a trimmed query and caps its length", () => {
		expect(validateIngredientSearchQuery(undefined).ok).toBe(false);
		expect(validateIngredientSearchQuery("   ").ok).toBe(false);
		expect(validateIngredientSearchQuery(1).ok).toBe(false);
		expect(validateIngredientSearchQuery("a".repeat(81)).ok).toBe(false);
		expect(validateIngredientSearchQuery("  salt  ")).toEqual({ ok: true, query: "salt" });
	});
});

describe("rankIngredientSearchHits", () => {
	it("prefers exact and prefix matches and keeps the result limit", () => {
		const catalogue = [
			{ id: 1, name: "sea salt" },
			{ id: 2, name: "salt" },
			{ id: 3, name: "salted peanuts" },
		];
		const privateRows = [
			{ id: 9, name: "salted chilli crisp" },
			{ id: 4, name: "salt" },
		];

		const hits = rankIngredientSearchHits("salt", catalogue, privateRows, 3);
		expect(hits).toEqual([
			{ source: "catalogue", id: 2, name: "salt" },
			{ source: "private", id: 4, name: "salt" },
			{ source: "catalogue", id: 3, name: "salted peanuts" },
		]);
		expect(INGREDIENT_SEARCH_LIMIT).toBe(20);
	});
});
