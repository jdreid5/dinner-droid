import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Recipe } from "@/app/types/recipe";
import RecipePage from "./page";
import { getRecipe } from "@/lib/api";

vi.mock("next/navigation", () => ({
	useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

vi.mock("@/lib/api", () => ({
	getRecipe: vi.fn(),
	deleteRecipe: vi.fn(),
}));

vi.mock("@/app/components/AddToPlanButton", () => ({
	default: () => null,
}));

vi.mock("@/app/components/FavouriteButton", () => ({
	default: () => null,
}));

function recipe(overrides: Partial<Recipe> & Pick<Recipe, "id" | "title">): Recipe {
	return {
		imageUrl: "https://example.com/recipe.jpg",
		cookMinutes: 25,
		calories: 400,
		protein: 20,
		carbohydrate: 30,
		fat: 10,
		fibre: 4,
		salt: 1,
		steps: [{ n: 1, body: "Cook the ingredients." }],
		ingredients: [
			{ name: "beef", qty: 400, unit: "g", altText: null, isPantry: false },
			{ name: "salt", qty: null, unit: null, altText: null, isPantry: true },
			{ name: "olive oil", qty: 1, unit: "tbsp", altText: null, isPantry: true },
		],
		...overrides,
	};
}

async function renderPage(value: Recipe) {
	vi.mocked(getRecipe).mockResolvedValue(value);
	const ui = await RecipePage({ params: Promise.resolve({ id: String(value.id) }) });
	return render(ui);
}

function quantityText(name: string): string {
	const row = screen.getByText(name).closest("li");
	if (!row) {
		throw new Error(`${name} is not listed with a quantity`);
	}
	return row.querySelector("span.font-mono")?.textContent?.trim() ?? "";
}

afterEach(() => {
	cleanup();
	vi.mocked(getRecipe).mockReset();
});

describe("recipe page portions", () => {
	it("scales a 2-serving recipe from 2 and updates when the picker changes", async () => {
		const user = userEvent.setup();
		await renderPage(recipe({ id: 2, title: "Two-serving stew", servings: 2 }));

		expect(getRecipe).toHaveBeenCalledWith("2");
		expect(screen.getByLabelText("Portions")).toHaveValue("2");
		expect(quantityText("beef")).toBe("400g");
		expect(screen.getByText("salt").closest("li")).toBeNull();
		expect(screen.queryByText("1tbsp")).not.toBeInTheDocument();

		await user.selectOptions(screen.getByLabelText("Portions"), "4");
		expect(quantityText("beef")).toBe("800g");
		expect(screen.getByText("olive oil").closest("li")).toBeNull();
		expect(screen.queryByText(/tbsp/)).not.toBeInTheDocument();
	});

	it("starts a 4-serving recipe at 4 portions and halves quantities at 2", async () => {
		const user = userEvent.setup();
		await renderPage(recipe({ id: 4, title: "Four-serving stew", servings: 4 }));

		expect(screen.getByLabelText("Portions")).toHaveValue("4");
		expect(quantityText("beef")).toBe("400g");

		await user.selectOptions(screen.getByLabelText("Portions"), "2");
		expect(quantityText("beef")).toBe("200g");
	});

	it("falls back to 2 portions when servings is null", async () => {
		await renderPage(recipe({ id: 9, title: "Unspecified stew", servings: null }));

		expect(screen.getByLabelText("Portions")).toHaveValue("2");
		expect(quantityText("beef")).toBe("400g");
		expect(screen.getByRole("heading", { name: "Pantry" })).toBeInTheDocument();
	});

	it("starts at an out-of-range servings value and includes it in the picker", async () => {
		const user = userEvent.setup();
		await renderPage(recipe({ id: 8, title: "Eight-serving stew", servings: 8 }));

		expect(screen.getByLabelText("Portions")).toHaveValue("8");
		expect(screen.getByRole("option", { name: "8 portions" })).toBeInTheDocument();
		expect(screen.getByRole("option", { name: "1 portions" })).toBeInTheDocument();
		expect(quantityText("beef")).toBe("400g");

		await user.selectOptions(screen.getByLabelText("Portions"), "2");
		expect(quantityText("beef")).toBe("100g");
		expect(screen.getByText("salt")).toBeInTheDocument();
		expect(screen.queryByText(/tbsp/)).not.toBeInTheDocument();
	});

	it("hides edit and delete until the viewer owns the recipe", async () => {
		await renderPage(recipe({ id: 3, title: "Shared stew", servings: 2 }));
		expect(screen.queryByRole("link", { name: "Edit recipe" })).not.toBeInTheDocument();
		expect(screen.queryByRole("button", { name: "Delete recipe" })).not.toBeInTheDocument();

		cleanup();
		await renderPage(recipe({ id: 3, title: "My stew", servings: 2, isOwner: true }));
		expect(screen.getByRole("link", { name: "Edit recipe" })).toHaveAttribute("href", "/recipes/3/edit");
		expect(screen.getByRole("button", { name: "Delete recipe" })).toBeInTheDocument();
	});

	it("links back to a safe original recipe page", async () => {
		await renderPage(
			recipe({
				id: 11,
				title: "Imported stew",
				servings: 2,
				sourceUrl: "https://www.recipes.example/imported-stew",
			}),
		);

		const link = screen.getByRole("link", { name: "Original recipe on recipes.example" });
		expect(link).toHaveAttribute("href", "https://www.recipes.example/imported-stew");
		expect(link).toHaveAttribute("target", "_blank");
		expect(link).toHaveAttribute("rel", "noopener noreferrer");
	});

	it("does not render an original-recipe link for unsafe schemes", async () => {
		await renderPage(
			recipe({
				id: 12,
				title: "Unsafe stew",
				servings: 2,
				sourceUrl: "javascript:alert(1)",
			}),
		);
		expect(screen.queryByRole("link", { name: /Original recipe/ })).not.toBeInTheDocument();

		cleanup();
		await renderPage(
			recipe({
				id: 13,
				title: "Data stew",
				servings: 2,
				sourceUrl: "data:text/html,hi",
			}),
		);
		expect(screen.queryByRole("link", { name: /Original recipe/ })).not.toBeInTheDocument();
	});

	it("shows a photo fallback when the recipe has no image", async () => {
		await renderPage(recipe({ id: 21, title: "Plain stew", servings: 2, imageUrl: null }));
		expect(screen.getByRole("img", { name: "No photo" })).toBeInTheDocument();
		expect(screen.queryByRole("img", { name: /aerial photo/ })).not.toBeInTheDocument();
	});

	it("shows Not set when the recipe has no nutrition", async () => {
		await renderPage(
			recipe({
				id: 6,
				title: "Unset stew",
				servings: 2,
				calories: null,
				protein: null,
				carbohydrate: null,
				fat: null,
				fibre: null,
				salt: null,
			}),
		);

		expect(screen.getAllByText("Not set")).toHaveLength(6);
	});
});
