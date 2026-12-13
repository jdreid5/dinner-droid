/**
 * Plan nutrition totals for the meal-plan screen.
 *
 * A recipe with every nutrient null is excluded. A missing field on a recipe
 * that has other nutrients is left out of that field's total. Neither case is
 * summed as zero. Values are per portion and are multiplied by the effective
 * portion count (the item override, or the plan-wide count when that is null).
 */

import type { RecipeNutrition } from "@/app/types/recipe";

export const NUTRITION_FIELDS = [
	"calories",
	"protein",
	"carbohydrate",
	"fat",
	"fibre",
	"salt",
] as const;

export type NutritionField = (typeof NUTRITION_FIELDS)[number];

export const EMPTY_RECIPE_NUTRITION: RecipeNutrition = {
	calories: null,
	protein: null,
	carbohydrate: null,
	fat: null,
	fibre: null,
	salt: null,
};

export type PlanNutritionItem = {
	nutrition: RecipeNutrition;
	portions: number | null;
};

export type PlanNutritionSummary = RecipeNutrition & {
	includedRecipeCount: number;
	excludedRecipeCount: number;
	omittedFieldCounts: Record<NutritionField, number>;
};

export function recipeHasNutrition(nutrition: RecipeNutrition): boolean {
	return NUTRITION_FIELDS.some((field) => nutrition[field] != null);
}

function emptyOmittedCounts(): Record<NutritionField, number> {
	return {
		calories: 0,
		protein: 0,
		carbohydrate: 0,
		fat: 0,
		fibre: 0,
		salt: 0,
	};
}

function roundNutrition(value: number): number {
	return Math.round(value * 1000) / 1000;
}

export function summarisePlanNutrition(
	items: readonly PlanNutritionItem[],
	planWidePortions: number,
): PlanNutritionSummary {
	const totals: RecipeNutrition = { ...EMPTY_RECIPE_NUTRITION };
	const omittedFieldCounts = emptyOmittedCounts();
	const contributed: Record<NutritionField, boolean> = {
		calories: false,
		protein: false,
		carbohydrate: false,
		fat: false,
		fibre: false,
		salt: false,
	};
	let includedRecipeCount = 0;
	let excludedRecipeCount = 0;
	const portionsForUnset =
		planWidePortions > 0 && Number.isFinite(planWidePortions) ? planWidePortions : 2;

	for (const item of items) {
		if (!recipeHasNutrition(item.nutrition)) {
			excludedRecipeCount += 1;
			continue;
		}
		includedRecipeCount += 1;
		const portions =
			item.portions != null && Number.isFinite(item.portions) && item.portions > 0
				? item.portions
				: portionsForUnset;
		for (const field of NUTRITION_FIELDS) {
			const value = item.nutrition[field];
			if (value == null) {
				omittedFieldCounts[field] += 1;
				continue;
			}
			contributed[field] = true;
			totals[field] = roundNutrition((totals[field] ?? 0) + value * portions);
		}
	}

	for (const field of NUTRITION_FIELDS) {
		if (!contributed[field]) totals[field] = null;
	}

	return {
		...totals,
		includedRecipeCount,
		excludedRecipeCount,
		omittedFieldCounts,
	};
}

export function nutritionExclusionNote(excludedRecipeCount: number): string | null {
	if (excludedRecipeCount <= 0) return null;
	const noun = excludedRecipeCount === 1 ? "recipe" : "recipes";
	return `excludes ${excludedRecipeCount} ${noun} without nutrition`;
}
