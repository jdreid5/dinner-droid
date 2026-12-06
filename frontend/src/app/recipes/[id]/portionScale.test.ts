import { describe, expect, it } from "vitest";
import {
	DEFAULT_SERVINGS,
	STANDARD_PORTION_OPTIONS,
	portionOptions,
	resolveBaseServings,
	scaleQuantity,
} from "./portionScale";

describe("resolveBaseServings", () => {
	it("keeps a positive servings count", () => {
		expect(resolveBaseServings(2)).toBe(2);
		expect(resolveBaseServings(4)).toBe(4);
		expect(resolveBaseServings(6)).toBe(6);
		expect(resolveBaseServings(1)).toBe(1);
		expect(resolveBaseServings(2.5)).toBe(2.5);
	});

	it("falls back to 2 when servings is missing", () => {
		expect(DEFAULT_SERVINGS).toBe(2);
		expect(resolveBaseServings(null)).toBe(2);
		expect(resolveBaseServings(undefined)).toBe(2);
	});

	it("falls back to 2 when servings is invalid", () => {
		expect(resolveBaseServings(0)).toBe(2);
		expect(resolveBaseServings(-4)).toBe(2);
		expect(resolveBaseServings(Number.NaN)).toBe(2);
		expect(resolveBaseServings(Number.POSITIVE_INFINITY)).toBe(2);
		expect(resolveBaseServings(Number.NEGATIVE_INFINITY)).toBe(2);
	});
});

describe("scaleQuantity", () => {
	describe("servings of 2", () => {
		it.each([
			[200, 1, 100],
			[200, 2, 200],
			[200, 3, 300],
			[200, 4, 400],
			[200, 5, 500],
			[180, 1, 90],
			[180, 2, 180],
			[180, 4, 360],
			[1, 1, 0.5],
			[1, 2, 1],
			[1, 3, 1.5],
			[1, 5, 2.5],
			[1.25, 1, 0.63],
			[1.25, 2, 1.25],
			[1.25, 4, 2.5],
		])("scales %s at %s portions to %s", (qty, portions, expected) => {
			expect(scaleQuantity(qty, false, portions, 2)).toBe(expected);
		});
	});

	describe("servings of 4 viewed at 2, 4, and 6 portions", () => {
		it.each([
			[400, 2, 200],
			[400, 4, 400],
			[400, 6, 600],
			[180, 2, 90],
			[180, 4, 180],
			[180, 6, 270],
			[2, 2, 1],
			[2, 4, 2],
			[2, 6, 3],
			[1, 2, 0.5],
			[1, 4, 1],
			[1, 6, 1.5],
		])("scales %s at %s portions to %s", (qty, portions, expected) => {
			expect(scaleQuantity(qty, false, portions, 4)).toBe(expected);
		});

		it("uses the recipe servings rather than a fixed base of 2", () => {
			expect(scaleQuantity(400, false, 4, 4)).toBe(400);
			expect(scaleQuantity(400, false, 6, 4)).toBe(600);
		});
	});

	describe("null and invalid servings", () => {
		const bases = [null, undefined, 0, -3, Number.NaN, Number.POSITIVE_INFINITY] as const;

		it.each(bases)("scales from 2 when servings is %s", (servings) => {
			expect(scaleQuantity(200, false, 2, servings)).toBe(200);
			expect(scaleQuantity(200, false, 4, servings)).toBe(400);
			expect(scaleQuantity(180, false, 1, servings)).toBe(90);
			expect(scaleQuantity(1, false, 1, servings)).toBe(0.5);
		});
	});

	describe("non-integer rounding", () => {
		it("rounds to two decimal places and keeps whole numbers whole", () => {
			expect(scaleQuantity(100, false, 2, 3)).toBe(66.67);
			expect(scaleQuantity(1, false, 1, 3)).toBe(0.33);
			expect(scaleQuantity(1, false, 2, 3)).toBe(0.67);
			expect(scaleQuantity(2, false, 1, 3)).toBe(0.67);
			expect(scaleQuantity(10, false, 1, 6)).toBe(1.67);
			expect(scaleQuantity(1, false, 1, 8)).toBe(0.13);
			expect(scaleQuantity(1.25, false, 1, 2)).toBe(0.63);
			expect(scaleQuantity(0.1, false, 3, 1)).toBe(0.3);
			expect(scaleQuantity(300, false, 2, 4)).toBe(150);
			expect(scaleQuantity(200, false, 2, 2)).toBe(200);
			expect(String(scaleQuantity(200, false, 4, 2))).toBe("400");
		});
	});

	describe("missing quantities", () => {
		it("treats a missing non-pantry quantity as 1 before scaling", () => {
			expect(scaleQuantity(null, false, 2, 2)).toBe(1);
			expect(scaleQuantity(null, false, 4, 2)).toBe(2);
			expect(scaleQuantity(null, false, 1, 2)).toBe(0.5);
			expect(scaleQuantity(null, false, 2, 4)).toBe(0.5);
			expect(scaleQuantity(null, false, 4, 4)).toBe(1);
			expect(scaleQuantity(null, false, 6, 4)).toBe(1.5);
			expect(scaleQuantity(null, false, 4, null)).toBe(2);
		});

		it("leaves a pantry item with no quantity unquantified", () => {
			expect(scaleQuantity(null, true, 2, 2)).toBeNull();
			expect(scaleQuantity(null, true, 4, 2)).toBeNull();
			expect(scaleQuantity(null, true, 2, 4)).toBeNull();
			expect(scaleQuantity(null, true, 6, 4)).toBeNull();
			expect(scaleQuantity(null, true, 5, null)).toBeNull();
			expect(scaleQuantity(null, true, 3, 0)).toBeNull();
		});
	});
});

describe("portionOptions", () => {
	it("uses 1 through 5 when servings is already in that range", () => {
		for (const servings of [1, 2, 3, 4, 5]) {
			expect(portionOptions(servings)).toEqual(STANDARD_PORTION_OPTIONS);
		}
	});

	it("uses 1 through 5 when servings falls back to 2", () => {
		expect(portionOptions(null)).toEqual(STANDARD_PORTION_OPTIONS);
		expect(portionOptions(undefined)).toEqual(STANDARD_PORTION_OPTIONS);
		expect(portionOptions(0)).toEqual(STANDARD_PORTION_OPTIONS);
		expect(portionOptions(-8)).toEqual(STANDARD_PORTION_OPTIONS);
		expect(portionOptions(Number.NaN)).toEqual(STANDARD_PORTION_OPTIONS);
	});

	it("includes an out-of-range servings value in ascending order", () => {
		expect(portionOptions(6)).toEqual([1, 2, 3, 4, 5, 6]);
		expect(portionOptions(8)).toEqual([1, 2, 3, 4, 5, 8]);
		expect(portionOptions(10)).toEqual([1, 2, 3, 4, 5, 10]);
		expect(portionOptions(0.5)).toEqual([0.5, 1, 2, 3, 4, 5]);
	});

	it("includes a servings value that is not one of the standard choices", () => {
		expect(portionOptions(2.5)).toEqual([1, 2, 2.5, 3, 4, 5]);
	});

	it("does not change the standard choices when adding a servings value", () => {
		const before = [...STANDARD_PORTION_OPTIONS];
		portionOptions(8);
		expect(STANDARD_PORTION_OPTIONS).toEqual(before);
	});
});
