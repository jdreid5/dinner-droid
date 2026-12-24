import { describe, expect, it } from "vitest";
import {
	EXTRA_DUPLICATE_ERROR,
	EXTRA_LIMIT_ERROR,
	EXTRA_NAME_REQUIRED_ERROR,
	extrasFromResponse,
	extraShoppingKey,
	formatExtraCopyLine,
	isMissingPlanExtraError,
	validateExtraDraft,
} from "./planExtras";
import { ApiError } from "./api";
import { shoppingItemKey } from "./shoppingListHelpers";

describe("plan extras helpers", () => {
	it("treats a missing extras field as unknown and an empty list as none", () => {
		expect(extrasFromResponse({ items: [] })).toBeUndefined();
		expect(extrasFromResponse({ extras: [] })).toEqual([]);
		expect(extrasFromResponse({ extras: [{ id: 4, name: "Milk", qtyText: "2 pints" }] })).toEqual([
			{ id: 4, name: "Milk", qtyText: "2 pints" },
		]);
	});

	it("keys extras separately from recipe ingredients of the same name", () => {
		expect(shoppingItemKey({ name: "milk", unit: "ml" })).toBe("milk|ml");
		expect(shoppingItemKey({ name: "Milk", unit: null, extraId: 9 })).toBe(extraShoppingKey(9));
	});

	it("formats copy lines with and without an amount", () => {
		expect(formatExtraCopyLine({ id: 1, name: "Milk", qtyText: "2 pints" })).toBe("• Milk (2 pints)");
		expect(formatExtraCopyLine({ id: 2, name: "Bin bags", qtyText: null })).toBe("• Bin bags");
	});

	it("rejects a blank name, a duplicate, and a 51st extra", () => {
		expect(validateExtraDraft("  ", "", []).ok).toBe(false);
		expect(validateExtraDraft("  ", "", [])).toEqual({ ok: false, error: EXTRA_NAME_REQUIRED_ERROR });
		expect(validateExtraDraft("milk", "1 litre", [{ id: 1, name: "Milk", qtyText: "2 pints" }])).toEqual({
			ok: false,
			error: EXTRA_DUPLICATE_ERROR,
		});
		const fifty = Array.from({ length: 50 }, (_, index) => ({
			id: index + 1,
			name: `Extra ${index + 1}`,
			qtyText: null,
		}));
		expect(validateExtraDraft("One more", "", fifty)).toEqual({ ok: false, error: EXTRA_LIMIT_ERROR });
	});

	it("treats only an Extra not found response as a missing extra", () => {
		expect(
			isMissingPlanExtraError(
				new ApiError("gone", 404, "Not Found", JSON.stringify({ error: "Extra not found" })),
			),
		).toBe(true);
		expect(
			isMissingPlanExtraError(
				new ApiError("gone", 404, "Not Found", JSON.stringify({ error: "Plan not found" })),
			),
		).toBe(false);
		expect(
			isMissingPlanExtraError(
				new ApiError("gone", 404, "Not Found", "Cannot DELETE /api/plans/1/extras/2"),
			),
		).toBe(false);
	});
});
