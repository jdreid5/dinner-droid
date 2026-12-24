import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import type { ShoppingListItem } from "@/app/types/recipe";
import {
	buildPlainTextList,
	calculateProgress,
	copyListText,
	filterPantryItems,
	shareListText,
	shoppingItemKey,
	shouldUseShare,
} from "./shoppingListHelpers";

const mockShoppingItems: ShoppingListItem[] = [
	{ name: "chicken breast", qty: 500, unit: "g", isPantry: false },
	{ name: "onions", qty: 2, unit: null, isPantry: false },
	{ name: "tomatoes", qty: 400, unit: "g", isPantry: false },
];

const mockPantryItems: ShoppingListItem[] = [
	{ name: "salt", qty: null, unit: null, isPantry: true },
	{ name: "pepper", qty: null, unit: null, isPantry: true },
];

const itemKey = (item: ShoppingListItem) => `${item.name}|${item.unit ?? ""}`;

describe("buildPlainTextList", () => {
	it("builds list with shopping and pantry items", () => {
		const text = buildPlainTextList(mockShoppingItems, mockPantryItems, 2);
		
		expect(text).toContain("Shopping List - 2 portions");
		expect(text).toContain("• 500 g chicken breast");
		expect(text).toContain("• 2 onions");
		expect(text).toContain("• 400 g tomatoes");
		expect(text).toContain("Pantry Items:");
		expect(text).toContain("• salt");
		expect(text).toContain("• pepper");
	});

	it("builds list with only shopping items", () => {
		const text = buildPlainTextList(mockShoppingItems, [], 4);
		
		expect(text).toContain("Shopping List - 4 portions");
		expect(text).toContain("• 500 g chicken breast");
		expect(text).not.toContain("Pantry Items:");
	});

	it("builds list with only pantry items", () => {
		const text = buildPlainTextList([], mockPantryItems, 2);
		
		expect(text).toContain("Shopping List - 2 portions");
		expect(text).toContain("Pantry Items:");
		expect(text).toContain("• salt");
	});

	it("builds empty list", () => {
		const text = buildPlainTextList([], [], 2);
		
		expect(text).toContain("Shopping List - 2 portions");
		expect(text).not.toContain("Pantry Items:");
		expect(text).not.toContain("Extras:");
	});

	it("adds an Extras section after recipe items and before pantry items", () => {
		const text = buildPlainTextList(mockShoppingItems, mockPantryItems, 2, [
			{ id: 1, name: "Milk", qtyText: "2 pints" },
			{ id: 2, name: "Bin bags", qtyText: null },
		]);
		expect(text).toContain("Extras:");
		expect(text).toContain("• Milk (2 pints)");
		expect(text).toContain("• Bin bags");
		expect(text).not.toContain("null");
		expect(text.indexOf("tomatoes")).toBeLessThan(text.indexOf("Extras:"));
		expect(text.indexOf("Extras:")).toBeLessThan(text.indexOf("Pantry Items:"));
	});

	it("handles items without units", () => {
		const items: ShoppingListItem[] = [
			{ name: "eggs", qty: 6, unit: null, isPantry: false },
		];
		const text = buildPlainTextList(items, [], 2);
		
		expect(text).toContain("• 6 eggs");
	});
});

describe("calculateProgress", () => {
	const allItems = [...mockShoppingItems, ...mockPantryItems];

	it("counts all checked items when pantry visible", () => {
		const checked = new Set([
			itemKey(mockShoppingItems[0]),
			itemKey(mockShoppingItems[1]),
			itemKey(mockPantryItems[0]),
		]);

		const result = calculateProgress(allItems, checked, false, itemKey);
		
		expect(result.totalItems).toBe(5);
		expect(result.checkedCount).toBe(3);
	});

	it("excludes pantry items when hidden", () => {
		const checked = new Set([
			itemKey(mockShoppingItems[0]),
			itemKey(mockShoppingItems[1]),
			itemKey(mockPantryItems[0]),
		]);

		const result = calculateProgress(allItems, checked, true, itemKey);
		
		expect(result.totalItems).toBe(3);
		expect(result.checkedCount).toBe(2);
	});

	it("handles no items checked", () => {
		const checked = new Set<string>();

		const result = calculateProgress(allItems, checked, false, itemKey);
		
		expect(result.totalItems).toBe(5);
		expect(result.checkedCount).toBe(0);
	});

	it("handles all items checked", () => {
		const checked = new Set(allItems.map(itemKey));

		const result = calculateProgress(allItems, checked, false, itemKey);
		
		expect(result.totalItems).toBe(5);
		expect(result.checkedCount).toBe(5);
	});

	it("handles empty item list", () => {
		const checked = new Set<string>();

		const result = calculateProgress([], checked, false, itemKey);
		
		expect(result.totalItems).toBe(0);
		expect(result.checkedCount).toBe(0);
	});
});

describe("filterPantryItems", () => {
	const allItems = [...mockShoppingItems, ...mockPantryItems];

	it("separates shopping and pantry items when pantry visible", () => {
		const result = filterPantryItems(allItems, false);
		
		expect(result.shoppingItems).toHaveLength(3);
		expect(result.pantryItems).toHaveLength(2);
		expect(result.shoppingItems.every(i => !i.isPantry)).toBe(true);
		expect(result.pantryItems.every(i => i.isPantry)).toBe(true);
	});

	it("hides pantry items when hidePantry is true", () => {
		const result = filterPantryItems(allItems, true);
		
		expect(result.shoppingItems).toHaveLength(3);
		expect(result.pantryItems).toHaveLength(0);
	});

	it("handles empty list", () => {
		const result = filterPantryItems([], false);
		
		expect(result.shoppingItems).toHaveLength(0);
		expect(result.pantryItems).toHaveLength(0);
	});

	it("handles list with only shopping items", () => {
		const result = filterPantryItems(mockShoppingItems, false);
		
		expect(result.shoppingItems).toHaveLength(3);
		expect(result.pantryItems).toHaveLength(0);
	});

	it("handles list with only pantry items", () => {
		const result = filterPantryItems(mockPantryItems, false);
		
		expect(result.shoppingItems).toHaveLength(0);
		expect(result.pantryItems).toHaveLength(2);
	});
});

describe("shouldUseShare", () => {
	const originalNavigator = global.navigator;

	beforeEach(() => {
		Object.defineProperty(global, "navigator", {
			value: {},
			writable: true,
			configurable: true,
		});
	});

	afterEach(() => {
		Object.defineProperty(global, "navigator", {
			value: originalNavigator,
			writable: true,
			configurable: true,
		});
	});

	it("returns true when navigator.share exists", () => {
		Object.defineProperty(global, "navigator", {
			value: { share: vi.fn() },
			writable: true,
			configurable: true,
		});

		expect(shouldUseShare()).toBe(true);
	});

	it("returns false when navigator.share does not exist", () => {
		Object.defineProperty(global, "navigator", {
			value: {},
			writable: true,
			configurable: true,
		});

		expect(shouldUseShare()).toBe(false);
	});

	it("returns false when navigator is undefined", () => {
		Object.defineProperty(global, "navigator", {
			value: undefined,
			writable: true,
			configurable: true,
		});

		expect(shouldUseShare()).toBe(false);
	});

	it("returns false when share is not a function", () => {
		Object.defineProperty(global, "navigator", {
			value: { share: undefined },
			writable: true,
			configurable: true,
		});

		expect(shouldUseShare()).toBe(false);
	});
});

describe("shoppingItemKey", () => {
	it("includes the unit so the same name in two units stays distinct", () => {
		expect(shoppingItemKey({ name: "chicken breast", unit: "g" })).toBe("chicken breast|g");
		expect(shoppingItemKey({ name: "onions", unit: null })).toBe("onions|");
		expect(
			shoppingItemKey({
				name: "chicken breast",
				unit: "g",
				private: true,
				userIngredientId: 4,
			}),
		).toBe("private:4|g");
	});
});

describe("copyListText and shareListText", () => {
	const originalNavigator = global.navigator;

	afterEach(() => {
		Object.defineProperty(global, "navigator", {
			value: originalNavigator,
			writable: true,
			configurable: true,
		});
	});

	it("copies text with the clipboard API", async () => {
		const writeText = vi.fn().mockResolvedValue(undefined);
		Object.defineProperty(global, "navigator", {
			value: { clipboard: { writeText } },
			writable: true,
			configurable: true,
		});

		await expect(copyListText("eggs")).resolves.toBe(true);
		expect(writeText).toHaveBeenCalledWith("eggs");
	});

	it("returns false when the clipboard write fails", async () => {
		Object.defineProperty(global, "navigator", {
			value: { clipboard: { writeText: vi.fn().mockRejectedValue(new Error("denied")) } },
			writable: true,
			configurable: true,
		});

		await expect(copyListText("eggs")).resolves.toBe(false);
	});

	it("returns false when the clipboard API is missing", async () => {
		Object.defineProperty(global, "navigator", {
			value: {},
			writable: true,
			configurable: true,
		});

		await expect(copyListText("eggs")).resolves.toBe(false);
	});

	it("shares when navigator.share succeeds", async () => {
		const share = vi.fn().mockResolvedValue(undefined);
		const writeText = vi.fn();
		Object.defineProperty(global, "navigator", {
			value: { share, clipboard: { writeText } },
			writable: true,
			configurable: true,
		});

		await expect(shareListText("Title", "body")).resolves.toBe("shared");
		expect(share).toHaveBeenCalledWith({ title: "Title", text: "body" });
		expect(writeText).not.toHaveBeenCalled();
	});

	it("does not copy when the user dismisses the share sheet", async () => {
		const abort = new Error("dismissed");
		abort.name = "AbortError";
		const writeText = vi.fn();
		Object.defineProperty(global, "navigator", {
			value: { share: vi.fn().mockRejectedValue(abort), clipboard: { writeText } },
			writable: true,
			configurable: true,
		});

		await expect(shareListText("Title", "body")).resolves.toBe("cancelled");
		expect(writeText).not.toHaveBeenCalled();
	});

	it("copies when share throws for another reason", async () => {
		const writeText = vi.fn().mockResolvedValue(undefined);
		Object.defineProperty(global, "navigator", {
			value: {
				share: vi.fn().mockRejectedValue(new Error("unavailable")),
				clipboard: { writeText },
			},
			writable: true,
			configurable: true,
		});

		await expect(shareListText("Title", "body")).resolves.toBe("copied");
		expect(writeText).toHaveBeenCalledWith("body");
	});

	it("copies when share is unavailable", async () => {
		const writeText = vi.fn().mockResolvedValue(undefined);
		Object.defineProperty(global, "navigator", {
			value: { clipboard: { writeText } },
			writable: true,
			configurable: true,
		});

		await expect(shareListText("Title", "body")).resolves.toBe("copied");
		expect(writeText).toHaveBeenCalledWith("body");
	});

	it("returns failed when share and copy both fail", async () => {
		Object.defineProperty(global, "navigator", {
			value: {
				share: vi.fn().mockRejectedValue(new Error("unavailable")),
				clipboard: { writeText: vi.fn().mockRejectedValue(new Error("denied")) },
			},
			writable: true,
			configurable: true,
		});

		await expect(shareListText("Title", "body")).resolves.toBe("failed");
	});
});
