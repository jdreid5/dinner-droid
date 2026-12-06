/** Stored recipe quantities are written for this many people when servings is missing. */
export const DEFAULT_SERVINGS = 2;

/** Choices shown by the recipe-page portion picker. */
export const STANDARD_PORTION_OPTIONS = [1, 2, 3, 4, 5];

/**
 * Servings used as the scale base. Null, missing, and unusable values
 * (non-positive or non-finite) fall back to 2, matching the shopping-list
 * aggregator (`portions / (recipe.servings ?? 2)`).
 */
export function resolveBaseServings(servings: number | null | undefined): number {
	if (typeof servings !== "number" || !Number.isFinite(servings) || servings <= 0) {
		return DEFAULT_SERVINGS;
	}
	return servings;
}

/**
 * Scale a stored quantity from the recipe's servings to the selected portion count.
 * Non-pantry items with no quantity are treated as 1. Pantry items with no quantity
 * stay unquantified.
 */
export function scaleQuantity(
	qty: number | null,
	isPantry: boolean,
	portions: number,
	servings: number | null | undefined,
): number | null {
	const effectiveQty = qty ?? (!isPantry ? 1 : null);
	if (effectiveQty === null) return null;

	const scaled = effectiveQty * (portions / resolveBaseServings(servings));
	return Number.isInteger(scaled) ? scaled : Number(scaled.toFixed(2));
}

/**
 * Portion picker options. The usual 1–5 range is always present. A recipe
 * servings value outside that set is included so the control can show it.
 */
export function portionOptions(servings: number | null | undefined): number[] {
	const base = resolveBaseServings(servings);
	if (STANDARD_PORTION_OPTIONS.includes(base)) {
		return [...STANDARD_PORTION_OPTIONS];
	}
	return [...STANDARD_PORTION_OPTIONS, base].sort((a, b) => a - b);
}
