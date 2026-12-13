import { describe, expect, it } from "vitest";
import { summarisePlanNutrition, type RecipeNutrition } from "./planNutrition";

function nutrition(overrides: Partial<RecipeNutrition> = {}): RecipeNutrition {
	return {
		calories: null,
		protein: null,
		carbohydrate: null,
		fat: null,
		fibre: null,
		salt: null,
		...overrides,
	};
}

describe("summarisePlanNutrition", () => {
	it("excludes a recipe whose nutrition is entirely unset and does not add it as zero", () => {
		const summary = summarisePlanNutrition(
			[
				{ nutrition: nutrition({ calories: 400, protein: 20 }), portions: 2 },
				{ nutrition: nutrition(), portions: 4 },
			],
			2,
		);

		expect(summary.excludedRecipeCount).toBe(1);
		expect(summary.includedRecipeCount).toBe(1);
		expect(summary.calories).toBe(800);
		expect(summary.protein).toBe(40);
		expect(summary.carbohydrate).toBeNull();
		expect(summary.fat).toBeNull();
		expect(summary.fibre).toBeNull();
		expect(summary.salt).toBeNull();
		expect(summary.omittedFieldCounts).toEqual({
			calories: 0,
			protein: 0,
			carbohydrate: 1,
			fat: 1,
			fibre: 1,
			salt: 1,
		});
	});

	it("leaves a blank field out of the total instead of treating it as zero", () => {
		const summary = summarisePlanNutrition(
			[
				{ nutrition: nutrition({ calories: 100, protein: 10 }), portions: 1 },
				{ nutrition: nutrition({ calories: 50 }), portions: 2 },
			],
			2,
		);

		expect(summary.excludedRecipeCount).toBe(0);
		expect(summary.includedRecipeCount).toBe(2);
		expect(summary.calories).toBe(200);
		expect(summary.protein).toBe(10);
		expect(summary.omittedFieldCounts.protein).toBe(1);
		expect(summary.omittedFieldCounts.calories).toBe(0);
	});

	it("uses the plan-wide portion count when an item has no override", () => {
		const summary = summarisePlanNutrition(
			[{ nutrition: nutrition({ calories: 100, salt: 0 }), portions: null }],
			4,
		);

		expect(summary.calories).toBe(400);
		expect(summary.salt).toBe(0);
		expect(summary.excludedRecipeCount).toBe(0);
	});

	it("returns null totals when every recipe is unset", () => {
		const summary = summarisePlanNutrition(
			[
				{ nutrition: nutrition(), portions: 2 },
				{ nutrition: nutrition(), portions: null },
			],
			3,
		);

		expect(summary.includedRecipeCount).toBe(0);
		expect(summary.excludedRecipeCount).toBe(2);
		expect(summary.calories).toBeNull();
		expect(summary.protein).toBeNull();
		expect(summary.omittedFieldCounts.calories).toBe(0);
	});
});
