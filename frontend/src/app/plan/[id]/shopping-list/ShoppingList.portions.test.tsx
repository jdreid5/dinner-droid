import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import ShoppingList from "./ShoppingList";
import { ApiError } from "@/lib/api";
import * as api from "@/lib/api";
import { resetGuidedProgressCache } from "@/lib/guidedShopping";
import {
	OVERALL_PORTIONS_STORAGE_KEY,
	resetOverallPortionsCache,
} from "@/lib/portions";
import type { PlanItemSummary, ShoppingListItem } from "@/app/types/recipe";

vi.mock("@/lib/api", async (importOriginal) => {
	const actual = await importOriginal<typeof import("@/lib/api")>();
	return {
		...actual,
		getShoppingList: vi.fn(),
		getProductChoices: vi.fn(),
		updatePlanItemPortions: vi.fn(),
		getMe: vi.fn(),
	};
});

const stew: PlanItemSummary = {
	recipeId: 11,
	title: "Stew",
	imageUrl: null,
	cookMinutes: 30,
	dayIndex: 0,
	portions: null,
	servings: 4,
};

const soup: PlanItemSummary = {
	recipeId: 12,
	title: "Soup",
	imageUrl: null,
	cookMinutes: 15,
	dayIndex: 1,
	portions: null,
	servings: 2,
};

const baseItems: ShoppingListItem[] = [
	{ ingredientId: 102, name: "onions", qty: 2, unit: null, isPantry: false },
	{ ingredientId: 101, name: "chicken breast", qty: 500, unit: "g", isPantry: false },
	{ ingredientId: 104, name: "salt", qty: null, unit: null, isPantry: true },
];

const overriddenItems: ShoppingListItem[] = [
	{ ingredientId: 102, name: "onions", qty: 40, unit: null, isPantry: false },
	{ ingredientId: 101, name: "chicken breast", qty: 1500, unit: "g", isPantry: false },
	{ ingredientId: 104, name: "salt", qty: null, unit: null, isPantry: true },
];

function portionCount() {
	return screen.getByLabelText("Portion count");
}

function savedItem(recipeId: number, portions: number | null): PlanItemSummary {
	const source = recipeId === soup.recipeId ? soup : stew;
	return { ...source, portions };
}

describe("Shopping list portions", () => {
	afterEach(() => {
		vi.restoreAllMocks();
		resetOverallPortionsCache();
	});

	beforeEach(() => {
		vi.resetAllMocks();
		resetGuidedProgressCache();
		resetOverallPortionsCache();
		window.localStorage.clear();
		vi.mocked(api.getShoppingList).mockResolvedValue({ items: baseItems });
		vi.mocked(api.getProductChoices).mockResolvedValue({ choices: [] });
		vi.mocked(api.updatePlanItemPortions).mockImplementation(async (_planId, recipeId, portions) =>
			savedItem(recipeId, portions),
		);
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

	describe("overall setting persistence", () => {
		it("uses 2 when nothing is stored", async () => {
			render(<ShoppingList planId={1} />);

			expect(portionCount()).toHaveValue("2");
			await waitFor(() => expect(api.getShoppingList).toHaveBeenCalledWith(1, 2));
		});

		it("restores a valid stored value, including the boundaries", async () => {
			window.localStorage.setItem(OVERALL_PORTIONS_STORAGE_KEY, "4");
			const first = render(<ShoppingList planId={1} />);

			expect(portionCount()).toHaveValue("4");
			await waitFor(() => expect(api.getShoppingList).toHaveBeenCalledWith(1, 4));

			first.unmount();
			window.localStorage.setItem(OVERALL_PORTIONS_STORAGE_KEY, "1");
			render(<ShoppingList planId={1} />);
			expect(portionCount()).toHaveValue("1");

			window.localStorage.setItem(OVERALL_PORTIONS_STORAGE_KEY, "10");
			window.dispatchEvent(
				new StorageEvent("storage", { key: OVERALL_PORTIONS_STORAGE_KEY, newValue: "10" }),
			);
			await waitFor(() => expect(portionCount()).toHaveValue("10"));
			await waitFor(() => expect(api.getShoppingList).toHaveBeenCalledWith(1, 10));
		});

		it.each(["", " ", "0", "11", "21", "-3", "1.5", "2.0", "nope", "null", "NaN", "true", "4abc"])(
			"falls back to 2 when the stored value is %j",
			async (stored) => {
				window.localStorage.setItem(OVERALL_PORTIONS_STORAGE_KEY, stored);
				render(<ShoppingList planId={1} />);

				expect(portionCount()).toHaveValue("2");
				await waitFor(() => expect(api.getShoppingList).toHaveBeenCalledWith(1, 2));
				expect(window.localStorage.getItem(OVERALL_PORTIONS_STORAGE_KEY)).toBe(stored);
			},
		);

		it("falls back to 2 when storage cannot be read", async () => {
			vi.spyOn(Storage.prototype, "getItem").mockImplementation((key) => {
				if (key === OVERALL_PORTIONS_STORAGE_KEY) throw new Error("denied");
				return null;
			});

			render(<ShoppingList planId={1} />);

			expect(portionCount()).toHaveValue("2");
			await waitFor(() => expect(api.getShoppingList).toHaveBeenCalledWith(1, 2));
		});

		it("writes the overall setting and keeps it after a remount", async () => {
			const user = userEvent.setup();
			const first = render(<ShoppingList planId={1} />);
			await screen.findByText(/2 onions/i);

			await user.click(screen.getByRole("button", { name: "Increase portions" }));

			await waitFor(() => expect(portionCount()).toHaveValue("3"));
			expect(window.localStorage.getItem(OVERALL_PORTIONS_STORAGE_KEY)).toBe("3");
			await waitFor(() => expect(api.getShoppingList).toHaveBeenCalledWith(1, 3));

			first.unmount();
			resetGuidedProgressCache();
			render(<ShoppingList planId={1} />);
			expect(portionCount()).toHaveValue("3");
			await waitFor(() => expect(api.getShoppingList).toHaveBeenLastCalledWith(1, 3));
		});

		it("keeps the new overall value when storage writes fail", async () => {
			const user = userEvent.setup();
			render(<ShoppingList planId={1} />);
			await screen.findByText(/2 onions/i);
			vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
				throw new Error("denied");
			});

			await user.click(screen.getByRole("button", { name: "Increase portions" }));

			await waitFor(() => expect(portionCount()).toHaveValue("3"));
			await waitFor(() => expect(api.getShoppingList).toHaveBeenCalledWith(1, 3));
		});
	});

	describe("per-recipe overrides", () => {
		it("shows a labelled control that defaults to the overall setting", async () => {
			render(<ShoppingList planId={4} planItems={[stew, soup]} />);
			await screen.findByText(/500 g chicken breast/i);

			const select = screen.getByLabelText("Portions for Stew");
			expect(select).toHaveValue("");
			expect(select).toHaveClass("h-11");
			select.focus();
			expect(select).toHaveFocus();
			expect(within(select).getByRole("option", { name: "Use overall setting" })).toBeInTheDocument();
			expect(within(select).getByRole("option", { name: "20" })).toBeInTheDocument();
			expect(screen.getByText("Serves 4")).toBeInTheDocument();
			expect(screen.getByRole("heading", { name: "Recipe portions" })).toBeInTheDocument();
			expect(screen.queryByText("Override")).not.toBeInTheDocument();
		});

		it("refetches the list so the default view, checklist, guided mode, and CSV use the override", async () => {
			vi.mocked(api.getShoppingList).mockResolvedValue({ items: baseItems });
			vi.mocked(api.updatePlanItemPortions).mockImplementation(async (_planId, recipeId, portions) => {
				vi.mocked(api.getShoppingList).mockResolvedValue({ items: overriddenItems });
				return savedItem(recipeId, portions);
			});
			const user = userEvent.setup();
			let captured: Blob | null = null;
			const create = vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
				captured = blob as Blob;
				return "blob:shopping-list";
			});
			vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
			vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

			render(<ShoppingList planId={4} planItems={[{ ...stew }, { ...soup }]} />);
			await screen.findByText(/500 g chicken breast/i);
			expect(screen.getByRole("heading", { name: "Fruit and veg" })).toBeInTheDocument();
			expect(screen.getByRole("heading", { name: "Meat and fish" })).toBeInTheDocument();

			const onions = screen.getByText(/2 onions/i).closest("label")!.querySelector("input");
			await user.click(onions!);
			expect(window.localStorage.getItem("dd_guided_progress_4")).toContain("onions|");

			await user.selectOptions(screen.getByLabelText("Portions for Stew"), "6");

			await waitFor(() => expect(api.updatePlanItemPortions).toHaveBeenCalledWith(4, 11, 6));
			await screen.findByText(/1500 g chicken breast/i);
			expect(screen.getByText(/40 onions/i)).toBeInTheDocument();
			expect(screen.getByText("salt")).toBeInTheDocument();
			expect(screen.getByRole("heading", { name: "Fruit and veg" })).toBeInTheDocument();
			expect(screen.getByRole("heading", { name: "Meat and fish" })).toBeInTheDocument();
			expect(screen.getByRole("heading", { name: "Pantry Ingredients" })).toBeInTheDocument();
			expect(api.getShoppingList).toHaveBeenLastCalledWith(4, 2);
			expect(screen.getByText(/40 onions/i).closest("label")!.querySelector("input")).not.toBeChecked();
			expect(screen.getByText("Needs another look")).toBeInTheDocument();
			expect(screen.getByLabelText("Portions for Stew")).toHaveValue("6");
			expect(screen.getByText("Override")).toBeInTheDocument();

			await user.click(screen.getByRole("button", { name: "Shop at Tesco" }));
			expect(screen.getByText(/1500 g chicken breast/i)).toBeInTheDocument();
			expect(screen.getByText(/40 onions/i)).toBeInTheDocument();

			await user.click(screen.getByRole("button", { name: "Guided" }));
			expect(screen.getByRole("heading", { name: /chicken breast/i })).toBeInTheDocument();
			expect(screen.getByText("1500 g")).toBeInTheDocument();
			await user.click(screen.getByRole("button", { name: "Back to previous item" }));
			expect(screen.getByRole("heading", { name: /onions/i })).toBeInTheDocument();
			expect(screen.getByText("40")).toBeInTheDocument();
			expect(screen.getByText("Needs another look")).toBeInTheDocument();
			expect(screen.getByText("The amount went up. Check this item again before you buy it.")).toBeInTheDocument();

			await user.click(screen.getByRole("button", { name: /Export CSV/i }));
			expect(captured).toBeInstanceOf(Blob);
			const text = new TextDecoder().decode(new Uint8Array(await (captured as Blob).arrayBuffer()));
			expect(text).toContain("onions,40,\r\nchicken breast,1500,g\r\nsalt,,");
			expect(text).not.toMatch(/Fruit and veg|Recipe portions/);

			create.mockRestore();
		});

		it("refetches again when an override is cleared", async () => {
			vi.mocked(api.getShoppingList).mockResolvedValue({ items: overriddenItems });
			vi.mocked(api.updatePlanItemPortions).mockImplementation(async (_planId, recipeId, portions) => {
				vi.mocked(api.getShoppingList).mockResolvedValue({ items: baseItems });
				return savedItem(recipeId, portions);
			});
			const user = userEvent.setup();
			render(
				<ShoppingList planId={4} planItems={[{ ...stew, portions: 6 }, soup]} />,
			);

			await screen.findByText(/1500 g chicken breast/i);
			expect(screen.getByLabelText("Portions for Stew")).toHaveValue("6");

			await user.click(
				screen.getByRole("button", { name: "Reset portions for Stew to the overall setting" }),
			);

			await waitFor(() => expect(api.updatePlanItemPortions).toHaveBeenCalledWith(4, 11, null));
			await screen.findByText(/500 g chicken breast/i);
			expect(screen.getByText(/2 onions/i)).toBeInTheDocument();
			expect(screen.getByLabelText("Portions for Stew")).toHaveValue("");
			expect(screen.queryByText("Override")).not.toBeInTheDocument();
		});

		it("rolls the override back and keeps the current list when the update fails", async () => {
			vi.mocked(api.updatePlanItemPortions).mockRejectedValue(
				new ApiError("portions must be an integer from 1 to 20, or null", 400, "Bad Request", "{}"),
			);
			const user = userEvent.setup();
			render(<ShoppingList planId={4} planItems={[stew]} />);
			await screen.findByText(/500 g chicken breast/i);
			const callsBefore = vi.mocked(api.getShoppingList).mock.calls.length;

			await user.selectOptions(screen.getByLabelText("Portions for Stew"), "12");

			await waitFor(() => expect(screen.getByLabelText("Portions for Stew")).toHaveValue(""));
			expect(screen.getByRole("alert")).toHaveTextContent(
				"portions must be an integer from 1 to 20, or null",
			);
			expect(screen.getByText(/500 g chicken breast/i)).toBeInTheDocument();
			expect(vi.mocked(api.getShoppingList).mock.calls.length).toBe(callsBefore);
			expect(screen.queryByText("Override")).not.toBeInTheDocument();
		});

		it("still sends the stored overall portions when a recipe override is saved", async () => {
			window.localStorage.setItem(OVERALL_PORTIONS_STORAGE_KEY, "5");
			vi.mocked(api.getShoppingList).mockResolvedValue({ items: baseItems });
			vi.mocked(api.updatePlanItemPortions).mockImplementation(async (_planId, recipeId, portions) => {
				vi.mocked(api.getShoppingList).mockResolvedValue({ items: overriddenItems });
				return savedItem(recipeId, portions);
			});
			const user = userEvent.setup();
			render(<ShoppingList planId={4} planItems={[stew]} />);

			expect(portionCount()).toHaveValue("5");
			await screen.findByText(/500 g chicken breast/i);
			await user.selectOptions(screen.getByLabelText("Portions for Stew"), "1");

			await screen.findByText(/1500 g chicken breast/i);
			expect(api.getShoppingList).toHaveBeenLastCalledWith(4, 5);
		});
	});
});
