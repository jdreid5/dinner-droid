import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import PlanDetail from "./PlanDetail";
import ShoppingList from "./shopping-list/ShoppingList";
import { ApiError } from "@/lib/api";
import * as api from "@/lib/api";
import type { Plan, PlanItemSummary, Recipe } from "@/app/types/recipe";
import { resetGuidedProgressCache } from "@/lib/guidedShopping";
import { resetOverallPortionsCache } from "@/lib/portions";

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
		getPlan: vi.fn(),
		getShoppingList: vi.fn(),
		getProductChoices: vi.fn(),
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
		vi.mocked(api.getShoppingList).mockResolvedValue({ items: [] });
		vi.mocked(api.getProductChoices).mockResolvedValue({ choices: [] });
		resetGuidedProgressCache();
		resetOverallPortionsCache();
		window.localStorage.clear();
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
		const picker = await screen.findByRole("dialog", { name: "Add a recipe" });
		expect(picker).toHaveTextContent("That recipe is already in this plan");
		expect(screen.getByRole("alert")).toHaveTextContent("That recipe is already in this plan");
		expect(picker.contains(screen.getByRole("alert"))).toBe(true);

		await user.click(screen.getByRole("button", { name: "Close" }));
		await user.click(screen.getByRole("button", { name: "Save details" }));
		expect(await screen.findByText("Network down")).toBeInTheDocument();
	});

	it("refuses to remove the last recipe", async () => {
		render(<PlanDetail initialPlan={plan({ items: [stew] })} />);
		expect(screen.getByRole("button", { name: "Remove Stew" })).toBeDisabled();
		expect(screen.getByText("A plan must keep at least one recipe. Delete the plan instead.")).toBeInTheDocument();
	});

	it("keeps unsaved date and notes after adding a recipe", async () => {
		const user = userEvent.setup();
		const salad: PlanItemSummary = {
			...soup,
			recipeId: 13,
			title: "Salad",
		};
		vi.mocked(api.addPlanItem).mockResolvedValue(plan({ items: [stew, soup, salad] }));
		render(<PlanDetail initialPlan={plan()} />);

		await user.clear(screen.getByLabelText("Notes"));
		await user.type(screen.getByLabelText("Notes"), "Unsaved note");
		await user.clear(screen.getByLabelText("Start date"));
		await user.type(screen.getByLabelText("Start date"), "2026-12-28");
		await user.click(screen.getByRole("button", { name: "Add recipe" }));
		await user.click(await screen.findByRole("button", { name: /Salad/ }));
		await waitFor(() => expect(api.addPlanItem).toHaveBeenCalled());

		expect(screen.getByLabelText("Notes")).toHaveValue("Unsaved note");
		expect(screen.getByLabelText("Start date")).toHaveValue("2026-12-28");
	});

	it("shows UK dates for a summer timestamp, a date-only plan, and a winter date", () => {
		const summer = render(
			<PlanDetail initialPlan={plan({ startsOn: "2026-07-15T23:30:00.000Z" })} />,
		);
		expect(screen.getByRole("heading", { name: /16 July 2026/ })).toBeInTheDocument();
		expect(screen.getByLabelText("Start date")).toHaveValue("2026-07-16");
		summer.unmount();

		const dateOnly = render(
			<PlanDetail initialPlan={plan({ startsOn: "2026-12-20T00:00:00.000Z" })} />,
		);
		expect(screen.getByRole("heading", { name: /20 December 2026/ })).toBeInTheDocument();
		expect(screen.getByLabelText("Start date")).toHaveValue("2026-12-20");
		dateOnly.unmount();

		render(<PlanDetail initialPlan={plan({ startsOn: "2026-01-15T23:30:00.000Z" })} />);
		expect(screen.getByRole("heading", { name: /15 January 2026/ })).toBeInTheDocument();
		expect(screen.getByLabelText("Start date")).toHaveValue("2026-01-15");
	});

	it("does not send startsOn when only the notes change on a summer timestamp", async () => {
		const user = userEvent.setup();
		vi.mocked(api.updatePlan).mockResolvedValue(
			plan({ startsOn: "2026-07-15T23:30:00.000Z", notes: "Picnic" }),
		);
		render(<PlanDetail initialPlan={plan({ startsOn: "2026-07-15T23:30:00.000Z" })} />);

		await user.clear(screen.getByLabelText("Notes"));
		await user.type(screen.getByLabelText("Notes"), "Picnic");
		await user.click(screen.getByRole("button", { name: "Save details" }));
		await waitFor(() =>
			expect(api.updatePlan).toHaveBeenCalledWith(7, {
				notes: "Picnic",
			}),
		);
		expect(screen.getByLabelText("Start date")).toHaveValue("2026-07-16");
	});

	it("moves focus into the remove dialog, closes on Escape, and returns focus", async () => {
		const user = userEvent.setup();
		render(<PlanDetail initialPlan={plan()} />);

		const removeSoup = screen.getByRole("button", { name: "Remove Soup" });
		await user.click(removeSoup);
		expect(screen.getByRole("alertdialog", { name: "Remove Soup?" })).toBeInTheDocument();
		expect(screen.getByRole("button", { name: "Remove recipe" })).toHaveFocus();

		await user.keyboard("{Escape}");
		expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
		expect(removeSoup).toHaveFocus();
	});

	it("blocks another plan change while a removal is in flight", async () => {
		const user = userEvent.setup();
		let finishRemove: ((value: Plan) => void) | undefined;
		vi.mocked(api.removePlanItem).mockImplementation(
			() =>
				new Promise((resolve) => {
					finishRemove = resolve;
				}),
		);
		render(<PlanDetail initialPlan={plan()} />);

		await user.click(screen.getByRole("button", { name: "Remove Soup" }));
		await user.click(screen.getByRole("button", { name: "Remove recipe" }));
		expect(screen.getByRole("button", { name: "Add recipe" })).toBeDisabled();
		expect(screen.getByRole("button", { name: "Swap Stew" })).toBeDisabled();

		finishRemove?.(plan({ items: [stew] }));
		await waitFor(() => expect(screen.queryByRole("link", { name: "Soup" })).not.toBeInTheDocument());
	});

	it("refreshes the plan when a recipe was already removed in another tab", async () => {
		const user = userEvent.setup();
		vi.mocked(api.removePlanItem).mockRejectedValue(
			new ApiError(
				"This feature isn't available right now. Please try again later.",
				404,
				"Not Found",
				JSON.stringify({ error: "Plan item not found" }),
			),
		);
		vi.mocked(api.getPlan).mockResolvedValue(plan({ items: [stew] }));
		render(<PlanDetail initialPlan={plan()} />);

		await user.click(screen.getByRole("button", { name: "Remove Soup" }));
		await user.click(screen.getByRole("button", { name: "Remove recipe" }));
		expect(await screen.findByRole("alert")).toHaveTextContent("That recipe is no longer on this plan.");
		expect(screen.queryByText("This feature isn't available right now")).not.toBeInTheDocument();
		await waitFor(() => expect(api.getPlan).toHaveBeenCalledWith(7));
		expect(screen.queryByRole("link", { name: "Soup" })).not.toBeInTheDocument();
	});

	it("snapshots old-format ticks before the first add and skips the list request otherwise", async () => {
		const user = userEvent.setup();
		const salad: PlanItemSummary = { ...soup, recipeId: 13, title: "Salad" };
		vi.mocked(api.addPlanItem).mockResolvedValue(plan({ items: [stew, soup, salad] }));
		vi.mocked(api.getShoppingList).mockResolvedValue({
			items: [
				{ name: "onions", qty: 2, unit: null, isPantry: false },
				{ name: "chicken breast", qty: 500, unit: "g", isPantry: false },
			],
		});
		window.localStorage.setItem(
			"dd_guided_progress_7",
			JSON.stringify({
				done: ["onions|", "chicken breast|g"],
				skipped: [],
				cursorKey: null,
				phase: "shop",
			}),
		);
		render(<PlanDetail initialPlan={plan()} />);

		await user.click(screen.getByRole("button", { name: "Add recipe" }));
		await user.click(await screen.findByRole("button", { name: /Salad/ }));
		await waitFor(() => expect(api.addPlanItem).toHaveBeenCalled());
		expect(api.getShoppingList).toHaveBeenCalledWith(7, 2);
		expect(window.localStorage.getItem("dd_guided_progress_7")).toContain("\"onions|\":2");
	});

	it("does not fetch the shopping list before an edit when ticks already have quantities", async () => {
		const user = userEvent.setup();
		const salad: PlanItemSummary = { ...soup, recipeId: 13, title: "Salad" };
		vi.mocked(api.addPlanItem).mockResolvedValue(plan({ items: [stew, soup, salad] }));
		window.localStorage.setItem(
			"dd_guided_progress_7",
			JSON.stringify({
				done: ["onions|"],
				skipped: [],
				cursorKey: null,
				phase: "shop",
				checkedQty: { "onions|": 2 },
				lastSeenQty: { "onions|": 2 },
				review: [],
			}),
		);
		render(<PlanDetail initialPlan={plan()} />);

		await user.click(screen.getByRole("button", { name: "Add recipe" }));
		await user.click(await screen.findByRole("button", { name: /Salad/ }));
		await waitFor(() => expect(api.addPlanItem).toHaveBeenCalled());
		expect(api.getShoppingList).not.toHaveBeenCalled();
	});

	it("still edits the plan when old ticks cannot be snapshotted", async () => {
		const user = userEvent.setup();
		const salad: PlanItemSummary = { ...soup, recipeId: 13, title: "Salad" };
		vi.mocked(api.addPlanItem).mockResolvedValue(plan({ items: [stew, soup, salad] }));
		vi.mocked(api.getShoppingList).mockRejectedValue(new Error("offline"));
		window.localStorage.setItem(
			"dd_guided_progress_7",
			JSON.stringify({
				done: ["onions|"],
				skipped: [],
				cursorKey: null,
				phase: "finished",
			}),
		);
		render(<PlanDetail initialPlan={plan()} />);

		await user.click(screen.getByRole("button", { name: "Add recipe" }));
		await user.click(await screen.findByRole("button", { name: /Salad/ }));
		await waitFor(() => expect(api.addPlanItem).toHaveBeenCalled());
		expect(screen.getByRole("link", { name: "Salad" })).toBeInTheDocument();
		expect(window.localStorage.getItem("dd_guided_progress_7")).toContain("unknownQty");
		expect(window.localStorage.getItem("dd_guided_progress_7")).toContain("onions|");
	});

	it("snapshots old-format ticks before a recipe portion change", async () => {
		const user = userEvent.setup();
		vi.mocked(api.updatePlanItemPortions).mockResolvedValue({ ...stew, portions: 10 });
		vi.mocked(api.getShoppingList).mockResolvedValue({
			items: [{ name: "onions", qty: 2, unit: null, isPantry: false }],
		});
		window.localStorage.setItem(
			"dd_guided_progress_7",
			JSON.stringify({
				done: ["onions|"],
				skipped: [],
				cursorKey: null,
				phase: "finished",
			}),
		);
		render(<PlanDetail initialPlan={plan()} />);

		await user.selectOptions(screen.getByLabelText("Portions for Stew"), "10");
		await waitFor(() => expect(api.updatePlanItemPortions).toHaveBeenCalledWith(7, 11, 10));
		expect(api.getShoppingList).toHaveBeenCalledWith(7, 2);
		expect(window.localStorage.getItem("dd_guided_progress_7")).toContain("\"onions|\":2");
	});

	it("flags onions on the list and in guided shopping after a plan-page portion change", async () => {
		const user = userEvent.setup();
		vi.mocked(api.updatePlanItemPortions).mockResolvedValue({ ...stew, portions: 10 });
		vi.mocked(api.getShoppingList).mockResolvedValue({
			items: [{ name: "onions", qty: 2, unit: null, isPantry: false }],
		});
		window.localStorage.setItem(
			"dd_guided_progress_7",
			JSON.stringify({
				done: ["onions|"],
				skipped: [],
				cursorKey: null,
				phase: "finished",
			}),
		);
		const { unmount } = render(<PlanDetail initialPlan={plan()} />);
		await user.selectOptions(screen.getByLabelText("Portions for Stew"), "10");
		await waitFor(() => expect(api.updatePlanItemPortions).toHaveBeenCalledWith(7, 11, 10));
		unmount();

		vi.mocked(api.getShoppingList).mockResolvedValue({
			items: [{ name: "onions", qty: 5, unit: null, isPantry: false }],
		});
		render(<ShoppingList planId={7} />);
		await screen.findByText(/5 onions/i);
		const onions = screen.getByText(/5 onions/i).closest("label")!.querySelector("input");
		expect(onions).not.toBeChecked();
		expect(screen.getByText("Needs another look")).toBeInTheDocument();

		await user.click(screen.getByRole("button", { name: "Shop at Tesco" }));
		await user.click(screen.getByRole("button", { name: "Guided" }));
		await waitFor(() => {
			expect(screen.queryByRole("heading", { name: "Finished" })).not.toBeInTheDocument();
		});
		expect(screen.getByRole("heading", { name: /onions/i })).toBeInTheDocument();
	});

	it("keeps unknown ticks unknown when a later edit snapshots successfully", async () => {
		const user = userEvent.setup();
		const salad: PlanItemSummary = { ...soup, recipeId: 13, title: "Salad" };
		vi.mocked(api.addPlanItem)
			.mockResolvedValueOnce(plan({ items: [stew, soup, salad] }))
			.mockResolvedValueOnce(plan({ items: [stew, soup, salad, { ...salad, recipeId: 14, title: "Pie" }] }));
		vi.mocked(api.getRecipes).mockResolvedValue([
			saladRecipe,
			{ id: 14, title: "Pie", imageUrl: null, cookMinutes: 20 },
		]);
		vi.mocked(api.getShoppingList)
			.mockRejectedValueOnce(new Error("offline"))
			.mockResolvedValueOnce({
				items: [{ name: "onions", qty: 5, unit: null, isPantry: false }],
			});
		window.localStorage.setItem(
			"dd_guided_progress_7",
			JSON.stringify({
				done: ["onions|"],
				skipped: [],
				cursorKey: null,
				phase: "finished",
			}),
		);
		render(<PlanDetail initialPlan={plan()} />);

		await user.click(screen.getByRole("button", { name: "Add recipe" }));
		await user.click(await screen.findByRole("button", { name: /Salad/ }));
		await waitFor(() => expect(api.addPlanItem).toHaveBeenCalledTimes(1));
		expect(window.localStorage.getItem("dd_guided_progress_7")).toContain("unknownQty");

		await user.click(screen.getByRole("button", { name: "Add recipe" }));
		await user.click(await screen.findByRole("button", { name: /Pie/ }));
		await waitFor(() => expect(api.addPlanItem).toHaveBeenCalledTimes(2));
		const stored = window.localStorage.getItem("dd_guided_progress_7") ?? "";
		expect(stored).toContain("unknownQty");
		expect(stored).toContain("onions|");
		expect(stored).not.toContain("\"onions|\":5");
	});

	it("lets the picker close after a hung snapshot times out", async () => {
		const user = userEvent.setup();
		const salad: PlanItemSummary = { ...soup, recipeId: 13, title: "Salad" };
		vi.mocked(api.addPlanItem).mockResolvedValue(plan({ items: [stew, soup, salad] }));
		vi.mocked(api.getShoppingList).mockImplementation(() => new Promise(() => {}));
		window.localStorage.setItem(
			"dd_guided_progress_7",
			JSON.stringify({
				done: ["onions|"],
				skipped: [],
				cursorKey: null,
				phase: "shop",
			}),
		);
		render(<PlanDetail initialPlan={plan()} />);

		await user.click(screen.getByRole("button", { name: "Add recipe" }));
		await user.click(await screen.findByRole("button", { name: /Salad/ }));
		expect(api.addPlanItem).not.toHaveBeenCalled();
		expect(screen.getByRole("button", { name: "Close" })).toBeDisabled();

		await waitFor(() => expect(api.addPlanItem).toHaveBeenCalledWith(7, 13), { timeout: 4500 });
		expect(screen.queryByRole("dialog", { name: "Add a recipe" })).not.toBeInTheDocument();
		expect(window.localStorage.getItem("dd_guided_progress_7")).toContain("unknownQty");
	}, 8000);

	it("moves focus to the previous recipe after removing the last recipe in the list", async () => {
		const user = userEvent.setup();
		vi.mocked(api.removePlanItem).mockResolvedValue(plan({ items: [stew] }));
		render(<PlanDetail initialPlan={plan()} />);

		await user.click(screen.getByRole("button", { name: "Remove Soup" }));
		await user.click(screen.getByRole("button", { name: "Remove recipe" }));
		await waitFor(() => expect(screen.getByRole("button", { name: "Swap Stew" })).toHaveFocus());
	});

	it("moves focus to the next recipe after removing the first recipe", async () => {
		const user = userEvent.setup();
		vi.mocked(api.removePlanItem).mockResolvedValue(plan({ items: [soup] }));
		render(<PlanDetail initialPlan={plan()} />);

		await user.click(screen.getByRole("button", { name: "Remove Stew" }));
		await user.click(screen.getByRole("button", { name: "Remove recipe" }));
		await waitFor(() => expect(screen.getByRole("button", { name: "Swap Soup" })).toHaveFocus());
	});

	it("moves focus to the next recipe after removing a recipe in the middle", async () => {
		const user = userEvent.setup();
		const salad: PlanItemSummary = { ...soup, recipeId: 13, title: "Salad" };
		vi.mocked(api.removePlanItem).mockResolvedValue(plan({ items: [stew, salad] }));
		render(<PlanDetail initialPlan={plan({ items: [stew, soup, salad] })} />);

		await user.click(screen.getByRole("button", { name: "Remove Soup" }));
		await user.click(screen.getByRole("button", { name: "Remove recipe" }));
		await waitFor(() => expect(screen.getByRole("button", { name: "Swap Salad" })).toHaveFocus());
	});

	it("moves focus to the swapped recipe after a successful swap", async () => {
		const user = userEvent.setup();
		const salad: PlanItemSummary = { ...soup, recipeId: 13, title: "Salad", portions: null };
		vi.mocked(api.swapPlanItem).mockResolvedValue(plan({ items: [stew, salad] }));
		render(<PlanDetail initialPlan={plan()} />);

		await user.click(screen.getByRole("button", { name: "Swap Soup" }));
		await user.click(await screen.findByRole("button", { name: /Salad/ }));
		await waitFor(() => expect(screen.getByRole("button", { name: "Swap Salad" })).toHaveFocus());
	});

	it("moves focus to a remaining recipe after another tab already removed one", async () => {
		const user = userEvent.setup();
		vi.mocked(api.removePlanItem).mockRejectedValue(
			new ApiError(
				"This feature isn't available right now. Please try again later.",
				404,
				"Not Found",
				JSON.stringify({ error: "Plan item not found" }),
			),
		);
		vi.mocked(api.getPlan).mockResolvedValue(plan({ items: [stew] }));
		render(<PlanDetail initialPlan={plan()} />);

		await user.click(screen.getByRole("button", { name: "Remove Soup" }));
		await user.click(screen.getByRole("button", { name: "Remove recipe" }));
		await waitFor(() => expect(screen.getByRole("button", { name: "Swap Stew" })).toHaveFocus());
	});

	it("waits to move focus until the recipe buttons are enabled again", async () => {
		const user = userEvent.setup();
		let finishRemove: ((value: Plan) => void) | undefined;
		vi.mocked(api.removePlanItem).mockImplementation(
			() =>
				new Promise((resolve) => {
					finishRemove = resolve;
				}),
		);
		render(<PlanDetail initialPlan={plan()} />);

		await user.click(screen.getByRole("button", { name: "Remove Soup" }));
		await user.click(screen.getByRole("button", { name: "Remove recipe" }));
		expect(screen.getByRole("button", { name: "Swap Stew" })).toBeDisabled();
		expect(screen.getByRole("button", { name: "Add recipe" })).toBeDisabled();

		finishRemove?.(plan({ items: [stew] }));
		await waitFor(() => {
			const swapStew = screen.getByRole("button", { name: "Swap Stew" });
			expect(swapStew).not.toBeDisabled();
			expect(swapStew).toHaveFocus();
		});
		expect(screen.getByRole("button", { name: "Add recipe" })).not.toHaveFocus();
	});

	it("shows the missing-recipe message in a live alert", async () => {
		const user = userEvent.setup();
		vi.mocked(api.removePlanItem).mockRejectedValue(
			new ApiError(
				"This feature isn't available right now. Please try again later.",
				404,
				"Not Found",
				JSON.stringify({ error: "Plan item not found" }),
			),
		);
		vi.mocked(api.getPlan).mockResolvedValue(plan({ items: [stew] }));
		render(<PlanDetail initialPlan={plan()} />);

		await user.click(screen.getByRole("button", { name: "Remove Soup" }));
		await user.click(screen.getByRole("button", { name: "Remove recipe" }));
		const alert = await screen.findByRole("alert");
		expect(alert).toHaveTextContent("That recipe is no longer on this plan.");
		expect(alert.className).toContain("fixed");
	});
});
