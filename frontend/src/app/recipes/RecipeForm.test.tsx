import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import RecipeForm from "./RecipeForm";
import { ApiError } from "@/lib/api";
import * as api from "@/lib/api";
import type { Recipe } from "@/app/types/recipe";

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
		parseIngredientLines: vi.fn(),
		searchIngredients: vi.fn(),
		createRecipe: vi.fn(),
		updateRecipe: vi.fn(),
		uploadRecipePhoto: vi.fn(),
		deleteRecipePhoto: vi.fn(),
	};
});

function parseLine(line: string) {
	if (line.toLowerCase().includes("spaghetti")) {
		return {
			parsed: { name: "spaghetti" },
			match: { ingredientId: 4, matchedName: "spaghetti", matchType: "exact" },
		};
	}
	const name = line.replace(/^[\d.\s]+/, "").trim() || line.trim();
	return {
		parsed: { name },
		match: { ingredientId: null, matchedName: null, matchType: "none" },
	};
}

async function fillRequired(user: ReturnType<typeof userEvent.setup>, ingredient: string) {
	await user.type(screen.getByLabelText("Title"), "Dragonfruit salad");
	await user.type(screen.getByLabelText("Servings"), "2");
	await user.type(screen.getByLabelText("Cook time (minutes)"), "10");
	await user.type(screen.getByLabelText("Step 1"), "Toss and serve.");
	await user.type(screen.getByLabelText("Ingredient line 1"), ingredient);
}

describe("RecipeForm", () => {
	beforeEach(() => {
		push.mockReset();
		refresh.mockReset();
		vi.mocked(api.parseIngredientLines).mockImplementation(async (lines) => lines.map(parseLine));
		vi.mocked(api.searchIngredients).mockResolvedValue([
			{ source: "catalogue", id: 9, name: "spaghetti" },
			{ source: "private", id: 3, name: "my chili oil" },
		]);
		vi.mocked(api.createRecipe).mockReset();
		vi.mocked(api.updateRecipe).mockReset();
		vi.mocked(api.uploadRecipePhoto).mockReset();
		vi.mocked(api.deleteRecipePhoto).mockReset();
		vi.mocked(api.deleteRecipePhoto).mockResolvedValue(undefined);
		vi.mocked(api.createRecipe).mockResolvedValue({ id: 42, title: "Dragonfruit salad" });
		Object.defineProperty(URL, "createObjectURL", {
			configurable: true,
			writable: true,
			value: vi.fn(() => "blob:recipe-photo"),
		});
		Object.defineProperty(URL, "revokeObjectURL", {
			configurable: true,
			writable: true,
			value: vi.fn(),
		});
	});

	it("shows validation errors and does not save an empty recipe", async () => {
		const user = userEvent.setup();
		render(<RecipeForm mode="create" parseDelayMs={0} />);

		await user.click(screen.getByRole("button", { name: "Save recipe" }));

		expect(screen.getByText("Title is required")).toBeInTheDocument();
		expect(api.createRecipe).not.toHaveBeenCalled();
	});

	it("blocks save until an unmatched line is saved as a private ingredient", async () => {
		const user = userEvent.setup();
		render(<RecipeForm mode="create" parseDelayMs={0} />);
		await fillRequired(user, "2 dragonfruit");

		await waitFor(() => {
			expect(screen.getByText("No catalogue match")).toBeInTheDocument();
		});
		await user.click(screen.getByRole("button", { name: "Save recipe" }));
		expect(api.createRecipe).not.toHaveBeenCalled();
		expect(screen.getByText("Choose a catalogue ingredient or save this as your ingredient.")).toBeInTheDocument();

		await user.click(screen.getByRole("button", { name: "Save as my ingredient" }));
		expect(screen.getByText("Will be saved as your ingredient: dragonfruit")).toBeInTheDocument();
		await user.click(screen.getByRole("button", { name: "Save recipe" }));

		await waitFor(() => {
			expect(api.createRecipe).toHaveBeenCalledWith(
				expect.objectContaining({
					title: "Dragonfruit salad",
					servings: 2,
					cookMinutes: 10,
					ingredients: [{ line: "2 dragonfruit", createPrivateName: "dragonfruit" }],
					calories: null,
					protein: null,
				}),
			);
		});
		expect(push).toHaveBeenCalledWith("/recipes/42");
	});

	it("resolves an unmatched line by picking a catalogue ingredient", async () => {
		const user = userEvent.setup();
		render(<RecipeForm mode="create" parseDelayMs={0} />);
		await fillRequired(user, "2 dragonfruit");
		await waitFor(() => {
			expect(screen.getByText("No catalogue match")).toBeInTheDocument();
		});

		await user.click(screen.getByRole("button", { name: "Search catalogue" }));
		await user.type(screen.getByLabelText("Search ingredients"), "spag");
		await user.click(await screen.findByRole("button", { name: /spaghetti/ }));

		expect(screen.getByText("Using catalogue ingredient: spaghetti")).toBeInTheDocument();
		await user.clear(screen.getByLabelText("Calories (kcal)"));
		await user.type(screen.getByLabelText("Calories (kcal)"), "400");
		await user.click(screen.getByRole("button", { name: "Save recipe" }));

		await waitFor(() => {
			expect(api.createRecipe).toHaveBeenCalledWith(
				expect.objectContaining({
					ingredients: [{ line: "2 dragonfruit", catalogueIngredientId: 9 }],
					calories: 400,
					protein: null,
					carbohydrate: null,
					fat: null,
					fibre: null,
					salt: null,
				}),
			);
		});
	});

	it("can reuse an existing private ingredient from search", async () => {
		const user = userEvent.setup();
		render(<RecipeForm mode="create" parseDelayMs={0} />);
		await fillRequired(user, "2 dragonfruit");
		await waitFor(() => {
			expect(screen.getByText("No catalogue match")).toBeInTheDocument();
		});

		await user.click(screen.getByRole("button", { name: "Search catalogue" }));
		await user.type(screen.getByLabelText("Search ingredients"), "chili");
		await user.click(await screen.findByRole("button", { name: /my chili oil/ }));
		expect(screen.getByText("Using your ingredient: my chili oil")).toBeInTheDocument();

		await user.click(screen.getByRole("button", { name: "Save recipe" }));
		await waitFor(() => {
			expect(api.createRecipe).toHaveBeenCalledWith(
				expect.objectContaining({
					ingredients: [{ line: "2 dragonfruit", userIngredientId: 3 }],
				}),
			);
		});
	});

	it("rejects a negative calorie value before saving", async () => {
		const user = userEvent.setup();
		render(<RecipeForm mode="create" parseDelayMs={0} />);
		await fillRequired(user, "200g spaghetti");
		await waitFor(() => {
			expect(screen.getByText("Matched catalogue ingredient: spaghetti")).toBeInTheDocument();
		});
		await user.type(screen.getByLabelText("Calories (kcal)"), "-1");
		await user.click(screen.getByRole("button", { name: "Save recipe" }));

		expect(screen.getByText(/Calories must be a whole number between 0 and 50000/)).toBeInTheDocument();
		expect(api.createRecipe).not.toHaveBeenCalled();
	});

	it("shows the recipe limit error from the server", async () => {
		const user = userEvent.setup();
		vi.mocked(api.createRecipe).mockRejectedValue(
			new ApiError(
				"Recipe limit reached. Each account can have at most 200 recipes.",
				409,
				"Conflict",
				JSON.stringify({
					error: "Recipe limit reached. Each account can have at most 200 recipes.",
				}),
			),
		);
		render(<RecipeForm mode="create" parseDelayMs={0} />);
		await fillRequired(user, "200g spaghetti");
		await waitFor(() => {
			expect(screen.getByText("Matched catalogue ingredient: spaghetti")).toBeInTheDocument();
		});
		await user.click(screen.getByRole("button", { name: "Save recipe" }));

		expect(
			await screen.findByText("Recipe limit reached. Each account can have at most 200 recipes."),
		).toBeInTheDocument();
	});

	it("highlights a line the server still reports as unmatched", async () => {
		const user = userEvent.setup();
		vi.mocked(api.createRecipe).mockRejectedValueOnce(
			new ApiError(
				"Some ingredient lines could not be matched to the catalogue. Nothing was saved.",
				400,
				"Bad Request",
				JSON.stringify({
					error: "Some ingredient lines could not be matched to the catalogue. Nothing was saved.",
					unmatched: [{ index: 0, line: "200g spaghetti", name: "spaghetti" }],
				}),
			),
		);
		render(<RecipeForm mode="create" parseDelayMs={0} />);
		await fillRequired(user, "200g spaghetti");
		await waitFor(() => {
			expect(screen.getByText("Matched catalogue ingredient: spaghetti")).toBeInTheDocument();
		});
		await user.click(screen.getByRole("button", { name: "Save recipe" }));

		expect(await screen.findByText("No catalogue match")).toBeInTheDocument();
		await user.click(screen.getByRole("button", { name: "Save as my ingredient" }));
		vi.mocked(api.createRecipe).mockResolvedValue({ id: 42, title: "Dragonfruit salad" });
		await user.click(screen.getByRole("button", { name: "Save recipe" }));

		await waitFor(() => {
			expect(api.createRecipe).toHaveBeenLastCalledWith(
				expect.objectContaining({
					ingredients: [{ line: "200g spaghetti", createPrivateName: "spaghetti" }],
				}),
			);
		});
	});

	it("updates an owned recipe and can clear nutrition", async () => {
		const user = userEvent.setup();
		const recipe: Recipe = {
			id: 5,
			title: "Chili",
			sourceUrl: "https://recipes.example/chili",
			servings: 4,
			cookMinutes: 30,
			calories: 500,
			protein: 12,
			steps: [{ n: 1, body: "Simmer." }],
			tags: ["spicy"],
			isOwner: true,
			ingredients: [
				{
					name: "my chili oil",
					qty: 1,
					unit: "tbsp",
					altText: null,
					isPantry: false,
					private: true,
					userIngredientId: 8,
				},
			],
		};
		vi.mocked(api.updateRecipe).mockResolvedValue(recipe);
		render(<RecipeForm mode="edit" recipeId={5} initial={recipe} parseDelayMs={0} />);

		expect(screen.getByLabelText("Title")).toHaveValue("Chili");
		expect(screen.getByLabelText("Ingredient line 1")).toHaveValue("1 tbsp my chili oil");
		expect(screen.getByText("Using your ingredient: my chili oil")).toBeInTheDocument();
		expect(screen.getByLabelText("Calories (kcal)")).toHaveValue("500");
		expect(screen.getByLabelText(/Source URL/)).toHaveValue("https://recipes.example/chili");

		await user.clear(screen.getByLabelText("Calories (kcal)"));
		await user.clear(screen.getByLabelText("Protein (g)"));
		await user.click(screen.getByRole("button", { name: "Save changes" }));

		await waitFor(() => {
			expect(api.updateRecipe).toHaveBeenCalledWith(
				5,
				expect.objectContaining({
					title: "Chili",
					sourceUrl: "https://recipes.example/chili",
					calories: null,
					protein: null,
					ingredients: [{ line: "1 tbsp my chili oil", userIngredientId: 8 }],
					tags: ["spicy"],
				}),
			);
		});
		expect(push).toHaveBeenCalledWith("/recipes/5");
	});

	it("updates and clears the source URL when editing", async () => {
		const user = userEvent.setup();
		const recipe: Recipe = {
			id: 5,
			title: "Chili",
			sourceUrl: "https://recipes.example/chili",
			servings: 4,
			cookMinutes: 30,
			steps: [{ n: 1, body: "Simmer." }],
			tags: ["spicy"],
			isOwner: true,
			ingredients: [
				{
					name: "spaghetti",
					qty: 200,
					unit: "g",
					altText: "200g spaghetti",
					isPantry: false,
					catalogueIngredientId: 4,
				},
			],
		};
		vi.mocked(api.updateRecipe).mockResolvedValue(recipe);
		render(<RecipeForm mode="edit" recipeId={5} initial={recipe} parseDelayMs={0} />);

		await user.clear(screen.getByLabelText(/Source URL/));
		await user.type(screen.getByLabelText(/Source URL/), "https://other.example/chili");
		await user.click(screen.getByRole("button", { name: "Save changes" }));

		await waitFor(() => {
			expect(api.updateRecipe).toHaveBeenCalledWith(
				5,
				expect.objectContaining({ sourceUrl: "https://other.example/chili" }),
			);
		});

		await user.click(screen.getByRole("button", { name: "Clear source link" }));
		expect(screen.getByLabelText(/Source URL/)).toHaveValue("");
		await user.click(screen.getByRole("button", { name: "Save changes" }));

		await waitFor(() => {
			expect(api.updateRecipe).toHaveBeenLastCalledWith(
				5,
				expect.objectContaining({ sourceUrl: null }),
			);
		});
	});

	it("uploads a photo, shows progress and preview, and saves the uploaded key", async () => {
		const user = userEvent.setup();
		let resolveUpload: ((value: { imageKey: string; imageUrl: string }) => void) | undefined;
		vi.mocked(api.uploadRecipePhoto).mockImplementation((_file, onProgress) => {
			onProgress?.(42);
			return new Promise((resolve) => {
				resolveUpload = resolve;
			});
		});
		render(<RecipeForm mode="create" parseDelayMs={0} />);

		expect(screen.getByRole("img", { name: "No photo" })).toBeInTheDocument();
		expect(screen.getByLabelText("Photo (optional)")).toHaveAttribute("accept", "image/*");

		const file = new File(["jpeg-bytes"], "camera-roll.jpg", { type: "image/jpeg" });
		await user.upload(screen.getByLabelText("Photo (optional)"), file);

		expect(await screen.findByText("Uploading photo… 42%")).toBeInTheDocument();
		resolveUpload?.({
			imageKey: "users/1/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee.webp",
			imageUrl: "/api/recipe-photos/users/1/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee.webp",
		});

		expect(await screen.findByRole("img", { name: "Recipe image preview" })).toHaveAttribute(
			"src",
			"blob:recipe-photo",
		);

		await fillRequired(user, "200g spaghetti");
		await waitFor(() => {
			expect(screen.getByText("Matched catalogue ingredient: spaghetti")).toBeInTheDocument();
		});
		await user.click(screen.getByRole("button", { name: "Save recipe" }));
		await waitFor(() => {
			expect(api.createRecipe).toHaveBeenCalledWith(
				expect.objectContaining({
					imageKey: "users/1/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee.webp",
					imageUrl: "/api/recipe-photos/users/1/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee.webp",
				}),
			);
		});
	});

	it("replaces and removes an uploaded photo", async () => {
		const user = userEvent.setup();
		vi.mocked(api.uploadRecipePhoto)
			.mockResolvedValueOnce({
				imageKey: "users/1/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee.webp",
				imageUrl: "/api/recipe-photos/users/1/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee.webp",
			})
			.mockResolvedValueOnce({
				imageKey: "users/1/bbbbbbbb-cccc-4ddd-8eee-ffffffffffff.webp",
				imageUrl: "/api/recipe-photos/users/1/bbbbbbbb-cccc-4ddd-8eee-ffffffffffff.webp",
			});
		render(<RecipeForm mode="create" parseDelayMs={0} />);

		await user.upload(
			screen.getByLabelText("Photo (optional)"),
			new File(["one"], "one.jpg", { type: "image/jpeg" }),
		);
		expect(await screen.findByRole("button", { name: "Replace photo" })).toBeInTheDocument();

		await user.upload(
			screen.getByLabelText("Photo (optional)"),
			new File(["two"], "two.jpg", { type: "image/jpeg" }),
		);
		await waitFor(() => {
			expect(api.uploadRecipePhoto).toHaveBeenCalledTimes(2);
		});

		await user.click(screen.getByRole("button", { name: "Remove photo" }));
		expect(screen.getByRole("img", { name: "No photo" })).toBeInTheDocument();
		expect(screen.queryByRole("button", { name: "Remove photo" })).not.toBeInTheDocument();
		expect(api.deleteRecipePhoto).toHaveBeenCalledWith(
			"users/1/bbbbbbbb-cccc-4ddd-8eee-ffffffffffff.webp",
		);
	});

	it("shows upload errors and still allows an external image URL", async () => {
		const user = userEvent.setup();
		vi.mocked(api.uploadRecipePhoto).mockRejectedValue(
			new ApiError(
				"Photo storage is not configured",
				503,
				"Service Unavailable",
				JSON.stringify({ error: "Photo storage is not configured" }),
			),
		);
		render(<RecipeForm mode="create" parseDelayMs={0} />);

		await user.upload(
			screen.getByLabelText("Photo (optional)"),
			new File(["jpeg-bytes"], "dish.jpg", { type: "image/jpeg" }),
		);
		expect(await screen.findByRole("alert")).toHaveTextContent("Photo storage is not configured");

		await user.type(screen.getByLabelText(/Image URL/), "https://cdn.example.com/imported.jpg");
		expect(screen.getByRole("img", { name: "Recipe image preview" })).toHaveAttribute(
			"src",
			"https://cdn.example.com/imported.jpg",
		);

		await fillRequired(user, "200g spaghetti");
		await waitFor(() => {
			expect(screen.getByText("Matched catalogue ingredient: spaghetti")).toBeInTheDocument();
		});
		await user.click(screen.getByRole("button", { name: "Save recipe" }));
		await waitFor(() => {
			expect(api.createRecipe).toHaveBeenCalledWith(
				expect.objectContaining({
					imageUrl: "https://cdn.example.com/imported.jpg",
					imageKey: null,
				}),
			);
		});
	});

	it("rejects a non-image file in the form before uploading", async () => {
		render(<RecipeForm mode="create" parseDelayMs={0} />);
		fireEvent.change(screen.getByLabelText("Photo (optional)"), {
			target: { files: [new File(["hello"], "notes.txt", { type: "text/plain" })] },
		});
		expect(await screen.findByRole("alert")).toHaveTextContent("Choose a JPEG, PNG, or WebP photo");
		expect(api.uploadRecipePhoto).not.toHaveBeenCalled();
	});
});
