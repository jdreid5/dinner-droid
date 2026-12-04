import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import type { ShoppingListItem } from "@/app/types/recipe";
import {
	buildPlainTextList,
	calculateProgress,
	filterPantryItems,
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
});
