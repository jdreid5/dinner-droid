import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import ShoppingList from "./ShoppingList";
import * as api from "@/lib/api";
import {
	guidedProgressStorageKey,
	resetGuidedProgressCache,
} from "@/lib/guidedShopping";
import type { ShoppingListItem } from "@/app/types/recipe";

vi.mock("@/lib/api", async (importOriginal) => {
	const actual = await importOriginal<typeof import("@/lib/api")>();
	return {
		...actual,
		getShoppingList: vi.fn(),
		getProductChoices: vi.fn(),
		getMe: vi.fn(),
	};
});

const firstList: ShoppingListItem[] = [
	{ ingredientId: 102, name: "onions", qty: 2, unit: null, isPantry: false },
	{ ingredientId: 101, name: "chicken breast", qty: 500, unit: "g", isPantry: false },
	{ ingredientId: 104, name: "salt", qty: null, unit: null, isPantry: true },
];

const afterSwap: ShoppingListItem[] = [
	{ ingredientId: 102, name: "onions", qty: 5, unit: null, isPantry: false },
	{ ingredientId: 101, name: "chicken breast", qty: 500, unit: "g", isPantry: false },
	{ ingredientId: 106, name: "peppers", qty: 2, unit: null, isPantry: false },
];

function checkboxFor(text: RegExp) {
	const label = screen.getByText(text).closest("label");
	const box = label?.querySelector('input[type="checkbox"]');
	if (!(box instanceof HTMLInputElement)) throw new Error("missing checkbox");
	return box;
}

describe("shopping list ticks after a plan edit", () => {
	beforeEach(() => {
		vi.resetAllMocks();
		resetGuidedProgressCache();
		window.localStorage.clear();
		vi.mocked(api.getShoppingList).mockResolvedValue({ items: firstList });
		vi.mocked(api.getProductChoices).mockResolvedValue({ choices: [] });
	});

	it("keeps unchanged ticks, flags a larger ticked amount, and shows new items", async () => {
		const user = userEvent.setup();
		const { rerender } = render(<ShoppingList planId={9} />);
		await screen.findByText(/2 onions/i);

		await user.click(checkboxFor(/2 onions/i));
		await user.click(checkboxFor(/500 g chicken breast/i));
		expect(checkboxFor(/2 onions/i)).toBeChecked();
		expect(checkboxFor(/500 g chicken breast/i)).toBeChecked();

		vi.mocked(api.getShoppingList).mockResolvedValue({ items: afterSwap });
		rerender(<ShoppingList planId={9} key="reload" />);

		await screen.findByText(/5 onions/i);
		expect(checkboxFor(/5 onions/i)).not.toBeChecked();
		expect(screen.getByText("Needs another look")).toBeInTheDocument();
		expect(checkboxFor(/500 g chicken breast/i)).toBeChecked();
		expect(screen.getByText(/2 peppers/i)).toBeInTheDocument();
		expect(checkboxFor(/2 peppers/i)).not.toBeChecked();
	});

	it("keeps ticks stored in the previous browser format", async () => {
		window.localStorage.setItem(
			guidedProgressStorageKey(9),
			JSON.stringify({
				done: ["chicken breast|g"],
				skipped: [],
				cursorKey: null,
				phase: "shop",
			}),
		);
		render(<ShoppingList planId={9} />);
		await screen.findByText(/500 g chicken breast/i);
		expect(checkboxFor(/500 g chicken breast/i)).toBeChecked();
		expect(checkboxFor(/2 onions/i)).not.toBeChecked();
	});

	it("flags a previous-format tick after its amount later goes up", async () => {
		window.localStorage.setItem(
			guidedProgressStorageKey(9),
			JSON.stringify({
				done: ["onions|", "chicken breast|g"],
				skipped: [],
				cursorKey: null,
				phase: "shop",
			}),
		);
		const { rerender } = render(<ShoppingList planId={9} />);
		await screen.findByText(/2 onions/i);
		expect(checkboxFor(/2 onions/i)).toBeChecked();
		expect(checkboxFor(/500 g chicken breast/i)).toBeChecked();

		vi.mocked(api.getShoppingList).mockResolvedValue({ items: afterSwap });
		rerender(<ShoppingList planId={9} key="after-legacy-edit" />);

		await screen.findByText(/5 onions/i);
		expect(checkboxFor(/5 onions/i)).not.toBeChecked();
		expect(screen.getByText("Needs another look")).toBeInTheDocument();
		expect(checkboxFor(/500 g chicken breast/i)).toBeChecked();
	});

	it("does not leave guided shopping finished when a new item is added", async () => {
		const user = userEvent.setup();
		window.localStorage.setItem(
			guidedProgressStorageKey(9),
			JSON.stringify({
				done: ["onions|", "chicken breast|g", "salt|"],
				skipped: [],
				cursorKey: null,
				phase: "finished",
				checkedQty: { "onions|": 2, "chicken breast|g": 500, "salt|": null },
				lastSeenQty: { "onions|": 2, "chicken breast|g": 500, "salt|": null },
			}),
		);
		vi.mocked(api.getShoppingList).mockResolvedValue({ items: afterSwap });
		render(<ShoppingList planId={9} />);
		await screen.findByText(/5 onions/i);
		expect(checkboxFor(/5 onions/i)).not.toBeChecked();
		expect(screen.getByText("Needs another look")).toBeInTheDocument();
		expect(checkboxFor(/500 g chicken breast/i)).toBeChecked();
		expect(checkboxFor(/2 peppers/i)).not.toBeChecked();

		await user.click(screen.getByRole("button", { name: "Shop at Tesco" }));
		await user.click(screen.getByRole("button", { name: "Guided" }));

		await waitFor(() => {
			expect(screen.queryByRole("heading", { name: "Finished" })).not.toBeInTheDocument();
		});
		expect(screen.getByRole("heading", { name: /onions/i })).toBeInTheDocument();
		expect(screen.getByText("Needs another look")).toBeInTheDocument();
		expect(screen.getByText("The amount went up. Check this item again before you buy it.")).toBeInTheDocument();
		expect(screen.getByRole("button", { name: /^Done/ })).toBeInTheDocument();

		await user.click(screen.getByRole("button", { name: /^Done/ }));
		expect(screen.getByRole("heading", { name: /peppers/i })).toBeInTheDocument();
		await user.click(screen.getByRole("button", { name: /^Done/ }));
		expect(screen.getByRole("heading", { name: /Finished/ })).toBeInTheDocument();
		expect(screen.getByText("Every item is done.")).toBeInTheDocument();
	});

	it("restores a tick when portions go up and then back down", async () => {
		const user = userEvent.setup();
		const { rerender } = render(<ShoppingList planId={9} />);
		await screen.findByText(/2 onions/i);
		await user.click(checkboxFor(/2 onions/i));
		expect(checkboxFor(/2 onions/i)).toBeChecked();

		vi.mocked(api.getShoppingList).mockResolvedValue({
			items: [
				{ ingredientId: 102, name: "onions", qty: 4, unit: null, isPantry: false },
				{ ingredientId: 101, name: "chicken breast", qty: 500, unit: "g", isPantry: false },
				{ ingredientId: 104, name: "salt", qty: null, unit: null, isPantry: true },
			],
		});
		rerender(<ShoppingList planId={9} key="raised" />);
		await screen.findByText(/4 onions/i);
		expect(checkboxFor(/4 onions/i)).not.toBeChecked();
		expect(screen.getByText("Needs another look")).toBeInTheDocument();

		vi.mocked(api.getShoppingList).mockResolvedValue({ items: firstList });
		rerender(<ShoppingList planId={9} key="lowered" />);
		await screen.findByText(/2 onions/i);
		expect(checkboxFor(/2 onions/i)).toBeChecked();
		expect(screen.queryByText("Needs another look")).not.toBeInTheDocument();
	});

	it("flags an old-format tick on first open after the plan was edited", async () => {
		window.localStorage.setItem(
			guidedProgressStorageKey(9),
			JSON.stringify({
				done: ["onions|", "chicken breast|g"],
				skipped: [],
				cursorKey: null,
				phase: "finished",
				checkedQty: { "onions|": 2, "chicken breast|g": 500 },
				lastSeenQty: { "onions|": 2, "chicken breast|g": 500 },
			}),
		);
		vi.mocked(api.getShoppingList).mockResolvedValue({
			items: [
				{ ingredientId: 102, name: "onions", qty: 5, unit: null, isPantry: false },
				{ ingredientId: 101, name: "chicken breast", qty: 500, unit: "g", isPantry: false },
				{ ingredientId: 104, name: "salt", qty: null, unit: null, isPantry: true },
			],
		});
		const user = userEvent.setup();
		render(<ShoppingList planId={9} />);
		await screen.findByText(/5 onions/i);
		expect(checkboxFor(/5 onions/i)).not.toBeChecked();
		expect(checkboxFor(/500 g chicken breast/i)).toBeChecked();
		expect(screen.getByText("Needs another look")).toBeInTheDocument();

		await user.click(screen.getByRole("button", { name: "Shop at Tesco" }));
		await user.click(screen.getByRole("button", { name: "Guided" }));
		await waitFor(() => {
			expect(screen.queryByRole("heading", { name: "Finished" })).not.toBeInTheDocument();
		});
		expect(screen.getByRole("heading", { name: /onions/i })).toBeInTheDocument();
		expect(screen.getByText("Needs another look")).toBeInTheDocument();
	});

	it("flags old-format ticks when their starting amount could not be recorded", async () => {
		window.localStorage.setItem(
			guidedProgressStorageKey(9),
			JSON.stringify({
				done: ["onions|", "chicken breast|g"],
				skipped: [],
				cursorKey: null,
				phase: "shop",
				unknownQty: ["onions|", "chicken breast|g"],
			}),
		);
		render(<ShoppingList planId={9} />);
		await screen.findByText(/2 onions/i);
		expect(checkboxFor(/2 onions/i)).not.toBeChecked();
		expect(checkboxFor(/500 g chicken breast/i)).not.toBeChecked();
		expect(screen.getAllByText("Needs another look").length).toBeGreaterThan(0);
	});

	it("flags a previous-format tick after a recipe portion change on the plan page", async () => {
		window.localStorage.setItem(
			guidedProgressStorageKey(9),
			JSON.stringify({
				done: ["onions|", "chicken breast|g"],
				skipped: [],
				cursorKey: null,
				phase: "finished",
				checkedQty: { "onions|": 2, "chicken breast|g": 500 },
				lastSeenQty: { "onions|": 2, "chicken breast|g": 500 },
			}),
		);
		vi.mocked(api.getShoppingList).mockResolvedValue({
			items: [
				{ ingredientId: 102, name: "onions", qty: 5, unit: null, isPantry: false },
				{ ingredientId: 101, name: "chicken breast", qty: 500, unit: "g", isPantry: false },
				{ ingredientId: 104, name: "salt", qty: null, unit: null, isPantry: true },
			],
		});
		const user = userEvent.setup();
		render(<ShoppingList planId={9} />);
		await screen.findByText(/5 onions/i);
		expect(checkboxFor(/5 onions/i)).not.toBeChecked();
		expect(screen.getByText("Needs another look")).toBeInTheDocument();

		await user.click(screen.getByRole("button", { name: "Shop at Tesco" }));
		await user.click(screen.getByRole("button", { name: "Guided" }));
		await waitFor(() => {
			expect(screen.queryByRole("heading", { name: "Finished" })).not.toBeInTheDocument();
		});
		expect(screen.getByRole("heading", { name: /onions/i })).toBeInTheDocument();
	});

	it("returns guided shopping to Finished after overall portions go up and back down", async () => {
		const user = userEvent.setup();
		vi.mocked(api.getShoppingList).mockImplementation(async (_planId, portions = 2) => ({
			items:
				portions === 2
					? firstList
					: [
							{ ingredientId: 102, name: "onions", qty: 4, unit: null, isPantry: false },
							{ ingredientId: 101, name: "chicken breast", qty: 1000, unit: "g", isPantry: false },
							{ ingredientId: 104, name: "salt", qty: null, unit: null, isPantry: true },
						],
		}));
		render(<ShoppingList planId={9} />);
		await screen.findByText(/2 onions/i);
		await user.click(checkboxFor(/2 onions/i));
		await user.click(checkboxFor(/500 g chicken breast/i));
		await user.click(checkboxFor(/^salt$/i));

		await user.click(screen.getByRole("button", { name: "Shop at Tesco" }));
		await user.click(screen.getByRole("button", { name: "Guided" }));
		expect(screen.getByRole("heading", { name: /Finished/ })).toBeInTheDocument();

		await user.click(screen.getByRole("button", { name: "Increase portions" }));
		await waitFor(() => {
			expect(screen.queryByRole("heading", { name: "Finished" })).not.toBeInTheDocument();
		});
		expect(screen.getByRole("heading", { name: /onions/i })).toBeInTheDocument();
		expect(screen.getByText("4")).toBeInTheDocument();

		await user.click(screen.getByRole("button", { name: "Decrease portions" }));
		expect(await screen.findByRole("heading", { name: /Finished/ })).toBeInTheDocument();
		expect(screen.getByText("Every item is done.")).toBeInTheDocument();
	});
});
