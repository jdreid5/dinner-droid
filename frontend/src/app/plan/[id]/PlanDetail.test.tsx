import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import PlanDetail from "./PlanDetail";
import { ApiError } from "@/lib/api";
import * as api from "@/lib/api";
import type { Plan, PlanItemSummary, Recipe } from "@/app/types/recipe";

const { refresh } = vi.hoisted(() => ({ refresh: vi.fn() }));

vi.mock("next/navigation", () => ({
	useRouter: () => ({ push: vi.fn(), refresh }),
}));

vi.mock("@/lib/api", async (importOriginal) => {
	const actual = await importOriginal<typeof import("@/lib/api")>();
	return {
		...actual,
		updatePlan: vi.fn(),
		addPlanItem: vi.fn(),
		removePlanItem: vi.fn(),
		swapPlanItem: vi.fn(),
		updatePlanItemPortions: vi.fn(),
		getRecipes: vi.fn(),
		getSearchedRecipes: vi.fn(),
		deletePlan: vi.fn(),
	};
});

const stew: PlanItemSummary = {
	recipeId: 11,
	title: "Stew",
	imageUrl: null,
	cookMinutes: 30,
	dayIndex: 0,
	portions: 6,
	servings: 4,
	nutrition: {
		calories: 400,
		protein: 20,
		carbohydrate: 10,
		fat: 8,
		fibre: 2,
		salt: 1,
	},
};

const soup: PlanItemSummary = {
	recipeId: 12,
	title: "Soup",
	imageUrl: null,
	cookMinutes: 15,
	dayIndex: 1,
	portions: null,
	servings: 2,
	nutrition: {
		calories: 200,
		protein: 8,
		carbohydrate: 12,
		fat: 4,
		fibre: 3,
		salt: 0.5,
	},
};

const saladRecipe: Recipe = {
	id: 13,
	title: "Salad",
	imageUrl: null,
	cookMinutes: 10,
};

function plan(overrides: Partial<Plan> = {}): Plan {
	return {
		id: 7,
		startsOn: "2026-12-20T00:00:00.000Z",
		notes: "Weeknight",
		createdAt: "2026-12-01T00:00:00.000Z",
		items: [stew, soup],
		...overrides,
	};
}

describe("PlanDetail editing", () => {
	beforeEach(() => {
		vi.resetAllMocks();
		vi.mocked(api.getRecipes).mockResolvedValue([saladRecipe, { id: 11, title: "Stew" }]);
		vi.mocked(api.getSearchedRecipes).mockResolvedValue([saladRecipe]);
	});

	it("adds a recipe from the picker and updates nutrition totals", async () => {
		const user = userEvent.setup();
		const salad: PlanItemSummary = {
			recipeId: 13,
			title: "Salad",
			imageUrl: null,
			cookMinutes: 10,
			dayIndex: 2,
			portions: null,
			servings: 2,
			nutrition: {
				calories: 150,
				protein: 5,
				carbohydrate: 8,
				fat: 3,
				fibre: 4,
				salt: 0.2,
			},
		};
		vi.mocked(api.addPlanItem).mockResolvedValue(plan({ items: [stew, soup, salad] }));
		render(<PlanDetail initialPlan={plan()} />);

		expect(screen.getByText("2800 kcal")).toBeInTheDocument();
		await user.click(screen.getByRole("button", { name: "Add recipe" }));
		expect(await screen.findByRole("dialog", { name: "Add a recipe" })).toBeInTheDocument();
		await user.click(await screen.findByRole("button", { name: /Salad/ }));

		await waitFor(() => expect(api.addPlanItem).toHaveBeenCalledWith(7, 13));
		expect(screen.getByRole("link", { name: "Salad" })).toBeInTheDocument();
		expect(screen.getByText("3100 kcal")).toBeInTheDocument();
		expect(refresh).toHaveBeenCalled();
	});

	it("asks for confirmation before removing a recipe and keeps the other override", async () => {
		const user = userEvent.setup();
		vi.mocked(api.removePlanItem).mockResolvedValue(plan({ items: [stew] }));
		render(<PlanDetail initialPlan={plan()} />);

		await user.click(screen.getByRole("button", { name: "Remove Soup" }));
		expect(screen.getByRole("alertdialog", { name: "Remove Soup?" })).toBeInTheDocument();
		expect(api.removePlanItem).not.toHaveBeenCalled();

		await user.click(screen.getByRole("button", { name: "Keep recipe" }));
		expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();

		await user.click(screen.getByRole("button", { name: "Remove Soup" }));
		await user.click(screen.getByRole("button", { name: "Remove recipe" }));
		await waitFor(() => expect(api.removePlanItem).toHaveBeenCalledWith(7, 12));
		expect(screen.queryByRole("link", { name: "Soup" })).not.toBeInTheDocument();
		expect(screen.getByLabelText("Portions for Stew")).toHaveValue("6");
		expect(screen.getByText("2400 kcal")).toBeInTheDocument();
	});

	it("swaps a recipe in place", async () => {
		const user = userEvent.setup();
		const salad: PlanItemSummary = {
			...soup,
			recipeId: 13,
			title: "Salad",
			portions: null,
		};
		vi.mocked(api.swapPlanItem).mockResolvedValue(plan({ items: [stew, salad] }));
		render(<PlanDetail initialPlan={plan()} />);

		await user.click(screen.getByRole("button", { name: "Swap Soup" }));
		await user.click(await screen.findByRole("button", { name: /Salad/ }));
		await waitFor(() => expect(api.swapPlanItem).toHaveBeenCalledWith(7, 12, 13));
		expect(screen.getByRole("link", { name: "Salad" })).toBeInTheDocument();
		expect(screen.queryByRole("link", { name: "Soup" })).not.toBeInTheDocument();
		expect(screen.getByLabelText("Portions for Stew")).toHaveValue("6");
	});

	it("saves a new start date and notes, and can clear notes", async () => {
		const user = userEvent.setup();
		vi.mocked(api.updatePlan).mockResolvedValueOnce(
			plan({ startsOn: "2026-12-28T00:00:00.000Z", notes: "Sunday roast" }),
		);
		render(<PlanDetail initialPlan={plan()} />);

		await user.clear(screen.getByLabelText("Start date"));
		await user.type(screen.getByLabelText("Start date"), "2026-12-28");
		await user.clear(screen.getByLabelText("Notes"));
		await user.type(screen.getByLabelText("Notes"), "Sunday roast");
		await user.click(screen.getByRole("button", { name: "Save details" }));

		await waitFor(() =>
			expect(api.updatePlan).toHaveBeenCalledWith(7, {
				startsOn: "2026-12-28",
				notes: "Sunday roast",
			}),
		);
		expect(screen.getByRole("heading", { name: /28 December 2026/ })).toBeInTheDocument();
		expect(screen.getAllByText("Sunday roast").length).toBeGreaterThan(0);

		vi.mocked(api.updatePlan).mockResolvedValueOnce(
			plan({ startsOn: "2026-12-28T00:00:00.000Z", notes: null }),
		);
		await user.click(screen.getByRole("button", { name: "Clear notes" }));
		await user.click(screen.getByRole("button", { name: "Save details" }));
		await waitFor(() =>
			expect(api.updatePlan).toHaveBeenLastCalledWith(7, {
				startsOn: "2026-12-28",
				notes: null,
			}),
		);
		expect(screen.queryByText("Sunday roast")).not.toBeInTheDocument();
		expect(screen.getByLabelText("Notes")).toHaveValue("");
	});

	it("shows a friendly error when an edit request fails", async () => {
		const user = userEvent.setup();
		vi.mocked(api.addPlanItem).mockRejectedValue(
			new ApiError("That recipe is already in this plan", 409, "Conflict", "{}"),
		);
		vi.mocked(api.updatePlan).mockRejectedValue(new Error("Network down"));
		render(<PlanDetail initialPlan={plan()} />);

		await user.click(screen.getByRole("button", { name: "Add recipe" }));
		await user.click(await screen.findByRole("button", { name: /Salad/ }));
		expect(await screen.findByRole("alert")).toHaveTextContent("That recipe is already in this plan");

		await user.click(screen.getByRole("button", { name: "Close" }));
		await user.click(screen.getByRole("button", { name: "Save details" }));
		expect(await screen.findByText("Network down")).toBeInTheDocument();
	});

	it("refuses to remove the last recipe", async () => {
		render(<PlanDetail initialPlan={plan({ items: [stew] })} />);
		expect(screen.getByRole("button", { name: "Remove Stew" })).toBeDisabled();
		expect(screen.getByText("A plan must keep at least one recipe. Delete the plan instead.")).toBeInTheDocument();
	});
});
