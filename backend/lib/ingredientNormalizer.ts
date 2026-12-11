/**
 * Ingredient name normalization for retailer search
 * 
 * Converts ingredient names from recipes into clean search terms suitable for
 * UK supermarket searches by stripping preparation instructions and common
 * qualifiers while preserving essential product information.
 */

export const PREP_WORDS = new Set([
	// Size/quality descriptors
	"large", "medium", "small", "whole", "fresh", "frozen", "dried",
	"ripe", "unripe", "firm", "soft", "good", "quality",
	
	// Preparation methods
	"chopped", "diced", "sliced", "minced", "crushed", "grated",
	"shredded", "cubed", "julienned", "halved", "quartered",
	"peeled", "trimmed", "deseeded", "cored", "pitted",
	"skinned", "deboned", "boneless",
	
	// Cooking state
	"cooked", "uncooked", "raw", "toasted", "roasted",
	
	// Temperature
	"cold", "warm", "hot", "room", "temperature",
	
	// Optional descriptors
	"optional", "plus", "extra", "for", "serving", "garnish",
]);

/**
 * Normalize an ingredient name for retailer search
 * 
 * @param name - Raw ingredient name from recipe
 * @returns Cleaned search term
 * 
 * @example
 * normalizeIngredientName("2 large onions, diced") // "onions"
 * normalizeIngredientName("fresh basil leaves") // "basil leaves"
 * normalizeIngredientName("boneless chicken breast") // "chicken breast"
 */
export function normalizeIngredientName(name: string): string {
	if (!name || typeof name !== "string") {
		return "";
	}

	let normalized = name
		.toLowerCase()
		.trim()
		// Remove content in parentheses
		.replace(/\([^)]*\)/g, "")
		// Remove quantities with optional units at the start (e.g., "2 ", "400g ", "1.5kg ")
		.replace(/^[\d\s/.]+[a-z]{0,2}\s+/, "")
		// Remove standalone quantity at start (for cases like "1boneless")
		.replace(/^\d+\s*/, "")
		// Handle comma + prep instructions at the end (", finely diced", ", chopped", etc.)
		.replace(/,\s+.*?(chopped|diced|sliced|minced|crushed|grated|shredded|cubed).*?$/, "")
		// Replace remaining commas with spaces
		.replace(/,\s+/g, " ")
		// Remove trailing punctuation
		.replace(/[;.!?]+$/, "")
		.trim();

	// Split into words and filter out standalone prep words at start/end
	const words = normalized.split(/\s+/);
	
	// Remove prep words only from the beginning
	while (words[0] !== undefined && PREP_WORDS.has(words[0])) {
		words.shift();
	}

	// Rejoin
	normalized = words.join(" ").trim();

	// Handle some common patterns
	normalized = normalized
		// "x of y" -> "y" (e.g., "tin of tomatoes" -> "tomatoes")
		.replace(/^(tin|can|jar|bottle|pack|packet|bag|box)\s+of\s+/, "")
		// Final cleanup
		.trim();

	return normalized || name.toLowerCase().trim();
}

/**
 * Round quantity to a sensible display value
 * 
 * @param qty - Raw quantity value
 * @returns Rounded quantity suitable for display
 * 
 * @example
 * roundQuantity(2.5) // 2.5
 * roundQuantity(2.333333) // 2.33
 * roundQuantity(0.125) // 0.13
 */
export function roundQuantity(qty: number | null): number | null {
	if (qty === null || typeof qty !== "number" || !Number.isFinite(qty)) {
		return null;
	}

	// For very small quantities (< 0.5), round to 2 decimal places
	if (qty < 0.5) {
		return Math.round(qty * 100) / 100;
	}

	// For small quantities (0.5 - 10), round to 1 decimal place
	if (qty < 10) {
		return Math.round(qty * 10) / 10;
	}

	// For larger quantities, round to nearest integer
	return Math.round(qty);
}

/**
 * Normalize unit names for display
 * 
 * @param unit - Raw unit string
 * @returns Normalized unit
 * 
 * @example
 * normalizeUnit("g") // "g"
 * normalizeUnit("tablespoon") // "tbsp"
 * normalizeUnit("CLOVES") // "cloves"
 */
export function normalizeUnit(unit: string | null): string | null {
	if (!unit || typeof unit !== "string") {
		return null;
	}

	const normalized = unit.toLowerCase().trim();

	// Map common variations to standard forms
	const unitMap: Record<string, string> = {
		"tablespoon": "tbsp",
		"tablespoons": "tbsp",
		"teaspoon": "tsp",
		"teaspoons": "tsp",
		"kilogram": "kg",
		"kilograms": "kg",
		"gram": "g",
		"grams": "g",
		"milliliter": "ml",
		"milliliters": "ml",
		"millilitre": "ml",
		"millilitres": "ml",
		"liter": "l",
		"liters": "l",
		"litre": "l",
		"litres": "l",
		"ounce": "oz",
		"ounces": "oz",
		"pound": "lb",
		"pounds": "lb",
	};

	return unitMap[normalized] || normalized;
}

/**
 * Format quantity and unit for display
 * 
 * @param qty - Quantity value
 * @param unit - Unit string
 * @returns Formatted string like "500g" or "2 cloves"
 */
export function formatQuantityUnit(qty: number | null, unit: string | null): string {
	const roundedQty = roundQuantity(qty);
	const normalizedUnit = normalizeUnit(unit);

	if (roundedQty === null && !normalizedUnit) {
		return "";
	}

	if (roundedQty === null) {
		return normalizedUnit || "";
	}

	if (!normalizedUnit) {
		return String(roundedQty);
	}

	// No space for metric units
	if (["g", "kg", "ml", "l"].includes(normalizedUnit)) {
		return `${roundedQty}${normalizedUnit}`;
	}

	// Space for other units
	return `${roundedQty} ${normalizedUnit}`;
}
