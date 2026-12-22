import { describe, expect, it } from "vitest";
import {
	imagePreviewSrc,
	lineNeedsChoice,
	lineTextFromIngredient,
	linesFromIngredients,
	validateRecipeForm,
	type FormLine,
	type RecipeFormValues,
} from "./recipeForm";

function values(overrides: Partial<RecipeFormValues> = {}): RecipeFormValues {
	return {
		title: "Weeknight pasta",
		servings: "2",
		cookMinutes: "20",
		imageUrl: "",
		imageKey: "",
		sourceUrl: "",
		tags: "weeknight, Pasta",
		steps: ["Boil the pasta."],
		lines: [
			{ key: "a", text: "200g spaghetti", resolution: { kind: "auto" } },
		],
		nutrition: {
			calories: "",
			protein: "",
			carbohydrate: "",
			fat: "",
			fibre: "",
			salt: "",
		},
		...overrides,
	};
}

describe("validateRecipeForm", () => {
	it("requires a title, servings, cook time, step, and ingredient", () => {
		const result = validateRecipeForm(
			values({
				title: "  ",
				servings: "",
				cookMinutes: "",
				steps: ["  "],
				lines: [{ key: "a", text: " ", resolution: { kind: "auto" } }],
			}),
			new Set(),
		);
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.errors.title).toBe("Title is required");
		expect(result.errors.servings).toMatch(/Servings/);
		expect(result.errors.cookMinutes).toMatch(/Cook time/);
		expect(result.errors.steps).toMatch(/step/i);
		expect(result.errors.ingredients).toMatch(/ingredient/i);
	});

	it("sends blank nutrition as null and keeps a stored zero", () => {
		const result = validateRecipeForm(
			values({
				nutrition: {
					calories: "400",
					protein: "0",
					carbohydrate: "",
					fat: "  ",
					fibre: "",
					salt: "",
				},
			}),
			new Set(),
		);
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.body.calories).toBe(400);
		expect(result.body.protein).toBe(0);
		expect(result.body.carbohydrate).toBeNull();
		expect(result.body.fat).toBeNull();
		expect(result.body.tags).toEqual(["weeknight", "pasta"]);
		expect(result.body.ingredients).toEqual(["200g spaghetti"]);
		expect(result.body.imageUrl).toBeNull();
		expect(result.body.sourceUrl).toBeNull();
	});

	it("keeps a valid source URL and treats a blank value as null", () => {
		const kept = validateRecipeForm(
			values({ sourceUrl: "  https://recipes.example/pasta  " }),
			new Set(),
		);
		expect(kept.ok).toBe(true);
		if (kept.ok) expect(kept.body.sourceUrl).toBe("https://recipes.example/pasta");

		const blank = validateRecipeForm(values({ sourceUrl: "   " }), new Set());
		expect(blank.ok).toBe(true);
		if (blank.ok) expect(blank.body.sourceUrl).toBeNull();
	});

	it("rejects a source URL that is not a safe http or https link", () => {
		for (const sourceUrl of [
			"javascript:alert(1)",
			"data:text/html,hi",
			"https://user:pass@recipes.example/pasta",
			`https://recipes.example/${"a".repeat(2049)}`,
		]) {
			const result = validateRecipeForm(values({ sourceUrl }), new Set());
			expect(result.ok).toBe(false);
			if (!result.ok) expect(result.errors.sourceUrl).toMatch(/http|characters/);
		}
	});

	it("rejects nutrition outside the server bounds", () => {
		const negative = validateRecipeForm(
			values({
				nutrition: {
					calories: "-1",
					protein: "",
					carbohydrate: "",
					fat: "",
					fibre: "",
					salt: "",
				},
			}),
			new Set(),
		);
		expect(negative.ok).toBe(false);
		if (!negative.ok) expect(negative.errors.calories).toMatch(/0 and 50000/);

		const huge = validateRecipeForm(
			values({
				nutrition: {
					calories: "",
					protein: "10001",
					carbohydrate: "",
					fat: "",
					fibre: "",
					salt: "",
				},
			}),
			new Set(),
		);
		expect(huge.ok).toBe(false);
		if (!huge.ok) expect(huge.errors.protein).toMatch(/0 and 10000/);
	});

	it("blocks an unresolved line and sends an explicit private or catalogue choice", () => {
		const unresolved = validateRecipeForm(values(), new Set(["a"]));
		expect(unresolved.ok).toBe(false);
		if (!unresolved.ok) {
			expect(unresolved.errors["line:a"]).toMatch(/catalogue ingredient or save this as your ingredient/);
		}

		const catalogue: FormLine = {
			key: "a",
			text: "2 dragonfruit",
			resolution: { kind: "catalogue", ingredientId: 9, name: "spaghetti" },
		};
		const catalogueResult = validateRecipeForm(values({ lines: [catalogue] }), new Set());
		expect(catalogueResult.ok).toBe(true);
		if (catalogueResult.ok) {
			expect(catalogueResult.body.ingredients).toEqual([
				{ line: "2 dragonfruit", catalogueIngredientId: 9 },
			]);
		}

		const created: FormLine = {
			key: "a",
			text: "2 dragonfruit",
			resolution: { kind: "create", name: "dragonfruit" },
		};
		const createdResult = validateRecipeForm(values({ lines: [created] }), new Set());
		expect(createdResult.ok).toBe(true);
		if (createdResult.ok) {
			expect(createdResult.body.ingredients).toEqual([
				{ line: "2 dragonfruit", createPrivateName: "dragonfruit" },
			]);
		}
	});

	it("rejects an image URL that is not http or https", () => {
		const result = validateRecipeForm(values({ imageUrl: "ftp://example.com/a.jpg" }), new Set());
		expect(result.ok).toBe(false);
		if (!result.ok) expect(result.errors.imageUrl).toMatch(/http/);
	});

	it("keeps an uploaded photo path and key", () => {
		const imageKey = "users/1/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee.webp";
		const result = validateRecipeForm(
			values({
				imageKey,
				imageUrl: `/api/recipe-photos/${imageKey}`,
			}),
			new Set(),
		);
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.body.imageKey).toBe(imageKey);
		expect(result.body.imageUrl).toBe(`/api/recipe-photos/${imageKey}`);
	});
});

describe("ingredient lines", () => {
	it("keeps the original line and a private choice when editing", () => {
		expect(
			lineTextFromIngredient({
				name: "salt",
				qty: null,
				unit: null,
				altText: "a pinch of salt",
				isPantry: true,
			}),
		).toBe("a pinch of salt");

		const lines = linesFromIngredients([
			{
				name: "my chili oil",
				qty: 1,
				unit: "tbsp",
				altText: null,
				isPantry: false,
				private: true,
				userIngredientId: 8,
			},
		]);
		expect(lines[0]?.text).toBe("1 tbsp my chili oil");
		expect(lines[0]?.resolution).toEqual({
			kind: "private",
			userIngredientId: 8,
			name: "my chili oil",
		});
		expect(lineNeedsChoice(lines[0]!, undefined)).toBe(false);
	});

	it("keeps an explicit catalogue choice and splits a merged line into the originals", () => {
		const lines = linesFromIngredients([
			{
				name: "spaghetti",
				qty: 250,
				unit: "g",
				altText: "200g spaghetti; 50g spaghetti",
				isPantry: false,
				catalogueIngredientId: 4,
			},
			{
				name: "spaghetti",
				qty: 2,
				unit: null,
				altText: "2 dragonfruit",
				isPantry: false,
				catalogueIngredientId: 4,
			},
		]);

		expect(lines.map((line) => line.text)).toEqual([
			"200g spaghetti",
			"50g spaghetti",
			"2 dragonfruit",
		]);
		expect(lines.map((line) => line.resolution)).toEqual([
			{ kind: "catalogue", ingredientId: 4, name: "spaghetti" },
			{ kind: "catalogue", ingredientId: 4, name: "spaghetti" },
			{ kind: "catalogue", ingredientId: 4, name: "spaghetti" },
		]);

		const result = validateRecipeForm(values({ lines }), new Set());
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.body.ingredients).toEqual([
			{ line: "200g spaghetti", catalogueIngredientId: 4 },
			{ line: "50g spaghetti", catalogueIngredientId: 4 },
			{ line: "2 dragonfruit", catalogueIngredientId: 4 },
		]);
	});

	it("asks for a choice only when a free-text line did not match", () => {
		const line: FormLine = { key: "a", text: "dragonfruit", resolution: { kind: "auto" } };
		expect(lineNeedsChoice(line, undefined)).toBe(false);
		expect(
			lineNeedsChoice(line, {
				matchType: "none",
				ingredientId: null,
				matchedName: null,
				parsedName: "dragonfruit",
			}),
		).toBe(true);
		expect(
			lineNeedsChoice(line, {
				matchType: "exact",
				ingredientId: 4,
				matchedName: "spaghetti",
				parsedName: "spaghetti",
			}),
		).toBe(false);
	});
});

describe("imagePreviewSrc", () => {
	it("previews http and https links and skips other values", () => {
		expect(imagePreviewSrc("https://cdn.example.com/a.jpg")).toBe("https://cdn.example.com/a.jpg");
		expect(imagePreviewSrc("http://cdn.example.com/a.jpg")).toBe("http://cdn.example.com/a.jpg");
		expect(imagePreviewSrc("javascript:alert(1)")).toBeNull();
		expect(imagePreviewSrc("https://user:pass@cdn.example.com/a.jpg")).toBeNull();
		expect(imagePreviewSrc("not a url")).toBeNull();
		expect(imagePreviewSrc("")).toBeNull();
	});
});
