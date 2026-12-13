import { describe, expect, it } from "vitest";
import type { RecipeNutrition } from "@/app/types/recipe";
import { nutritionExclusionNote, summarisePlanNutrition } from "./planNutrition";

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
		expect(summary.salt).toBeNull();
		expect(summary.omittedFieldCounts.carbohydrate).toBe(1);
		expect(nutritionExclusionNote(summary.excludedRecipeCount)).toBe(
			"excludes 1 recipe without nutrition",
		);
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
		expect(summary.calories).toBe(200);
		expect(summary.protein).toBe(10);
		expect(summary.omittedFieldCounts.protein).toBe(1);
		expect(nutritionExclusionNote(0)).toBeNull();
	});

	it("keeps a stored zero and uses the plan-wide portion count when an item has no override", () => {
		const summary = summarisePlanNutrition(
			[{ nutrition: nutrition({ calories: 100, salt: 0 }), portions: null }],
			4,
		);

		expect(summary.calories).toBe(400);
		expect(summary.salt).toBe(0);
		expect(summary.excludedRecipeCount).toBe(0);
	});
});
