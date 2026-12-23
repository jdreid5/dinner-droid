import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import ShoppingList from "./ShoppingList";
import * as api from "@/lib/api";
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
});
