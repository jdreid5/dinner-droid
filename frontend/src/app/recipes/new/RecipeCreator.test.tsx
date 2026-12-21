import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ApiError } from "@/lib/api";
import * as api from "@/lib/api";
import type { RecipeImportDraft } from "@/lib/recipeImport";
import RecipeCreator from "./RecipeCreator";

const { push, refresh } = vi.hoisted(() => ({
	push: vi.fn(),
	refresh: vi.fn(),
}));

vi.mock("next/navigation", () => ({
	useRouter: () => ({ push, refresh }),
}));

vi.mock("@/lib/api", async (importOriginal) => {
	const actual = await importOriginal<typeof import("@/lib/api")>();
	return {
		...actual,
		importRecipe: vi.fn(),
		parseIngredientLines: vi.fn(),
		searchIngredients: vi.fn(),
		createRecipe: vi.fn(),
		updateRecipe: vi.fn(),
	};
});

function draft(): RecipeImportDraft {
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
		tags: ["pasta"],
	};
}

describe("RecipeCreator", () => {
	beforeEach(() => {
		push.mockReset();
		refresh.mockReset();
		vi.mocked(api.importRecipe).mockReset();
		vi.mocked(api.createRecipe).mockReset();
		vi.mocked(api.createRecipe).mockResolvedValue({ id: 42, title: "Tomato spaghetti" });
		vi.mocked(api.searchIngredients).mockResolvedValue([]);
		vi.mocked(api.parseIngredientLines).mockImplementation(async (lines) =>
			lines.map((line) =>
				line.toLowerCase().includes("spaghetti")
					? {
							parsed: { name: "spaghetti" },
							match: { ingredientId: 4, matchedName: "spaghetti", matchType: "exact" },
						}
					: {
							parsed: { name: "dragonfruit" },
							match: { ingredientId: null, matchedName: null, matchType: "none" },
						},
			),
		);
	});

	it("shows the import field and an empty recipe form", () => {
		render(<RecipeCreator parseDelayMs={0} />);
		expect(screen.getByLabelText("Recipe page link")).toBeInTheDocument();
		expect(screen.getByRole("button", { name: "Import" })).toBeInTheDocument();
		expect(screen.getByLabelText("Title")).toHaveValue("");
	});

	it("asks for a link before calling the import endpoint", async () => {
		const user = userEvent.setup();
		render(<RecipeCreator parseDelayMs={0} />);
		await user.click(screen.getByRole("button", { name: "Import" }));
		expect(screen.getByRole("alert")).toHaveTextContent("Enter a recipe page link.");
		expect(api.importRecipe).not.toHaveBeenCalled();
	});

	it("shows a loading state while the import is in progress", async () => {
		const user = userEvent.setup();
		let finish: (value: RecipeImportDraft) => void = () => {};
		vi.mocked(api.importRecipe).mockImplementation(
			() =>
				new Promise((resolve) => {
					finish = resolve;
				}),
		);
		render(<RecipeCreator parseDelayMs={0} />);
		await user.type(screen.getByLabelText("Recipe page link"), "https://www.recipes.example/spaghetti");
		await user.click(screen.getByRole("button", { name: "Import" }));
		expect(screen.getByRole("button", { name: "Importing…" })).toBeDisabled();
		finish(draft());
		await waitFor(() => {
			expect(screen.getByLabelText("Title")).toHaveValue("Tomato spaghetti");
		});
	});

	it("shows a fetch error and a rate-limit message", async () => {
		const user = userEvent.setup();
		vi.mocked(api.importRecipe).mockRejectedValueOnce(
			new ApiError("We couldn't find a recipe on that page", 422, "Unprocessable Entity", "{}"),
		);
		render(<RecipeCreator parseDelayMs={0} />);
		await user.type(screen.getByLabelText("Recipe page link"), "https://example.com/article");
		await user.click(screen.getByRole("button", { name: "Import" }));
		expect(await screen.findByRole("alert")).toHaveTextContent("We couldn't find a recipe on that page");

		vi.mocked(api.importRecipe).mockRejectedValueOnce(
			new ApiError(
				"Too many recipe imports. Please try again later.",
				429,
				"Too Many Requests",
				"{}",
			),
		);
		await user.click(screen.getByRole("button", { name: "Import" }));
		expect(await screen.findByRole("alert")).toHaveTextContent(
			"Too many recipe imports. Please try again later.",
		);
		expect(api.createRecipe).not.toHaveBeenCalled();
	});

	it("prefills the form from the draft and saves through the create flow", async () => {
		const user = userEvent.setup();
		vi.mocked(api.importRecipe).mockResolvedValue(draft());
		render(<RecipeCreator parseDelayMs={60_000} />);
		await user.type(screen.getByLabelText("Recipe page link"), "https://www.recipes.example/spaghetti");
		await user.click(screen.getByRole("button", { name: "Import" }));

		expect(await screen.findByLabelText("Title")).toHaveValue("Tomato spaghetti");
		expect(screen.getByText("Imported from recipes.example")).toBeInTheDocument();
		expect(screen.getByLabelText(/Source URL/)).toHaveValue("https://www.recipes.example/spaghetti");
		expect(screen.getByText("Description from the page")).toBeInTheDocument();
		expect(screen.getByText("A weeknight pasta.")).toBeInTheDocument();
		expect(screen.getByLabelText("Servings")).toHaveValue("4");
		expect(screen.getByLabelText("Cook time (minutes)")).toHaveValue("35");
		expect(screen.getByLabelText("Step 1")).toHaveValue("Boil the pasta.");
		expect(screen.getByLabelText("Step 2")).toHaveValue("Toss and serve.");
		expect(screen.getByLabelText("Ingredient line 1")).toHaveValue("200g spaghetti");
		expect(screen.getByLabelText("Ingredient line 2")).toHaveValue("2 dragonfruit");
		expect(screen.getByText("Matched catalogue ingredient: spaghetti")).toBeInTheDocument();
		expect(screen.getByText("No catalogue match")).toBeInTheDocument();
		expect(screen.getByLabelText("Calories (kcal)")).toHaveValue("480");
		expect(screen.getByLabelText("Protein (g)")).toHaveValue("18");
		expect(screen.getByLabelText("Salt (g)")).toHaveValue("1");
		const preview = screen.getByRole("img", { name: "Recipe image preview" });
		expect(preview).toHaveAttribute("src", "https://cdn.example.com/spaghetti.jpg");

		await user.click(screen.getByRole("button", { name: "Save recipe" }));
		expect(api.createRecipe).not.toHaveBeenCalled();

		await user.click(screen.getByRole("button", { name: "Save as my ingredient" }));
		await user.click(screen.getByRole("button", { name: "Save recipe" }));

		await waitFor(() => {
			expect(api.createRecipe).toHaveBeenCalledWith(
				expect.objectContaining({
					title: "Tomato spaghetti",
					servings: 4,
					cookMinutes: 35,
					imageUrl: "https://cdn.example.com/spaghetti.jpg",
					sourceUrl: "https://www.recipes.example/spaghetti",
					calories: 480,
					protein: 18,
					carbohydrate: 60,
					fat: 12,
					fibre: 5,
					salt: 1,
					tags: ["pasta"],
					steps: [
						{ n: 1, body: "Boil the pasta." },
						{ n: 2, body: "Toss and serve." },
					],
					ingredients: [
						"200g spaghetti",
						{ line: "2 dragonfruit", createPrivateName: "dragonfruit" },
					],
				}),
			);
		});
		expect(api.importRecipe).toHaveBeenCalledTimes(1);
		expect(push).toHaveBeenCalledWith("/recipes/42");
	});
});
