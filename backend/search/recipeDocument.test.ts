import { describe, expect, it } from "vitest";
import { toRecipeDocument } from "./recipeDocument";
import type { RecipeWithIngredients } from "./recipeDocument";

describe("toRecipeDocument", () => {
	it("transforms a recipe with ingredients into a search document", () => {
		const recipe: RecipeWithIngredients = {
			id: 1,
			title: "Spaghetti Carbonara",
			items: [
				{ ingredient: { name: "spaghetti" } },
				{ ingredient: { name: "bacon" } },
				{ ingredient: { name: "eggs" } },
				{ ingredient: { name: "parmesan" } },
			],
		};

		const document = toRecipeDocument(recipe);

		expect(document).toEqual({
			id: "1",
			title: "Spaghetti Carbonara",
			ingredients: ["spaghetti", "bacon", "eggs", "parmesan"],
		});
	});

	it("handles recipes with no ingredients", () => {
		const recipe: RecipeWithIngredients = {
			id: 42,
			title: "Empty Recipe",
			items: [],
		};

		const document = toRecipeDocument(recipe);

		expect(document).toEqual({
			id: "42",
			title: "Empty Recipe",
			ingredients: [],
		});
	});

	it("converts numeric recipe id to string", () => {
		const recipe: RecipeWithIngredients = {
			id: 999,
			title: "Test Recipe",
			items: [{ ingredient: { name: "test ingredient" } }],
		};

		const document = toRecipeDocument(recipe);

		expect(document.id).toBe("999");
		expect(typeof document.id).toBe("string");
	});
});
