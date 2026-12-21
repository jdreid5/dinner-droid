import { describe, expect, it } from "vitest";
import { cookMinutesFromImport, formStateFromImport, importSourceDomain, safeSourceHref, type RecipeImportDraft } from "./recipeImport";

function draft(overrides: Partial<RecipeImportDraft> = {}): RecipeImportDraft {
	return {
		title: "Tomato spaghetti",
		description: "A weeknight pasta.",
		servings: 4,
		prepMinutes: 15,
		cookMinutes: 20,
		steps: [
			{ n: 1, body: "Boil the pasta." },
			{ n: 2, body: "Toss and serve." },
		],
		ingredients: [
			{
				line: "200g spaghetti",
				parsed: { name: "spaghetti" },
				match: { ingredientId: 4, matchedName: "spaghetti", matchType: "exact" },
			},
			{
				line: "2 dragonfruit",
				parsed: { name: "dragonfruit" },
				match: { ingredientId: null, matchedName: null, matchType: "none" },
			},
		],
		nutrition: {
			calories: 480,
			protein: 18,
			carbohydrate: 60,
			fat: 12,
			fibre: 5,
			salt: 1,
		},
		imageUrl: "https://cdn.example.com/spaghetti.jpg",
		sourceUrl: "https://www.recipes.example/spaghetti",
		tags: ["pasta", "quick"],
		...overrides,
	};
}

describe("import helpers", () => {
	it("uses the registrable-looking host without a www prefix", () => {
		expect(importSourceDomain("https://www.recipes.example/spaghetti")).toBe("recipes.example");
		expect(importSourceDomain("not a url")).toBeNull();
	});

	it("returns a safe href only for http and https source links", () => {
		expect(safeSourceHref("https://www.recipes.example/spaghetti")).toBe(
			"https://www.recipes.example/spaghetti",
		);
		expect(safeSourceHref("http://recipes.example/pasta")).toBe("http://recipes.example/pasta");
		expect(safeSourceHref("javascript:alert(1)")).toBeNull();
		expect(safeSourceHref("data:text/html,hi")).toBeNull();
		expect(safeSourceHref("https://user:pass@recipes.example/pasta")).toBeNull();
		expect(safeSourceHref(null)).toBeNull();
	});

	it("adds prep and cook into the single cook-time field", () => {
		expect(cookMinutesFromImport(15, 20)).toBe(35);
		expect(cookMinutesFromImport(null, 20)).toBe(20);
		expect(cookMinutesFromImport(15, null)).toBe(15);
		expect(cookMinutesFromImport(null, null)).toBeNull();
		expect(cookMinutesFromImport(10000, 10000)).toBe(10080);
	});

	it("builds form state with match info and an https image", () => {
		const state = formStateFromImport(draft());
		expect(state.sourceNote).toBe("Imported from recipes.example");
		expect(state.initial).toMatchObject({
			title: "Tomato spaghetti",
			servings: 4,
			cookMinutes: 35,
			imageUrl: "https://cdn.example.com/spaghetti.jpg",
			sourceUrl: "https://www.recipes.example/spaghetti",
			calories: 480,
			tags: ["pasta", "quick"],
			notes: "A weeknight pasta.",
		});
		expect(state.lines.map((line) => line.text)).toEqual(["200g spaghetti", "2 dragonfruit"]);
		const unmatched = state.lines[1];
		expect(unmatched).toBeDefined();
		expect(state.matches[unmatched!.key]).toMatchObject({ matchType: "none", ingredientId: null });
		expect(formStateFromImport(draft({ imageUrl: "http://cdn.example.com/a.jpg" })).initial.imageUrl).toBeNull();
	});
});
