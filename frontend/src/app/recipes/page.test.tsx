import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import RecipesPage from "./page";
import { getRecipes, getSearchedRecipes } from "@/lib/api";

vi.mock("@/lib/api", () => ({
	getRecipes: vi.fn(),
	getSearchedRecipes: vi.fn(),
}));

vi.mock("./SearchBar", () => ({
	default: () => <div>Search</div>,
}));

describe("recipes page empty state", () => {
	beforeEach(() => {
		vi.mocked(getRecipes).mockReset();
		vi.mocked(getSearchedRecipes).mockReset();
	});

	it("shows an empty state when the catalog returns no recipes", async () => {
		vi.mocked(getRecipes).mockResolvedValue([]);

		render(await RecipesPage({ searchParams: Promise.resolve({}) }));

		expect(getRecipes).toHaveBeenCalledOnce();
		expect(getSearchedRecipes).not.toHaveBeenCalled();
		expect(screen.getByText("No recipes found")).toBeInTheDocument();
		expect(screen.getByText("There aren't any recipes to show just yet.")).toBeInTheDocument();
		expect(screen.getByRole("link", { name: "Add a recipe" })).toHaveAttribute("href", "/recipes/new");
	});

	it("shows a search empty state when search returns no recipes", async () => {
		vi.mocked(getSearchedRecipes).mockResolvedValue([]);

		render(await RecipesPage({ searchParams: Promise.resolve({ q: "pasta" }) }));

		expect(getSearchedRecipes).toHaveBeenCalledWith("pasta");
		expect(getRecipes).not.toHaveBeenCalled();
		expect(screen.getByText("No recipes found")).toBeInTheDocument();
		expect(screen.getByText("Nothing matched “pasta”. Try a different ingredient or dish.")).toBeInTheDocument();
	});
});
