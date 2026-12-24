import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import ShoppingList from "./ShoppingList";
import * as api from "@/lib/api";
import { ApiError } from "@/lib/api";
import {
	guidedProgressStorageKey,
	parseGuidedProgress,
	resetGuidedProgressCache,
} from "@/lib/guidedShopping";
import { snapshotLegacyTicksBeforePlanEdit } from "@/lib/legacyTickSnapshot";
import { resetOverallPortionsCache } from "@/lib/portions";
import type { PlanExtra, ShoppingListItem } from "@/app/types/recipe";

vi.mock("@/lib/api", async (importOriginal) => {
	const actual = await importOriginal<typeof import("@/lib/api")>();
	return {
		...actual,
		getShoppingList: vi.fn(),
		addPlanExtra: vi.fn(),
		removePlanExtra: vi.fn(),
		getProductChoices: vi.fn(),
		getMe: vi.fn(),
	};
});

const recipeItems: ShoppingListItem[] = [
	{ ingredientId: 201, name: "milk", qty: 200, unit: "ml", isPantry: false },
	{ ingredientId: 202, name: "onions", qty: 2, unit: null, isPantry: false },
	{ ingredientId: 203, name: "salt", qty: null, unit: null, isPantry: true },
];

const milkExtra: PlanExtra = { id: 11, name: "Milk", qtyText: "2 pints" };
const bagsExtra: PlanExtra = { id: 12, name: "Bin bags", qtyText: null };
const mysteryExtra: PlanExtra = { id: 13, name: "Spark plugs", qtyText: null };

function checkboxFor(text: RegExp) {
	const label = screen.getByText(text).closest("label");
	const box = label?.querySelector('input[type="checkbox"]');
	if (!(box instanceof HTMLInputElement)) throw new Error(`missing checkbox for ${text}`);
	return box;
}

describe("shopping list extras", () => {
	beforeEach(() => {
		vi.resetAllMocks();
		resetGuidedProgressCache();
		resetOverallPortionsCache();
		window.localStorage.clear();
		vi.mocked(api.getShoppingList).mockResolvedValue({ items: recipeItems, extras: [] });
		vi.mocked(api.getProductChoices).mockResolvedValue({ choices: [] });
		Object.defineProperty(window, "matchMedia", {
			configurable: true,
			writable: true,
			value: (query: string) => ({
				matches: false,
				media: query,
				onchange: null,
				addEventListener: () => {},
				removeEventListener: () => {},
				dispatchEvent: () => false,
			}),
		});
		Object.defineProperty(navigator, "share", {
			value: undefined,
			writable: true,
			configurable: true,
		});
		Object.defineProperty(navigator, "clipboard", {
			value: { writeText: vi.fn().mockResolvedValue(undefined) },
			writable: true,
			configurable: true,
		});
	});

	it("adds extras, places them by aisle, and keeps recipe milk on its own line", async () => {
		const user = userEvent.setup();
		vi.mocked(api.addPlanExtra)
			.mockResolvedValueOnce({ extra: milkExtra })
			.mockResolvedValueOnce({ extra: bagsExtra })
			.mockResolvedValueOnce({ extra: mysteryExtra });
		render(<ShoppingList planId={3} />);
		await screen.findByText(/200 ml milk/i);

		await user.type(screen.getByLabelText("Item name"), "Milk");
		await user.type(screen.getByLabelText("Amount (optional)"), "2 pints");
		await user.click(screen.getByRole("button", { name: "Add" }));
		expect(await screen.findByText("2 pints Milk")).toBeInTheDocument();
		expect(screen.getByText(/200 ml milk/i)).toBeInTheDocument();
		expect(screen.getAllByText("Extra")).toHaveLength(1);

		await user.type(screen.getByLabelText("Item name"), "Bin bags");
		await user.click(screen.getByRole("button", { name: "Add" }));
		expect(await screen.findByText("Bin bags")).toBeInTheDocument();

		await user.type(screen.getByLabelText("Item name"), "Spark plugs");
		await user.click(screen.getByRole("button", { name: "Add" }));
		expect(await screen.findByRole("heading", { name: "Other" })).toBeInTheDocument();
		expect(screen.getByText("Spark plugs")).toBeInTheDocument();

		const dairy = screen.getByRole("heading", { name: "Dairy and eggs" }).parentElement;
		expect(dairy?.textContent).toContain("200 ml milk");
		expect(dairy?.textContent).toContain("2 pints Milk");
		expect(dairy?.textContent?.indexOf("200 ml milk")).toBeLessThan(
			dairy?.textContent?.indexOf("2 pints Milk") ?? -1,
		);
	});

	it("does not tick a recipe ingredient when the matching extra is ticked", async () => {
		const user = userEvent.setup();
		vi.mocked(api.getShoppingList).mockResolvedValue({
			items: recipeItems,
			extras: [milkExtra],
		});
		render(<ShoppingList planId={3} />);
		await screen.findByText("2 pints Milk");

		await user.click(checkboxFor(/2 pints Milk/i));
		expect(checkboxFor(/2 pints Milk/i)).toBeChecked();
		expect(checkboxFor(/200 ml milk/i)).not.toBeChecked();
		const stored = parseGuidedProgress(window.localStorage.getItem(guidedProgressStorageKey(3)) ?? "");
		expect(stored.done).toContain("extra:11");
		expect(stored.checkedQty["extra:11"]).toBeNull();
		expect(stored.done).not.toContain("milk|ml");
	});

	it("shows a clear message for a blank name or duplicate and keeps typed text when saving fails", async () => {
		const user = userEvent.setup();
		vi.mocked(api.getShoppingList).mockResolvedValue({
			items: recipeItems,
			extras: [milkExtra],
		});
		render(<ShoppingList planId={3} />);
		await screen.findByLabelText("Item name");

		await user.click(screen.getByRole("button", { name: "Add" }));
		expect(await screen.findByRole("alert")).toHaveTextContent("Enter an item name.");

		await user.type(screen.getByLabelText("Item name"), "milk");
		await user.click(screen.getByRole("button", { name: "Add" }));
		expect(await screen.findByRole("alert")).toHaveTextContent("already on the list");
		expect(api.addPlanExtra).not.toHaveBeenCalled();

		vi.mocked(api.addPlanExtra).mockRejectedValue(new Error("Could not add that extra."));
		await user.clear(screen.getByLabelText("Item name"));
		await user.type(screen.getByLabelText("Item name"), "Coffee");
		await user.type(screen.getByLabelText("Amount (optional)"), "1 jar");
		await user.click(screen.getByRole("button", { name: "Add" }));
		expect(await screen.findByRole("alert")).toHaveTextContent("Could not add that extra.");
		expect(screen.getByLabelText("Item name")).toHaveValue("Coffee");
		expect(screen.getByLabelText("Amount (optional)")).toHaveValue("1 jar");
	});

	it("keeps an extra on the list when removing it fails", async () => {
		const user = userEvent.setup();
		vi.mocked(api.getShoppingList).mockResolvedValue({
			items: recipeItems,
			extras: [milkExtra],
		});
		vi.mocked(api.removePlanExtra).mockRejectedValue(new Error("Could not remove that extra."));
		render(<ShoppingList planId={3} />);
		await screen.findByText("2 pints Milk");

		await user.click(screen.getByRole("button", { name: "Remove Milk" }));
		expect(await screen.findByRole("alert")).toHaveTextContent("Could not remove that extra.");
		expect(screen.getByText("2 pints Milk")).toBeInTheDocument();
	});

	it("includes extras in the progress count and updates it when a ticked extra is removed", async () => {
		const user = userEvent.setup();
		vi.mocked(api.getShoppingList).mockResolvedValue({
			items: recipeItems,
			extras: [milkExtra, bagsExtra],
		});
		vi.mocked(api.removePlanExtra).mockResolvedValue({ ok: true, id: 11 });
		render(<ShoppingList planId={3} />);
		await screen.findByText("2 pints Milk");
		await user.click(screen.getByRole("button", { name: "Shop at Tesco" }));
		expect(screen.getByText("Progress: 0 of 5 items checked")).toBeInTheDocument();

		await user.click(checkboxFor(/2 pints Milk/i));
		expect(screen.getByText("Progress: 1 of 5 items checked")).toBeInTheDocument();

		await user.click(screen.getByRole("button", { name: "Remove Milk" }));
		await waitFor(() => {
			expect(screen.queryByText("2 pints Milk")).not.toBeInTheDocument();
		});
		expect(screen.getByText("Progress: 0 of 4 items checked")).toBeInTheDocument();
	});

	it("keeps extra ticks across refresh, portions, and recipe changes, and never flags another look", async () => {
		const user = userEvent.setup();
		vi.mocked(api.getShoppingList).mockResolvedValue({
			items: recipeItems,
			extras: [milkExtra],
		});
		const first = render(<ShoppingList planId={8} />);
		await screen.findByText("2 pints Milk");
		await user.click(checkboxFor(/2 pints Milk/i));
		await user.click(checkboxFor(/200 ml milk/i));

		first.unmount();
		resetGuidedProgressCache();
		vi.mocked(api.getShoppingList).mockImplementation(async (_planId, portions = 2) => ({
			items: [
				{ ingredientId: 201, name: "milk", qty: 100 * portions, unit: "ml", isPantry: false },
				{ ingredientId: 202, name: "onions", qty: portions, unit: null, isPantry: false },
				{ ingredientId: 204, name: "peppers", qty: 2, unit: null, isPantry: false },
			],
			extras: [milkExtra],
		}));
		render(<ShoppingList planId={8} />);
		await screen.findByText("2 pints Milk");
		expect(checkboxFor(/2 pints Milk/i)).toBeChecked();
		expect(screen.queryByText("Needs another look")).not.toBeInTheDocument();

		await user.click(screen.getByRole("button", { name: /Increase portions/i }));
		await screen.findByText(/300 ml milk/i);
		expect(checkboxFor(/2 pints Milk/i)).toBeChecked();
		expect(screen.getByText("2 pints Milk")).toBeInTheDocument();
		expect(screen.getByText("Needs another look")).toBeInTheDocument();
	});

	it("keeps saved extra ticks when the response has no extras field", async () => {
		window.localStorage.setItem(
			guidedProgressStorageKey(4),
			JSON.stringify({
				done: ["extra:11", "onions|"],
				skipped: [],
				cursorKey: null,
				phase: "shop",
				checkedQty: { "extra:11": null, "onions|": 2 },
				lastSeenQty: { "extra:11": null, "onions|": 2 },
				review: [],
				unknownQty: [],
			}),
		);
		vi.mocked(api.getShoppingList).mockResolvedValue({ items: recipeItems });
		const first = render(<ShoppingList planId={4} />);
		await screen.findByText(/2 onions/i);
		expect(screen.queryByText("2 pints Milk")).not.toBeInTheDocument();
		expect(parseGuidedProgress(window.localStorage.getItem(guidedProgressStorageKey(4)) ?? "").done).toEqual(
			expect.arrayContaining(["extra:11", "onions|"]),
		);

		first.unmount();
		resetGuidedProgressCache();
		vi.mocked(api.getShoppingList).mockResolvedValue({ items: recipeItems, extras: [milkExtra] });
		render(<ShoppingList planId={4} />);
		await screen.findByText("2 pints Milk");
		expect(checkboxFor(/2 pints Milk/i)).toBeChecked();
	});

	it("does not run the old-tick check when only extras are ticked", async () => {
		window.localStorage.setItem(
			guidedProgressStorageKey(5),
			JSON.stringify({
				done: ["extra:11"],
				skipped: [],
				cursorKey: null,
				phase: "shop",
				checkedQty: { "extra:11": null },
				lastSeenQty: { "extra:11": null },
				review: [],
				unknownQty: [],
			}),
		);
		await snapshotLegacyTicksBeforePlanEdit(5);
		expect(api.getShoppingList).not.toHaveBeenCalled();
	});

	it("keeps add-bar text when portions change, and ignores a slow earlier list load after an add", async () => {
		const user = userEvent.setup();
		let resolveSlow: ((value: { items: ShoppingListItem[]; extras: PlanExtra[] }) => void) | undefined;
		vi.mocked(api.getShoppingList).mockResolvedValueOnce({ items: recipeItems, extras: [] });
		render(<ShoppingList planId={6} />);
		await screen.findByLabelText("Item name");

		await user.type(screen.getByLabelText("Item name"), "Coffee");
		await user.click(screen.getByRole("button", { name: /Increase portions/i }));
		expect(screen.getByLabelText("Item name")).toHaveValue("Coffee");

		vi.mocked(api.getShoppingList).mockImplementation(
			() =>
				new Promise((resolve) => {
					resolveSlow = resolve;
				}),
		);
		await user.click(screen.getByRole("button", { name: /Increase portions/i }));
		await waitFor(() => expect(resolveSlow).toBeDefined());

		vi.mocked(api.addPlanExtra).mockResolvedValue({ extra: { id: 21, name: "Coffee", qtyText: null } });
		await user.click(screen.getByRole("button", { name: "Add" }));
		expect(await screen.findByText("Coffee")).toBeInTheDocument();
		await user.click(checkboxFor(/^Coffee$/i));
		expect(checkboxFor(/^Coffee$/i)).toBeChecked();

		resolveSlow?.({ items: recipeItems, extras: [] });
		await waitFor(() => {
			expect(screen.getByText("Coffee")).toBeInTheDocument();
		});
		expect(checkboxFor(/^Coffee$/i)).toBeChecked();
	});

	it("shows extras when there are no recipe ingredients, and can still export", async () => {
		vi.mocked(api.getShoppingList).mockResolvedValue({ items: [], extras: [bagsExtra] });
		render(<ShoppingList planId={3} />);
		expect(await screen.findByText("Bin bags")).toBeInTheDocument();
		expect(screen.queryByText(/No ingredients found/i)).not.toBeInTheDocument();
		expect(screen.getByRole("button", { name: /Export CSV/i })).toBeEnabled();
	});

	it("copies extras after recipe items and leaves the heading out when there are none", async () => {
		const user = userEvent.setup();
		vi.mocked(api.getShoppingList).mockResolvedValue({
			items: recipeItems,
			extras: [milkExtra, bagsExtra],
		});
		render(<ShoppingList planId={3} />);
		await screen.findByText("2 pints Milk");
		const writeText = vi.fn().mockResolvedValue(undefined);
		Object.defineProperty(navigator, "clipboard", {
			value: { writeText },
			writable: true,
			configurable: true,
		});
		await user.click(screen.getByRole("button", { name: /Copy/i }));
		const copied = writeText.mock.calls[0]?.[0] as string;
		expect(copied).toContain("Extras:");
		expect(copied).toContain("• Milk (2 pints)");
		expect(copied).toContain("• Bin bags");
		expect(copied).not.toContain("null");
		expect(copied.indexOf("onions")).toBeLessThan(copied.indexOf("Extras:"));
		expect(copied.indexOf("Extras:")).toBeLessThan(copied.indexOf("Pantry Items:"));

		await user.click(screen.getByLabelText(/Hide pantry items/i));
		await user.click(screen.getByRole("button", { name: /Copy/i }));
		const hiddenPantry = writeText.mock.calls.at(-1)?.[0] as string;
		expect(hiddenPantry).toContain("Extras:");
		expect(hiddenPantry).toContain("• Milk (2 pints)");
	});

	it("exports extras in the Quantity column and leaves Unit blank", async () => {
		const user = userEvent.setup();
		vi.mocked(api.getShoppingList).mockResolvedValue({
			items: recipeItems,
			extras: [
				{ id: 31, name: 'Milk, "semi"', qtyText: "2 pints" },
				{ id: 32, name: "=Bin bags", qtyText: null },
			],
		});
		let captured: Blob | null = null;
		vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
			captured = blob as Blob;
			return "blob:shopping-list";
		});
		vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
		vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

		render(<ShoppingList planId={3} />);
		await screen.findByText(/Milk, "semi"/);
		await user.click(screen.getByRole("button", { name: /Export CSV/i }));
		const text = new TextDecoder().decode(new Uint8Array(await (captured as Blob).arrayBuffer()));
		expect(text).toContain('"Milk, ""semi""",2 pints,');
		expect(text).toContain("'=Bin bags,,");
		expect(text.indexOf("onions")).toBeLessThan(text.indexOf("Milk"));
		expect(text.indexOf("Bin bags")).toBeLessThan(text.indexOf("salt"));
	});

	it("lets guided shopping finish extras, add after finished, and keep the current item", async () => {
		const user = userEvent.setup();
		vi.mocked(api.getShoppingList).mockResolvedValue({
			items: [
				{ ingredientId: 202, name: "onions", qty: 2, unit: null, isPantry: false },
			],
			extras: [],
		});
		vi.mocked(api.addPlanExtra).mockResolvedValue({ extra: bagsExtra });
		vi.mocked(api.removePlanExtra).mockResolvedValue({ ok: true, id: 12 });
		render(<ShoppingList planId={9} />);
		await screen.findByText(/2 onions/i);
		await user.click(screen.getByRole("button", { name: "Shop at Tesco" }));
		await user.click(screen.getByRole("button", { name: "Guided" }));
		expect(screen.getByRole("heading", { name: /onions/i })).toBeInTheDocument();

		await user.click(screen.getByRole("button", { name: "Done onions" }));
		expect(screen.getByRole("heading", { name: /Finished/i })).toBeInTheDocument();

		await user.type(screen.getByLabelText("Item name"), "Bin bags");
		await user.click(screen.getByRole("button", { name: "Add" }));
		expect(await screen.findByRole("heading", { name: /Bin bags/i })).toBeInTheDocument();
		expect(screen.getByText("Extra")).toBeInTheDocument();
		expect(screen.queryByRole("button", { name: /Pin product/i })).not.toBeInTheDocument();

		await user.click(screen.getByRole("button", { name: "Remove Bin bags" }));
		expect(await screen.findByRole("heading", { name: /Finished/i })).toBeInTheDocument();
	});

	it("leaves the current guided item on screen when an extra is added from an earlier aisle", async () => {
		const user = userEvent.setup();
		vi.mocked(api.getShoppingList).mockResolvedValue({
			items: [
				{ ingredientId: 202, name: "onions", qty: 2, unit: null, isPantry: false },
				{ ingredientId: 201, name: "milk", qty: 200, unit: "ml", isPantry: false },
			],
			extras: [],
		});
		vi.mocked(api.addPlanExtra).mockResolvedValue({ extra: milkExtra });
		render(<ShoppingList planId={10} />);
		await screen.findByText(/200 ml milk/i);
		await user.click(screen.getByRole("button", { name: "Shop at Tesco" }));
		await user.click(screen.getByRole("button", { name: "Guided" }));
		await user.click(screen.getByRole("button", { name: "Done onions" }));
		expect(screen.getByRole("heading", { name: /milk/i })).toBeInTheDocument();

		await user.type(screen.getByLabelText("Item name"), "Milk");
		await user.type(screen.getByLabelText("Amount (optional)"), "2 pints");
		await user.click(screen.getByRole("button", { name: "Add" }));
		await waitFor(() => expect(api.addPlanExtra).toHaveBeenCalled());
		expect(screen.getByRole("heading", { name: /^milk/i })).toBeInTheDocument();
		expect(screen.queryByText("Extra")).not.toBeInTheDocument();
	});

	it("reconciles ticks against the latest amounts when an add finishes after a portions change", async () => {
		const user = userEvent.setup();
		let resolveAdd: ((value: { extra: PlanExtra }) => void) | undefined;
		vi.mocked(api.getShoppingList).mockImplementation(async (_planId, portions = 2) => ({
			items: [
				{ ingredientId: 201, name: "milk", qty: 100 * portions, unit: "ml", isPantry: false },
				{ ingredientId: 202, name: "onions", qty: portions, unit: null, isPantry: false },
				...(portions > 2
					? [{ ingredientId: 204, name: "peppers", qty: 1, unit: null, isPantry: false }]
					: []),
			],
			extras: [],
		}));
		vi.mocked(api.addPlanExtra).mockImplementation(
			() =>
				new Promise((resolve) => {
					resolveAdd = resolve;
				}),
		);
		render(<ShoppingList planId={21} />);
		await screen.findByText(/2 onions/i);
		await user.click(checkboxFor(/2 onions/i));
		expect(checkboxFor(/2 onions/i)).toBeChecked();

		await user.type(screen.getByLabelText("Item name"), "Coffee");
		await user.click(screen.getByRole("button", { name: "Add" }));
		await waitFor(() => expect(resolveAdd).toBeDefined());

		await user.click(screen.getByRole("button", { name: /Increase portions/i }));
		await screen.findByText(/3 onions/i);
		expect(screen.getByText("Needs another look")).toBeInTheDocument();
		expect(checkboxFor(/3 onions/i)).not.toBeChecked();
		await user.click(checkboxFor(/1 peppers/i));
		expect(checkboxFor(/1 peppers/i)).toBeChecked();

		resolveAdd?.({ extra: { id: 41, name: "Coffee", qtyText: null } });
		expect(await screen.findByText("Coffee")).toBeInTheDocument();
		expect(checkboxFor(/3 onions/i)).not.toBeChecked();
		expect(screen.getByText("Needs another look")).toBeInTheDocument();
		expect(checkboxFor(/1 peppers/i)).toBeChecked();
		expect(parseGuidedProgress(window.localStorage.getItem(guidedProgressStorageKey(21)) ?? "").done).toContain(
			"peppers|",
		);
	});

	it("keeps a restored tick when a remove finishes after the amount drops back", async () => {
		const user = userEvent.setup();
		let resolveRemove: ((value: { ok: boolean; id: number }) => void) | undefined;
		vi.mocked(api.getShoppingList).mockImplementation(async (_planId, portions = 2) => ({
			items: [
				{ ingredientId: 202, name: "onions", qty: portions, unit: null, isPantry: false },
			],
			extras: [bagsExtra],
		}));
		vi.mocked(api.removePlanExtra).mockImplementation(
			() =>
				new Promise((resolve) => {
					resolveRemove = resolve;
				}),
		);
		render(<ShoppingList planId={22} />);
		await screen.findByText(/2 onions/i);
		await user.click(checkboxFor(/2 onions/i));
		await user.click(screen.getByRole("button", { name: /Increase portions/i }));
		await screen.findByText(/3 onions/i);
		expect(screen.getByText("Needs another look")).toBeInTheDocument();

		await user.click(screen.getByRole("button", { name: "Remove Bin bags" }));
		await waitFor(() => expect(resolveRemove).toBeDefined());
		await user.click(screen.getByRole("button", { name: /Decrease portions/i }));
		await screen.findByText(/2 onions/i);
		expect(checkboxFor(/2 onions/i)).toBeChecked();
		expect(screen.queryByText("Needs another look")).not.toBeInTheDocument();

		resolveRemove?.({ ok: true, id: 12 });
		await waitFor(() => {
			expect(screen.queryByText("Bin bags")).not.toBeInTheDocument();
		});
		expect(checkboxFor(/2 onions/i)).toBeChecked();
		expect(screen.queryByText("Needs another look")).not.toBeInTheDocument();
	});

	it("keeps the guided item on screen when an earlier extra is added before the first Done", async () => {
		const user = userEvent.setup();
		vi.mocked(api.getShoppingList).mockResolvedValue({
			items: [{ ingredientId: 301, name: "chicken breast", qty: 500, unit: "g", isPantry: false }],
			extras: [],
		});
		vi.mocked(api.addPlanExtra).mockResolvedValue({ extra: { id: 51, name: "Bananas", qtyText: null } });
		render(<ShoppingList planId={23} />);
		await screen.findByText(/chicken breast/i);
		await user.click(screen.getByRole("button", { name: "Shop at Tesco" }));
		await user.click(screen.getByRole("button", { name: "Guided" }));
		expect(screen.getByRole("heading", { name: /chicken breast/i })).toBeInTheDocument();

		await user.type(screen.getByLabelText("Item name"), "Bananas");
		await user.click(screen.getByRole("button", { name: "Add" }));
		await waitFor(() => expect(api.addPlanExtra).toHaveBeenCalled());
		expect(screen.getByRole("heading", { name: /chicken breast/i })).toBeInTheDocument();
		expect(screen.queryByRole("heading", { name: /Bananas/i })).not.toBeInTheDocument();

		await user.click(screen.getByRole("button", { name: "Done chicken breast" }));
		expect(screen.getByRole("heading", { name: /Bananas/i })).toBeInTheDocument();
	});

	it("returns to Finished after adding and removing an extra when something was skipped", async () => {
		const user = userEvent.setup();
		vi.mocked(api.getShoppingList).mockResolvedValue({
			items: [
				{ ingredientId: 202, name: "onions", qty: 2, unit: null, isPantry: false },
				{ ingredientId: 201, name: "milk", qty: 200, unit: "ml", isPantry: false },
			],
			extras: [],
		});
		vi.mocked(api.addPlanExtra).mockResolvedValue({ extra: bagsExtra });
		vi.mocked(api.removePlanExtra).mockResolvedValue({ ok: true, id: 12 });
		render(<ShoppingList planId={24} />);
		await screen.findByText(/200 ml milk/i);
		await user.click(screen.getByRole("button", { name: "Shop at Tesco" }));
		await user.click(screen.getByRole("button", { name: "Guided" }));
		await user.click(screen.getByRole("button", { name: "Skip onions" }));
		await user.click(screen.getByRole("button", { name: "Done milk" }));
		await user.click(screen.getByRole("button", { name: "Skip onions" }));
		expect(screen.getByRole("heading", { name: /Finished/i })).toBeInTheDocument();

		await user.type(screen.getByLabelText("Item name"), "Bin bags");
		await user.click(screen.getByRole("button", { name: "Add" }));
		expect(await screen.findByRole("heading", { name: /Bin bags/i })).toBeInTheDocument();
		await user.click(screen.getByRole("button", { name: "Remove Bin bags" }));
		expect(await screen.findByRole("heading", { name: /Finished/i })).toBeInTheDocument();
		expect(screen.getByText(/1 skipped/i)).toBeInTheDocument();
	});

	it("treats Extra not found as removed and leaves other 404s on the list", async () => {
		const user = userEvent.setup();
		vi.mocked(api.getShoppingList).mockResolvedValue({
			items: recipeItems,
			extras: [milkExtra, bagsExtra],
		});
		vi.mocked(api.removePlanExtra)
			.mockRejectedValueOnce(
				new ApiError(
					"This feature isn't available right now. Please try again later.",
					404,
					"Not Found",
					JSON.stringify({ error: "Extra not found" }),
				),
			)
			.mockRejectedValueOnce(
				new ApiError(
					"This feature isn't available right now. Please try again later.",
					404,
					"Not Found",
					JSON.stringify({ error: "Plan not found" }),
				),
			);
		render(<ShoppingList planId={25} />);
		await screen.findByText("2 pints Milk");

		await user.click(screen.getByRole("button", { name: "Remove Milk" }));
		await waitFor(() => {
			expect(screen.queryByText("2 pints Milk")).not.toBeInTheDocument();
		});
		expect(screen.getByText("Bin bags")).toBeInTheDocument();

		await user.click(screen.getByRole("button", { name: "Remove Bin bags" }));
		expect(await screen.findByRole("alert")).toHaveTextContent("This feature isn't available right now");
		expect(screen.getByText("Bin bags")).toBeInTheDocument();
	});

	it("shows a failed removal beside the item and keeps focus there", async () => {
		const user = userEvent.setup();
		vi.mocked(api.getShoppingList).mockResolvedValue({
			items: recipeItems,
			extras: [milkExtra],
		});
		vi.mocked(api.removePlanExtra).mockRejectedValue(new Error("Could not remove that extra."));
		render(<ShoppingList planId={26} />);
		await screen.findByText("2 pints Milk");

		const remove = screen.getByRole("button", { name: "Remove Milk" });
		await user.click(remove);
		const alert = await screen.findByRole("alert");
		expect(alert).toHaveTextContent("Could not remove that extra.");
		expect(alert.closest("li")?.textContent).toContain("2 pints Milk");
		expect(screen.getByRole("status")).toHaveTextContent("Could not remove that extra.");
		await waitFor(() => {
			expect(screen.getByRole("button", { name: "Remove Milk" })).toHaveFocus();
		});
		expect(screen.getByLabelText("Item name")).not.toHaveFocus();
	});

	it("moves guided focus to the next item after removing the extra on screen", async () => {
		const user = userEvent.setup();
		vi.mocked(api.getShoppingList).mockResolvedValue({
			items: [{ ingredientId: 202, name: "onions", qty: 2, unit: null, isPantry: false }],
			extras: [bagsExtra],
		});
		vi.mocked(api.removePlanExtra).mockResolvedValue({ ok: true, id: 12 });
		render(<ShoppingList planId={27} />);
		await screen.findByText(/2 onions/i);
		await user.click(screen.getByRole("button", { name: "Shop at Tesco" }));
		await user.click(screen.getByRole("button", { name: "Guided" }));
		await user.click(screen.getByRole("button", { name: "Done onions" }));
		expect(screen.getByRole("heading", { name: /Bin bags/i })).toBeInTheDocument();

		await user.click(screen.getByRole("button", { name: "Remove Bin bags" }));
		const finished = await screen.findByRole("heading", { name: /Finished/i });
		expect(finished).toHaveFocus();
		expect(screen.getByLabelText("Item name")).not.toHaveFocus();
	});

	it("keeps text typed while an add is saving", async () => {
		const user = userEvent.setup();
		let resolveAdd: ((value: { extra: PlanExtra }) => void) | undefined;
		vi.mocked(api.addPlanExtra).mockImplementation(
			() =>
				new Promise((resolve) => {
					resolveAdd = resolve;
				}),
		);
		render(<ShoppingList planId={28} />);
		await screen.findByLabelText("Item name");
		await user.type(screen.getByLabelText("Item name"), "Coffee");
		await user.click(screen.getByRole("button", { name: "Add" }));
		await waitFor(() => expect(resolveAdd).toBeDefined());
		await user.clear(screen.getByLabelText("Item name"));
		await user.type(screen.getByLabelText("Item name"), "Tea");
		await user.type(screen.getByLabelText("Amount (optional)"), "1 box");
		resolveAdd?.({ extra: { id: 61, name: "Coffee", qtyText: null } });
		expect(await screen.findByText("Coffee")).toBeInTheDocument();
		expect(screen.getByLabelText("Item name")).toHaveValue("Tea");
		expect(screen.getByLabelText("Amount (optional)")).toHaveValue("1 box");
	});

	it("shows the validation message for a pasted name or amount that is too long", async () => {
		const user = userEvent.setup();
		render(<ShoppingList planId={29} />);
		await screen.findByLabelText("Item name");
		await user.click(screen.getByLabelText("Item name"));
		await user.paste("n".repeat(81));
		expect(screen.getByLabelText("Item name")).toHaveValue("n".repeat(81));
		await user.click(screen.getByRole("button", { name: "Add" }));
		expect(await screen.findByRole("alert")).toHaveTextContent("Name must be 80 characters or fewer.");

		await user.clear(screen.getByLabelText("Item name"));
		await user.type(screen.getByLabelText("Item name"), "Coffee");
		await user.click(screen.getByLabelText("Amount (optional)"));
		await user.paste("a".repeat(41));
		expect(screen.getByLabelText("Amount (optional)")).toHaveValue("a".repeat(41));
		await user.click(screen.getByRole("button", { name: "Add" }));
		expect(await screen.findByRole("alert")).toHaveTextContent("Amount must be 40 characters or fewer.");
		expect(screen.getByLabelText("Amount (optional)")).toHaveFocus();
		expect(screen.getByLabelText("Amount (optional)")).toHaveAttribute("aria-invalid", "true");
		expect(screen.getByLabelText("Item name")).not.toHaveAttribute("aria-invalid", "true");
		expect(api.addPlanExtra).not.toHaveBeenCalled();
	});

	it("lets a second extra be removed while another removal is still running", async () => {
		const user = userEvent.setup();
		const resolvers = new Map<number, (value: { ok: boolean; id: number }) => void>();
		vi.mocked(api.getShoppingList).mockResolvedValue({
			items: recipeItems,
			extras: [milkExtra, bagsExtra],
		});
		vi.mocked(api.removePlanExtra).mockImplementation(
			(_planId, extraId) =>
				new Promise((resolve) => {
					resolvers.set(extraId, resolve);
				}),
		);
		render(<ShoppingList planId={30} />);
		await screen.findByText("2 pints Milk");

		await user.click(screen.getByRole("button", { name: "Remove Milk" }));
		expect(screen.getByRole("button", { name: "Remove Milk" })).toBeDisabled();
		expect(screen.getByRole("button", { name: "Remove Bin bags" })).toBeEnabled();
		await user.click(screen.getByRole("button", { name: "Remove Bin bags" }));
		await waitFor(() => expect(resolvers.size).toBe(2));

		resolvers.get(11)?.({ ok: true, id: 11 });
		resolvers.get(12)?.({ ok: true, id: 12 });
		await waitFor(() => {
			expect(screen.queryByText("2 pints Milk")).not.toBeInTheDocument();
			expect(screen.queryByText("Bin bags")).not.toBeInTheDocument();
		});
	});

	it("announces adds and removals, restores focus, and keeps recipe ticks", async () => {
		const user = userEvent.setup();
		vi.mocked(api.addPlanExtra).mockResolvedValue({ extra: bagsExtra });
		vi.mocked(api.removePlanExtra).mockResolvedValue({ ok: true, id: 12 });
		render(<ShoppingList planId={31} />);
		await screen.findByText(/2 onions/i);
		await user.click(checkboxFor(/2 onions/i));

		await user.type(screen.getByLabelText("Item name"), "Bin bags");
		await user.click(screen.getByRole("button", { name: "Add" }));
		expect(await screen.findByText("Bin bags")).toBeInTheDocument();
		expect(screen.getByRole("status")).toHaveTextContent("Added Bin bags to the shopping list.");
		expect(screen.getByLabelText("Item name")).toHaveFocus();
		expect(checkboxFor(/2 onions/i)).toBeChecked();
		expect(
			parseGuidedProgress(window.localStorage.getItem(guidedProgressStorageKey(31)) ?? "").lastSeenQty[
				"extra:12"
			],
		).toBeNull();

		await user.click(screen.getByRole("button", { name: "Remove Bin bags" }));
		await waitFor(() => {
			expect(screen.queryByText("Bin bags")).not.toBeInTheDocument();
		});
		expect(screen.getByRole("status")).toHaveTextContent("Removed Bin bags from the shopping list.");
		expect(screen.getByLabelText("Item name")).toHaveFocus();
		expect(checkboxFor(/2 onions/i)).toBeChecked();
		expect(
			parseGuidedProgress(window.localStorage.getItem(guidedProgressStorageKey(31)) ?? "").done,
		).not.toContain("extra:12");
	});

	it("shows the add rate-limit message and ignores a second add while the first is saving", async () => {
		const user = userEvent.setup();
		let resolveAdd: ((value: { extra: PlanExtra }) => void) | undefined;
		vi.mocked(api.addPlanExtra)
			.mockRejectedValueOnce(
				new ApiError(
					"Too many shopping list extras. Please try again later.",
					429,
					"Too Many Requests",
					JSON.stringify({ error: "Too many shopping list extras. Please try again later." }),
				),
			)
			.mockImplementationOnce(
				() =>
					new Promise((resolve) => {
						resolveAdd = resolve;
					}),
			);
		render(<ShoppingList planId={32} />);
		await screen.findByLabelText("Item name");

		await user.type(screen.getByLabelText("Item name"), "Coffee");
		await user.click(screen.getByRole("button", { name: "Add" }));
		expect(await screen.findByRole("alert")).toHaveTextContent(
			"Too many shopping list extras. Please try again later.",
		);
		expect(screen.getByLabelText("Item name")).toHaveValue("Coffee");

		await user.click(screen.getByRole("button", { name: "Add" }));
		await waitFor(() => expect(resolveAdd).toBeDefined());
		expect(screen.getByRole("button", { name: "Adding..." })).toBeDisabled();
		await user.keyboard("{Enter}");
		expect(api.addPlanExtra).toHaveBeenCalledTimes(2);

		resolveAdd?.({ extra: { id: 71, name: "Coffee", qtyText: null } });
		expect(await screen.findByText("Coffee")).toBeInTheDocument();
	});

	it("leaves focus in the name box when a removal finishes while the user is typing", async () => {
		const user = userEvent.setup();
		let resolveRemove: ((value: { ok: boolean; id: number }) => void) | undefined;
		const sponges: PlanExtra = { id: 14, name: "Sponges", qtyText: null };
		vi.mocked(api.getShoppingList).mockResolvedValue({
			items: recipeItems,
			extras: [milkExtra, bagsExtra, sponges],
		});
		vi.mocked(api.removePlanExtra).mockImplementation(
			() =>
				new Promise((resolve) => {
					resolveRemove = resolve;
				}),
		);
		render(<ShoppingList planId={33} />);
		await screen.findByText("2 pints Milk");

		await user.click(screen.getByRole("button", { name: "Remove Milk" }));
		await waitFor(() => expect(resolveRemove).toBeDefined());
		await user.click(screen.getByLabelText("Item name"));
		await user.type(screen.getByLabelText("Item name"), "Tea");
		resolveRemove?.({ ok: true, id: 11 });
		await waitFor(() => {
			expect(screen.queryByText("2 pints Milk")).not.toBeInTheDocument();
		});
		expect(screen.getByRole("status")).toHaveTextContent("Removed Milk from the shopping list.");
		expect(screen.getByLabelText("Item name")).toHaveFocus();
		await user.keyboard(" bags");
		expect(screen.getByLabelText("Item name")).toHaveValue("Tea bags");
		expect(api.removePlanExtra).toHaveBeenCalledTimes(1);
		expect(screen.getByText("Bin bags")).toBeInTheDocument();
	});

	it("leaves focus in the name box when a removal fails while the user is typing", async () => {
		const user = userEvent.setup();
		let rejectRemove: ((reason: Error) => void) | undefined;
		vi.mocked(api.getShoppingList).mockResolvedValue({
			items: recipeItems,
			extras: [milkExtra, bagsExtra],
		});
		vi.mocked(api.removePlanExtra).mockImplementation(
			() =>
				new Promise((_, reject) => {
					rejectRemove = reject;
				}),
		);
		render(<ShoppingList planId={34} />);
		await screen.findByText("2 pints Milk");

		await user.click(screen.getByRole("button", { name: "Remove Milk" }));
		await waitFor(() => expect(rejectRemove).toBeDefined());
		await user.click(screen.getByLabelText("Item name"));
		await user.type(screen.getByLabelText("Item name"), "Tea");
		rejectRemove?.(new Error("Could not remove that extra."));
		expect(await screen.findByRole("alert")).toHaveTextContent("Could not remove that extra.");
		expect(screen.getByRole("status")).toHaveTextContent("Could not remove that extra.");
		expect(screen.getByLabelText("Item name")).toHaveFocus();
		await user.keyboard(" ");
		expect(screen.getByLabelText("Item name")).toHaveValue("Tea ");
		expect(api.removePlanExtra).toHaveBeenCalledTimes(1);
		expect(screen.getByText("2 pints Milk")).toBeInTheDocument();
	});

	it("keeps amount text typed after an add is submitted, including the same amount", async () => {
		const user = userEvent.setup();
		let resolveAdd: ((value: { extra: PlanExtra }) => void) | undefined;
		vi.mocked(api.addPlanExtra).mockImplementation(
			() =>
				new Promise((resolve) => {
					resolveAdd = resolve;
				}),
		);
		render(<ShoppingList planId={35} />);
		await screen.findByLabelText("Item name");
		await user.type(screen.getByLabelText("Item name"), "Coffee");
		await user.type(screen.getByLabelText("Amount (optional)"), "1 box");
		await user.click(screen.getByRole("button", { name: "Add" }));
		await waitFor(() => expect(resolveAdd).toBeDefined());
		expect(screen.getByLabelText("Amount (optional)")).toHaveValue("");
		await user.click(screen.getByLabelText("Amount (optional)"));
		await user.type(screen.getByLabelText("Amount (optional)"), "1 box");
		resolveAdd?.({ extra: { id: 81, name: "Coffee", qtyText: "1 box" } });
		expect(await screen.findByText("1 box Coffee")).toBeInTheDocument();
		expect(screen.getByLabelText("Amount (optional)")).toHaveValue("1 box");
		expect(screen.getByLabelText("Amount (optional)")).toHaveFocus();
		await user.type(screen.getByLabelText("Amount (optional)"), " more");
		expect(screen.getByLabelText("Amount (optional)")).toHaveValue("1 box more");
		expect(screen.getByLabelText("Item name")).toHaveValue("");
	});

	it("leaves focus in the amount box when an add fails while the user is typing there", async () => {
		const user = userEvent.setup();
		let rejectAdd: ((reason: Error) => void) | undefined;
		vi.mocked(api.addPlanExtra).mockImplementation(
			() =>
				new Promise((_, reject) => {
					rejectAdd = reject;
				}),
		);
		render(<ShoppingList planId={36} />);
		await screen.findByLabelText("Item name");
		await user.type(screen.getByLabelText("Item name"), "Coffee");
		await user.click(screen.getByRole("button", { name: "Add" }));
		await waitFor(() => expect(rejectAdd).toBeDefined());
		await user.click(screen.getByLabelText("Amount (optional)"));
		await user.type(screen.getByLabelText("Amount (optional)"), "1 jar");
		rejectAdd?.(new Error("Could not add that extra."));
		expect(await screen.findByRole("alert")).toHaveTextContent("Coffee was not added.");
		expect(screen.getByLabelText("Amount (optional)")).toHaveFocus();
		expect(screen.getByLabelText("Amount (optional)")).toHaveValue("1 jar");
		expect(screen.getByLabelText("Item name")).toHaveValue("");
	});

	it("moves focus to a control that can take it when the next remove button is disabled", async () => {
		const user = userEvent.setup();
		const resolvers = new Map<number, (value: { ok: boolean; id: number }) => void>();
		vi.mocked(api.getShoppingList).mockResolvedValue({
			items: recipeItems,
			extras: [milkExtra, bagsExtra],
		});
		vi.mocked(api.removePlanExtra).mockImplementation(
			(_planId, extraId) =>
				new Promise((resolve) => {
					resolvers.set(extraId, resolve);
				}),
		);
		render(<ShoppingList planId={37} />);
		await screen.findByText("2 pints Milk");

		await user.click(screen.getByRole("button", { name: "Remove Milk" }));
		await user.click(screen.getByRole("button", { name: "Remove Bin bags" }));
		await waitFor(() => expect(resolvers.size).toBe(2));
		resolvers.get(11)?.({ ok: true, id: 11 });
		await waitFor(() => {
			expect(screen.queryByText("2 pints Milk")).not.toBeInTheDocument();
		});
		expect(screen.getByRole("button", { name: "Remove Bin bags" })).toBeDisabled();
		expect(screen.getByLabelText("Item name")).toHaveFocus();

		resolvers.get(12)?.({ ok: true, id: 12 });
		await waitFor(() => {
			expect(screen.queryByText("Bin bags")).not.toBeInTheDocument();
		});
	});

	it("returns guided focus to the remove button after a failed removal", async () => {
		const user = userEvent.setup();
		vi.mocked(api.getShoppingList).mockResolvedValue({
			items: [{ ingredientId: 202, name: "onions", qty: 2, unit: null, isPantry: false }],
			extras: [bagsExtra],
		});
		vi.mocked(api.removePlanExtra).mockRejectedValue(new Error("Could not remove that extra."));
		render(<ShoppingList planId={38} />);
		await screen.findByText(/2 onions/i);
		await user.click(screen.getByRole("button", { name: "Shop at Tesco" }));
		await user.click(screen.getByRole("button", { name: "Guided" }));
		await user.click(screen.getByRole("button", { name: "Done onions" }));
		expect(screen.getByRole("heading", { name: /Bin bags/i })).toBeInTheDocument();

		await user.click(screen.getByRole("button", { name: "Remove Bin bags" }));
		expect(await screen.findByRole("alert")).toHaveTextContent("Could not remove that extra.");
		await waitFor(() => {
			expect(screen.getByRole("button", { name: "Remove Bin bags" })).toHaveFocus();
		});
	});

	it("leaves guided focus in the name box when a removal finishes while the user is typing", async () => {
		const user = userEvent.setup();
		let resolveRemove: ((value: { ok: boolean; id: number }) => void) | undefined;
		vi.mocked(api.getShoppingList).mockResolvedValue({
			items: [{ ingredientId: 202, name: "onions", qty: 2, unit: null, isPantry: false }],
			extras: [bagsExtra],
		});
		vi.mocked(api.removePlanExtra).mockImplementation(
			() =>
				new Promise((resolve) => {
					resolveRemove = resolve;
				}),
		);
		render(<ShoppingList planId={39} />);
		await screen.findByText(/2 onions/i);
		await user.click(screen.getByRole("button", { name: "Shop at Tesco" }));
		await user.click(screen.getByRole("button", { name: "Guided" }));
		await user.click(screen.getByRole("button", { name: "Done onions" }));

		await user.click(screen.getByRole("button", { name: "Remove Bin bags" }));
		await waitFor(() => expect(resolveRemove).toBeDefined());
		await user.click(screen.getByLabelText("Item name"));
		await user.type(screen.getByLabelText("Item name"), "Tea");
		resolveRemove?.({ ok: true, id: 12 });
		expect(await screen.findByRole("heading", { name: /Finished/i })).toBeInTheDocument();
		expect(screen.getByText("Removed Bin bags from the shopping list.")).toBeInTheDocument();
		expect(screen.getByLabelText("Item name")).toHaveFocus();
		expect(api.removePlanExtra).toHaveBeenCalledTimes(1);
	});

	it("leaves focus in the name box when a removal finishes after an overlapping add", async () => {
		const user = userEvent.setup();
		let resolveRemove: ((value: { ok: boolean; id: number }) => void) | undefined;
		const sponges: PlanExtra = { id: 14, name: "Sponges", qtyText: null };
		vi.mocked(api.getShoppingList).mockResolvedValue({
			items: recipeItems,
			extras: [milkExtra, bagsExtra, sponges],
		});
		vi.mocked(api.removePlanExtra).mockImplementation(
			() =>
				new Promise((resolve) => {
					resolveRemove = resolve;
				}),
		);
		vi.mocked(api.addPlanExtra).mockResolvedValue({
			extra: { id: 81, name: "Tea", qtyText: null },
		});
		render(<ShoppingList planId={40} />);
		await screen.findByText("2 pints Milk");

		await user.click(screen.getByRole("button", { name: "Remove Milk" }));
		await waitFor(() => expect(resolveRemove).toBeDefined());
		await user.click(screen.getByLabelText("Item name"));
		await user.type(screen.getByLabelText("Item name"), "Tea");
		await user.keyboard("{Enter}");
		expect(await screen.findByText("Tea")).toBeInTheDocument();
		await user.type(screen.getByLabelText("Item name"), "pot");
		resolveRemove?.({ ok: true, id: 11 });
		await waitFor(() => {
			expect(screen.queryByText("2 pints Milk")).not.toBeInTheDocument();
		});
		expect(screen.getByLabelText("Item name")).toHaveFocus();
		await user.keyboard(" bags");
		expect(screen.getByLabelText("Item name")).toHaveValue("pot bags");
		expect(api.removePlanExtra).toHaveBeenCalledTimes(1);
		expect(screen.getByText("Bin bags")).toBeInTheDocument();
	});

	it("leaves focus in the name box when a removal fails after an overlapping add", async () => {
		const user = userEvent.setup();
		let rejectRemove: ((reason: Error) => void) | undefined;
		const sponges: PlanExtra = { id: 14, name: "Sponges", qtyText: null };
		vi.mocked(api.getShoppingList).mockResolvedValue({
			items: recipeItems,
			extras: [milkExtra, bagsExtra, sponges],
		});
		vi.mocked(api.removePlanExtra).mockImplementation(
			() =>
				new Promise((_, reject) => {
					rejectRemove = reject;
				}),
		);
		vi.mocked(api.addPlanExtra).mockResolvedValue({
			extra: { id: 81, name: "Tea", qtyText: null },
		});
		render(<ShoppingList planId={41} />);
		await screen.findByText("2 pints Milk");

		await user.click(screen.getByRole("button", { name: "Remove Milk" }));
		await waitFor(() => expect(rejectRemove).toBeDefined());
		await user.click(screen.getByLabelText("Item name"));
		await user.type(screen.getByLabelText("Item name"), "Tea");
		await user.keyboard("{Enter}");
		expect(await screen.findByText("Tea")).toBeInTheDocument();
		await user.type(screen.getByLabelText("Item name"), "pot");
		rejectRemove?.(new Error("Could not remove that extra."));
		expect(await screen.findByRole("alert")).toHaveTextContent("Could not remove that extra.");
		expect(screen.getByLabelText("Item name")).toHaveFocus();
		await user.keyboard(" ");
		expect(screen.getByLabelText("Item name")).toHaveValue("pot ");
		expect(api.removePlanExtra).toHaveBeenCalledTimes(1);
		expect(screen.getByText("2 pints Milk")).toBeInTheDocument();
	});

	it("does not move focus back to an earlier failed removal when another removal starts", async () => {
		const user = userEvent.setup();
		let resolveBread: ((value: { ok: boolean; id: number }) => void) | undefined;
		const breadExtra: PlanExtra = { id: 15, name: "Bread", qtyText: null };
		vi.mocked(api.getShoppingList).mockResolvedValue({
			items: recipeItems,
			extras: [milkExtra, breadExtra],
		});
		vi.mocked(api.removePlanExtra).mockImplementation((_planId, extraId) => {
			if (extraId === 11) return Promise.reject(new Error("Could not remove that extra."));
			return new Promise((resolve) => {
				resolveBread = resolve;
			});
		});
		render(<ShoppingList planId={42} />);
		await screen.findByText("2 pints Milk");

		await user.click(screen.getByRole("button", { name: "Remove Milk" }));
		expect(await screen.findByRole("alert")).toHaveTextContent("Could not remove that extra.");
		await waitFor(() => {
			expect(screen.getByRole("button", { name: "Remove Milk" })).toHaveFocus();
		});

		await user.click(screen.getByRole("button", { name: "Remove Bread" }));
		await waitFor(() => expect(resolveBread).toBeDefined());
		expect(screen.getByRole("button", { name: "Remove Milk" })).not.toHaveFocus();
		expect(screen.getByRole("button", { name: "Remove Bread" })).toBeDisabled();

		await user.click(screen.getByLabelText("Item name"));
		expect(screen.getByLabelText("Item name")).toHaveFocus();
		resolveBread?.({ ok: true, id: 15 });
		await waitFor(() => {
			expect(screen.queryByText("Bread")).not.toBeInTheDocument();
		});
		expect(screen.getByLabelText("Item name")).toHaveFocus();
		expect(screen.getByRole("button", { name: "Remove Milk" })).not.toHaveFocus();
	});

	it("does not move guided focus back to a failed removal when the view changes", async () => {
		const user = userEvent.setup();
		vi.mocked(api.getShoppingList).mockResolvedValue({
			items: [{ ingredientId: 202, name: "onions", qty: 2, unit: null, isPantry: false }],
			extras: [bagsExtra],
		});
		vi.mocked(api.removePlanExtra).mockRejectedValue(new Error("Could not remove that extra."));
		render(<ShoppingList planId={43} />);
		await screen.findByText(/2 onions/i);
		await user.click(screen.getByRole("button", { name: "Shop at Tesco" }));
		await user.click(screen.getByRole("button", { name: "Guided" }));
		await user.click(screen.getByRole("button", { name: "Done onions" }));

		await user.click(screen.getByRole("button", { name: "Remove Bin bags" }));
		expect(await screen.findByRole("alert")).toHaveTextContent("Could not remove that extra.");
		await waitFor(() => {
			expect(screen.getByRole("button", { name: "Remove Bin bags" })).toHaveFocus();
		});

		await user.click(screen.getByLabelText("Item name"));
		await user.click(screen.getByRole("button", { name: "Checklist" }));
		expect(screen.getByRole("button", { name: "Remove Bin bags" })).not.toHaveFocus();
		await user.click(screen.getByRole("button", { name: "Guided" }));
		expect(screen.getByRole("button", { name: "Remove Bin bags" })).not.toHaveFocus();
	});

	it("moves focus to the failed removal once", async () => {
		const user = userEvent.setup();
		vi.mocked(api.getShoppingList).mockResolvedValue({
			items: recipeItems,
			extras: [milkExtra, bagsExtra],
		});
		vi.mocked(api.removePlanExtra).mockRejectedValue(new Error("Could not remove that extra."));
		render(<ShoppingList planId={44} />);
		await screen.findByText("2 pints Milk");

		let rejectRemove: ((reason: Error) => void) | undefined;
		vi.mocked(api.removePlanExtra).mockImplementation(
			() =>
				new Promise((_, reject) => {
					rejectRemove = reject;
				}),
		);
		const remove = screen.getByRole("button", { name: "Remove Milk" });
		await user.click(remove);
		await waitFor(() => expect(rejectRemove).toBeDefined());
		remove.blur();
		rejectRemove?.(new Error("Could not remove that extra."));
		expect(await screen.findByRole("alert")).toHaveTextContent("Could not remove that extra.");
		await waitFor(() => {
			expect(screen.getByRole("button", { name: "Remove Milk" })).toHaveFocus();
		});
	});

	it("does not move guided heading focus again after a successful removal", async () => {
		const user = userEvent.setup();
		vi.mocked(api.getShoppingList).mockResolvedValue({
			items: [{ ingredientId: 202, name: "onions", qty: 2, unit: null, isPantry: false }],
			extras: [bagsExtra],
		});
		vi.mocked(api.removePlanExtra).mockResolvedValue({ ok: true, id: 12 });
		render(<ShoppingList planId={45} />);
		await screen.findByText(/2 onions/i);
		await user.click(screen.getByRole("button", { name: "Shop at Tesco" }));
		await user.click(screen.getByRole("button", { name: "Guided" }));
		await user.click(screen.getByRole("button", { name: "Done onions" }));
		await user.click(screen.getByRole("button", { name: "Remove Bin bags" }));
		expect(await screen.findByRole("heading", { name: /Finished/i })).toHaveFocus();

		await user.click(screen.getByLabelText("Item name"));
		await user.type(screen.getByLabelText("Item name"), "Tea");
		await user.click(screen.getByRole("button", { name: "Checklist" }));
		await user.click(screen.getByRole("button", { name: "Guided" }));
		expect(screen.getByRole("heading", { name: /Finished/i })).not.toHaveFocus();
		expect(screen.getByLabelText("Item name")).toHaveValue("Tea");
	});

	it("clears the boxes on submit and keeps the next item typed while the add is saving", async () => {
		const user = userEvent.setup();
		let resolveAdd: ((value: { extra: PlanExtra }) => void) | undefined;
		vi.mocked(api.addPlanExtra).mockImplementation(
			() =>
				new Promise((resolve) => {
					resolveAdd = resolve;
				}),
		);
		render(<ShoppingList planId={46} />);
		await screen.findByLabelText("Item name");
		await user.type(screen.getByLabelText("Item name"), "Tea");
		await user.keyboard("{Enter}");
		await waitFor(() => expect(resolveAdd).toBeDefined());
		expect(screen.getByLabelText("Item name")).toHaveValue("");
		expect(screen.getByLabelText("Item name")).toHaveFocus();
		await user.keyboard("Bread rolls");
		expect(screen.getByLabelText("Item name")).toHaveValue("Bread rolls");
		resolveAdd?.({ extra: { id: 91, name: "Tea", qtyText: null } });
		expect(await screen.findByText("Tea")).toBeInTheDocument();
		expect(screen.getByLabelText("Item name")).toHaveValue("Bread rolls");
		expect(screen.getByLabelText("Item name")).toHaveFocus();
	});

	it("keeps typing in the amount box after Enter there", async () => {
		const user = userEvent.setup();
		let resolveAdd: ((value: { extra: PlanExtra }) => void) | undefined;
		vi.mocked(api.addPlanExtra).mockImplementation(
			() =>
				new Promise((resolve) => {
					resolveAdd = resolve;
				}),
		);
		render(<ShoppingList planId={47} />);
		await screen.findByLabelText("Item name");
		await user.type(screen.getByLabelText("Item name"), "Tea");
		await user.type(screen.getByLabelText("Amount (optional)"), "1 box");
		await user.click(screen.getByLabelText("Amount (optional)"));
		await user.keyboard("{Enter}");
		await waitFor(() => expect(resolveAdd).toBeDefined());
		await user.click(screen.getByLabelText("Amount (optional)"));
		await user.keyboard("2 bags");
		resolveAdd?.({ extra: { id: 92, name: "Tea", qtyText: "1 box" } });
		expect(await screen.findByText("1 box Tea")).toBeInTheDocument();
		expect(screen.getByLabelText("Amount (optional)")).toHaveValue("2 bags");
		expect(screen.getByLabelText("Amount (optional)")).toHaveFocus();
		expect(screen.getByLabelText("Item name")).toHaveValue("");
	});

	it("restores a failed add when both boxes are still empty", async () => {
		const user = userEvent.setup();
		vi.mocked(api.addPlanExtra).mockRejectedValue(new Error("Could not add that extra."));
		render(<ShoppingList planId={48} />);
		await screen.findByLabelText("Item name");
		await user.type(screen.getByLabelText("Item name"), "Tea");
		await user.type(screen.getByLabelText("Amount (optional)"), "1 box");
		await user.click(screen.getByRole("button", { name: "Add" }));
		expect(await screen.findByRole("alert")).toHaveTextContent("Could not add that extra.");
		expect(screen.getByLabelText("Item name")).toHaveValue("Tea");
		expect(screen.getByLabelText("Amount (optional)")).toHaveValue("1 box");
	});

	it("names the item that was not added when the user has started the next one", async () => {
		const user = userEvent.setup();
		let rejectAdd: ((reason: Error) => void) | undefined;
		vi.mocked(api.addPlanExtra).mockImplementation(
			() =>
				new Promise((_, reject) => {
					rejectAdd = reject;
				}),
		);
		render(<ShoppingList planId={49} />);
		await screen.findByLabelText("Item name");
		await user.type(screen.getByLabelText("Item name"), "Tea");
		await user.click(screen.getByRole("button", { name: "Add" }));
		await waitFor(() => expect(rejectAdd).toBeDefined());
		await user.type(screen.getByLabelText("Item name"), "Bread");
		rejectAdd?.(new Error("Could not add that extra."));
		expect(await screen.findByRole("alert")).toHaveTextContent("Tea");
		expect(screen.getByLabelText("Item name")).toHaveValue("Bread");
		expect(screen.getByLabelText("Item name")).toHaveFocus();
	});

	it("does not send a second add or clear text typed while the first add is saving", async () => {
		const user = userEvent.setup();
		let resolveAdd: ((value: { extra: PlanExtra }) => void) | undefined;
		vi.mocked(api.addPlanExtra).mockImplementation(
			() =>
				new Promise((resolve) => {
					resolveAdd = resolve;
				}),
		);
		render(<ShoppingList planId={50} />);
		await screen.findByLabelText("Item name");
		await user.type(screen.getByLabelText("Item name"), "Tea");
		await user.click(screen.getByRole("button", { name: "Add" }));
		await waitFor(() => expect(resolveAdd).toBeDefined());
		await user.type(screen.getByLabelText("Item name"), "Bread");
		await user.keyboard("{Enter}");
		expect(api.addPlanExtra).toHaveBeenCalledTimes(1);
		expect(screen.getByLabelText("Item name")).toHaveValue("Bread");
		resolveAdd?.({ extra: { id: 93, name: "Tea", qtyText: null } });
		expect(await screen.findByText("Tea")).toBeInTheDocument();
		expect(screen.getByLabelText("Item name")).toHaveValue("Bread");
	});
});

const spongesExtra: PlanExtra = { id: 14, name: "Sponges", qtyText: null };

async function openOverlapList(planId: number, guided: boolean) {
	const user = userEvent.setup();
	vi.mocked(api.getShoppingList).mockResolvedValue({
		items: [{ ingredientId: 202, name: "onions", qty: 2, unit: null, isPantry: false }],
		extras: [milkExtra, bagsExtra, spongesExtra],
	});
	render(<ShoppingList planId={planId} />);
	await screen.findByText(/2 onions/i);
	if (guided) {
		await user.click(screen.getByRole("button", { name: "Shop at Tesco" }));
		await user.click(screen.getByRole("button", { name: "Guided" }));
		await user.click(screen.getByRole("button", { name: "Done onions" }));
		expect(screen.getByRole("heading", { name: /Milk/i })).toBeInTheDocument();
	} else {
		await user.click(screen.getByRole("button", { name: "Shop at Tesco" }));
		await user.click(screen.getByRole("button", { name: "Checklist" }));
	}
	return user;
}

function expectFocusSafe() {
	const active = document.activeElement;
	expect(active).not.toBe(document.body);
	expect(active?.getAttribute("aria-label") ?? "").not.toMatch(/^Remove /);
}

describe.each([
	{ guided: false, submit: "add" as const },
	{ guided: false, submit: "enter" as const },
	{ guided: true, submit: "add" as const },
	{ guided: true, submit: "enter" as const },
])("overlapping add and removal ($submit, guided=$guided)", ({ guided, submit }) => {
	beforeEach(() => {
		vi.resetAllMocks();
		resetGuidedProgressCache();
		resetOverallPortionsCache();
		window.localStorage.clear();
		vi.mocked(api.getProductChoices).mockResolvedValue({ choices: [] });
		Object.defineProperty(window, "matchMedia", {
			configurable: true,
			writable: true,
			value: (query: string) => ({
				matches: false,
				media: query,
				onchange: null,
				addEventListener: () => {},
				removeEventListener: () => {},
				dispatchEvent: () => false,
			}),
		});
	});

	it.each([
		{ first: "remove" as const, removeOk: true, addOk: true },
		{ first: "remove" as const, removeOk: true, addOk: false },
		{ first: "remove" as const, removeOk: false, addOk: true },
		{ first: "remove" as const, removeOk: false, addOk: false },
		{ first: "add" as const, removeOk: true, addOk: true },
		{ first: "add" as const, removeOk: true, addOk: false },
		{ first: "add" as const, removeOk: false, addOk: true },
		{ first: "add" as const, removeOk: false, addOk: false },
	])(
		"keeps focus off unchosen Remove buttons when $first finishes first, removeOk=$removeOk, addOk=$addOk",
		async ({ first, removeOk, addOk }) => {
			let resolveRemove: ((value: { ok: boolean; id: number }) => void) | undefined;
			let rejectRemove: ((reason: Error) => void) | undefined;
			let resolveAdd: ((value: { extra: PlanExtra }) => void) | undefined;
			let rejectAdd: ((reason: Error) => void) | undefined;
			vi.mocked(api.removePlanExtra).mockImplementation(
				() =>
					new Promise((resolve, reject) => {
						resolveRemove = resolve;
						rejectRemove = reject;
					}),
			);
			vi.mocked(api.addPlanExtra).mockImplementation(
				() =>
					new Promise((resolve, reject) => {
						resolveAdd = resolve;
						rejectAdd = reject;
					}),
			);
			const user = await openOverlapList(guided ? 60 : 70, guided);
			await user.click(screen.getByRole("button", { name: "Remove Milk" }));
			await waitFor(() => expect(resolveRemove).toBeDefined());
			await user.click(screen.getByLabelText("Item name"));
			await user.type(screen.getByLabelText("Item name"), "Tea");
			if (submit === "add") {
				await user.click(screen.getByRole("button", { name: "Add" }));
			} else {
				await user.keyboard("{Enter}");
			}
			await waitFor(() => expect(resolveAdd).toBeDefined());

			const finishRemove = () => {
				if (removeOk) resolveRemove?.({ ok: true, id: 11 });
				else rejectRemove?.(new Error("Could not remove that extra."));
			};
			const finishAdd = () => {
				if (addOk) resolveAdd?.({ extra: { id: 94, name: "Tea", qtyText: null } });
				else rejectAdd?.(new Error("Could not add that extra."));
			};
			if (first === "remove") {
				finishRemove();
				await waitFor(() => {
					if (removeOk) expect(screen.queryByRole("button", { name: "Remove Milk" })).not.toBeInTheDocument();
					else expect(screen.getByRole("alert")).toHaveTextContent("Could not remove that extra.");
				});
				expectFocusSafe();
				finishAdd();
			} else {
				finishAdd();
				await waitFor(() => {
					if (addOk) {
						expect(screen.getAllByRole("status").some((node) => node.textContent?.includes("Added Tea"))).toBe(
							true,
						);
					} else {
						expect(screen.getByRole("alert")).toHaveTextContent(/Tea|Could not add/);
					}
				});
				expectFocusSafe();
				finishRemove();
			}
			await waitFor(() => {
				if (removeOk) expect(screen.queryByRole("button", { name: "Remove Milk" })).not.toBeInTheDocument();
				else expect(screen.getAllByText(/Could not remove that extra/).length).toBeGreaterThan(0);
			});
			expectFocusSafe();
			expect(api.removePlanExtra).toHaveBeenCalledTimes(1);
			expect(api.removePlanExtra).toHaveBeenCalledWith(guided ? 60 : 70, 11);
		},
	);
});

describe("add then remove", () => {
	beforeEach(() => {
		vi.resetAllMocks();
		resetGuidedProgressCache();
		resetOverallPortionsCache();
		window.localStorage.clear();
		vi.mocked(api.getProductChoices).mockResolvedValue({ choices: [] });
		Object.defineProperty(window, "matchMedia", {
			configurable: true,
			writable: true,
			value: (query: string) => ({
				matches: false,
				media: query,
				onchange: null,
				addEventListener: () => {},
				removeEventListener: () => {},
				dispatchEvent: () => false,
			}),
		});
	});

	it("does not move focus to another Remove button when the removal finishes before the add", async () => {
		let resolveRemove: ((value: { ok: boolean; id: number }) => void) | undefined;
		let resolveAdd: ((value: { extra: PlanExtra }) => void) | undefined;
		vi.mocked(api.addPlanExtra).mockImplementation(
			() =>
				new Promise((resolve) => {
					resolveAdd = resolve;
				}),
		);
		vi.mocked(api.removePlanExtra).mockImplementation(
			() =>
				new Promise((resolve) => {
					resolveRemove = resolve;
				}),
		);
		const user = await openOverlapList(80, false);
		await user.click(screen.getByLabelText("Item name"));
		await user.type(screen.getByLabelText("Item name"), "Tea");
		await user.click(screen.getByRole("button", { name: "Add" }));
		await waitFor(() => expect(resolveAdd).toBeDefined());
		await user.click(screen.getByRole("button", { name: "Remove Milk" }));
		await waitFor(() => expect(resolveRemove).toBeDefined());
		resolveRemove?.({ ok: true, id: 11 });
		await waitFor(() => {
			expect(screen.queryByRole("button", { name: "Remove Milk" })).not.toBeInTheDocument();
		});
		expect(document.activeElement).not.toBe(document.body);
		resolveAdd?.({ extra: { id: 95, name: "Tea", qtyText: null } });
		await waitFor(() => {
			expect(screen.getAllByRole("status").some((node) => node.textContent?.includes("Added Tea"))).toBe(
				true,
			);
		});
		expect(document.activeElement).not.toBe(document.body);
		expect(api.removePlanExtra).toHaveBeenCalledTimes(1);
	});
});
