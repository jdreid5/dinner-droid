import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import EditRecipe from "./EditRecipe";
import { ApiError } from "@/lib/api";
import * as api from "@/lib/api";
import type { Recipe } from "@/app/types/recipe";

vi.mock("next/navigation", () => ({
	useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

vi.mock("@/lib/api", async (importOriginal) => {
	const actual = await importOriginal<typeof import("@/lib/api")>();
	return {
		...actual,
		loadRecipe: vi.fn(),
		parseIngredientLines: vi.fn(),
	};
});

const owned: Recipe = {
	id: 5,
	title: "Chili",
	sourceUrl: "https://recipes.example/chili",
	servings: 2,
	cookMinutes: 15,
	steps: [{ n: 1, body: "Simmer." }],
	ingredients: [{ name: "beans", qty: 1, unit: "tin", altText: null, isPantry: false }],
	isOwner: true,
};

describe("EditRecipe", () => {
	beforeEach(() => {
		vi.mocked(api.loadRecipe).mockReset();
		vi.mocked(api.parseIngredientLines).mockResolvedValue([]);
	});

	it("refuses to edit a recipe the viewer does not own", async () => {
		vi.mocked(api.loadRecipe).mockResolvedValue({ ...owned, isOwner: false });
		render(<EditRecipe recipeId="5" />);
		expect(await screen.findByText("Only the recipe owner can edit this recipe.")).toBeInTheDocument();
		expect(screen.queryByLabelText("Title")).not.toBeInTheDocument();
	});

	it("shows a missing-recipe message", async () => {
		vi.mocked(api.loadRecipe).mockRejectedValue(
			new ApiError("Recipe not found", 404, "Not Found", "{\"error\":\"Recipe not found\"}"),
		);
		render(<EditRecipe recipeId="99" />);
		expect(await screen.findByText("Recipe not found")).toBeInTheDocument();
	});

	it("shows the form for the owner", async () => {
		vi.mocked(api.loadRecipe).mockResolvedValue(owned);
		render(<EditRecipe recipeId="5" />);
		expect(await screen.findByLabelText("Title")).toHaveValue("Chili");
		expect(screen.getByLabelText(/Source URL/)).toHaveValue("https://recipes.example/chili");
		expect(screen.getByRole("button", { name: "Delete recipe" })).toBeInTheDocument();
	});
});
