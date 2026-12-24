import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import RecipesPage from "./page";

vi.mock("./BrowseClient", () => ({
	default: () => <div>Browse client</div>,
}));

describe("recipes page", () => {
	it("renders the browse heading and client shell", () => {
		render(<RecipesPage />);
		expect(screen.getByRole("heading", { name: "Recipes" })).toBeInTheDocument();
		expect(screen.getByRole("link", { name: "Add a recipe" })).toHaveAttribute("href", "/recipes/new");
		expect(screen.getByText("Browse client")).toBeInTheDocument();
	});
});
