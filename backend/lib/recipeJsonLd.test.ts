import * as fs from "fs";
import * as path from "path";
import { describe, expect, it } from "vitest";
import { parseIsoDurationMinutes, parseRecipeDocument } from "./recipeJsonLd";

const FIXTURES = path.join(__dirname, "../fixtures/recipe-import");

function fixture(name: string): string {
	return fs.readFileSync(path.join(FIXTURES, name), "utf8");
}

const PAGE = "https://recipes.example/soup";

describe("parseIsoDurationMinutes", () => {
	it.each([
		["PT15M", 15],
		["PT1H", 60],
		["PT1H30M", 90],
		["pt45m", 45],
		["PT20S", 1],
		["PT90S", 2],
		["P1DT2H", 1560],
		["PT0S", 0],
	])("parses %s as %s minutes", (raw, minutes) => {
		expect(parseIsoDurationMinutes(raw)).toBe(minutes);
	});

	it.each(["15 minutes", "about an hour", "", "P", null, 15])("rejects %s", (raw) => {
		expect(parseIsoDurationMinutes(raw)).toBeNull();
	});
});

describe("parseRecipeDocument", () => {
	it("reads a simple recipe and ignores the rest of the page", () => {
		const recipe = parseRecipeDocument(fixture("simple.html"), PAGE);
		expect(recipe).toMatchObject({
			title: "Tomato spaghetti",
			description: "A weeknight pasta.",
			servings: 4,
			prepMinutes: 15,
			cookMinutes: 20,
			imageUrl: "https://cdn.example.com/spaghetti.jpg",
			tags: ["pasta", "quick"],
			ingredientLines: ["200g spaghetti", "2 dragonfruit"],
			steps: [
				{ n: 1, body: "Boil the pasta." },
				{ n: 2, body: "Toss and serve." },
			],
			nutrition: {
				calories: 480,
				protein: 18,
				carbohydrate: 60,
				fat: 12,
				fibre: 5,
				salt: 1,
			},
		});
		expect(JSON.stringify(recipe)).not.toContain("LEAKED_HTML_ONLY");
		expect(JSON.stringify(recipe)).not.toContain("<");
	});

	it("finds a recipe inside @graph", () => {
		const recipe = parseRecipeDocument(fixture("graph.html"), PAGE);
		expect(recipe?.title).toBe("Graph soup");
		expect(recipe?.servings).toBe(2);
		expect(JSON.stringify(recipe)).not.toContain("LEAKED_GRAPH_PAGE");
		expect(JSON.stringify(recipe)).not.toContain("Example Kitchen");
	});

	it("accepts an @type array and a yield array", () => {
		const recipe = parseRecipeDocument(fixture("type-array.html"), PAGE);
		expect(recipe?.title).toBe("Typed both ways");
		expect(recipe?.servings).toBe(6);
		expect(recipe?.steps.map((step) => step.body)).toEqual(["Stir."]);
	});

	it("flattens HowToSection and HowToStep instructions", () => {
		const recipe = parseRecipeDocument(fixture("howto-section.html"), PAGE);
		expect(recipe?.steps.map((step) => step.body)).toEqual([
			"Chop onions.",
			"Simmer.",
			"Boil the water.",
			"Drain.",
		]);
		expect(JSON.stringify(recipe?.steps)).not.toContain("<em>");
	});

	it("reads schema.org type URLs, yield ranges, and ISO durations", () => {
		const recipe = parseRecipeDocument(fixture("yield-duration.html"), PAGE);
		expect(recipe).toMatchObject({
			title: "Long roast",
			servings: 4,
			prepMinutes: 90,
			cookMinutes: 45,
		});
	});

	it("reads a numeric yield and rounds a short duration up to a minute", () => {
		const recipe = parseRecipeDocument(fixture("yield-number.html"), PAGE);
		expect(recipe).toMatchObject({ servings: 8, prepMinutes: 1, cookMinutes: null });
	});

	it("uses the first https image from an array and skips credentials", () => {
		const recipe = parseRecipeDocument(fixture("image-array.html"), PAGE);
		expect(recipe?.imageUrl).toBe("https://cdn.example.com/secure.jpg");
	});

	it("reads an ImageObject url", () => {
		const recipe = parseRecipeDocument(fixture("image-object.html"), PAGE);
		expect(recipe?.imageUrl).toBe("https://cdn.example.com/object.jpg");
	});

	it("resolves a relative image against the page and requires https", () => {
		expect(parseRecipeDocument(fixture("image-relative.html"), PAGE)?.imageUrl).toBe(
			"https://recipes.example/img/soup.jpg",
		);
		expect(parseRecipeDocument(fixture("image-http.html"), PAGE)?.imageUrl).toBeNull();
		expect(parseRecipeDocument(fixture("private-image.html"), PAGE)?.imageUrl).toBe(
			"https://cdn.example.com/ok.jpg",
		);
	});

	it("converts NutritionInformation units to per-portion numbers", () => {
		expect(parseRecipeDocument(fixture("nutrition.html"), PAGE)?.nutrition).toEqual({
			calories: 200,
			protein: 22.5,
			carbohydrate: 40,
			fat: 8,
			fibre: 3.25,
			salt: 2,
		});
		expect(parseRecipeDocument(fixture("nutrition.html"), PAGE)?.servings).toBe(2);
	});

	it("prefers saltContent and parses thousands separators in calories", () => {
		expect(parseRecipeDocument(fixture("nutrition-salt.html"), PAGE)?.nutrition).toMatchObject({
			calories: 1250,
			salt: 1.2,
		});
	});

	it("sanitises HTML and entities in names, ingredients, and steps", () => {
		const recipe = parseRecipeDocument(fixture("html-entities.html"), PAGE);
		expect(recipe?.title).toBe("Mac & cheese");
		expect(recipe?.description).toBe("Rich & creamy.");
		expect(recipe?.ingredientLines).toEqual(["200g cheddar", '1 tbsp "hot" sauce']);
		expect(recipe?.steps[0]?.body).toBe("Melt the cheese. Stir well.");
		expect(JSON.stringify(recipe)).not.toContain("<");
		expect(JSON.stringify(recipe)).not.toContain("alert");
		expect(JSON.stringify(recipe)).not.toContain("LEAKED_ENTITY_PAGE");
	});

	it("splits a newline instruction string into steps", () => {
		const recipe = parseRecipeDocument(fixture("instructions-string.html"), PAGE);
		expect(recipe?.steps.map((step) => step.body)).toEqual([
			"Chop the onions.",
			"Simmer for ten minutes.",
		]);
	});

	it("reads a recipe nested as mainEntity", () => {
		const recipe = parseRecipeDocument(fixture("main-entity.html"), PAGE);
		expect(recipe?.title).toBe("Nested entity");
		expect(recipe?.servings).toBe(12);
	});

	it("reads a top-level array of JSON-LD nodes", () => {
		const recipe = parseRecipeDocument(fixture("top-level-array.html"), PAGE);
		expect(recipe?.title).toBe("Array soup");
		expect(recipe?.imageUrl).toBe("https://cdn.example.com/array.jpg");
	});

	it("skips an invalid JSON-LD block and uses the next recipe", () => {
		const recipe = parseRecipeDocument(fixture("invalid-then-valid.html"), PAGE);
		expect(recipe?.title).toBe("Recovered recipe");
		expect(JSON.stringify(recipe)).not.toContain("LEAKED_INVALID_PAGE");
	});

	it("returns null when the page has no recipe", () => {
		expect(parseRecipeDocument(fixture("no-recipe.html"), PAGE)).toBeNull();
		expect(parseRecipeDocument("<html><p>No scripts</p></html>", PAGE)).toBeNull();
	});

	it("drops nutrition values that cannot be converted into the stored range", () => {
		const html = `<script type="application/ld+json">${JSON.stringify({
			"@type": "Recipe",
			name: "Huge",
			recipeIngredient: ["water"],
			recipeInstructions: "Wait.",
			totalTime: "PT200H",
			nutrition: { calories: "90000 kcal", proteinContent: "no idea" },
		})}</script>`;
		const recipe = parseRecipeDocument(html, PAGE);
		expect(recipe?.cookMinutes).toBeNull();
		expect(recipe?.nutrition.calories).toBeNull();
		expect(recipe?.nutrition.protein).toBeNull();
	});

	it("uses totalTime when prep and cook are absent", () => {
		const html = `<script type="application/ld+json">${JSON.stringify({
			"@type": "Recipe",
			name: "Total only",
			totalTime: "PT25M",
			recipeIngredient: ["water"],
			recipeInstructions: "Boil.",
		})}</script>`;
		expect(parseRecipeDocument(html, PAGE)?.cookMinutes).toBe(25);
		expect(parseRecipeDocument(html, PAGE)?.prepMinutes).toBeNull();
	});
});
