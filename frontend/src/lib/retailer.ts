/**
 * Frontend retailer utilities for UK supermarket integration
 */

export type RetailerSlug = "tesco" | "sainsburys" | "ocado" | "asda" | "morrisons" | "waitrose";

export interface RetailerConfig {
	slug: RetailerSlug;
	name: string;
	searchUrlTemplate: string;
}

export const DEFAULT_RETAILER: RetailerSlug = "tesco";
export const RETAILER_STORAGE_KEY = "dd_preferred_retailer";

/**
 * UK supermarket retailer configurations with verified search URL templates.
 * Kept in parity with `backend/lib/retailerUrlBuilder.ts` (enforced by tests).
 */
export const RETAILERS: Record<RetailerSlug, RetailerConfig> = {
	tesco: {
		slug: "tesco",
		name: "Tesco",
		searchUrlTemplate: "https://www.tesco.com/shop/en-GB/search?query={query}",
	},
	sainsburys: {
		slug: "sainsburys",
		name: "Sainsbury's",
		searchUrlTemplate: "https://www.sainsburys.co.uk/gol-ui/SearchResults/{query}",
	},
	ocado: {
		slug: "ocado",
		name: "Ocado",
		searchUrlTemplate: "https://www.ocado.com/search?q={query}",
	},
	asda: {
		slug: "asda",
		name: "Asda",
		searchUrlTemplate: "https://groceries.asda.com/search/{query}",
	},
	morrisons: {
		slug: "morrisons",
		name: "Morrisons",
		searchUrlTemplate: "https://groceries.morrisons.com/search?q={query}",
	},
	waitrose: {
		slug: "waitrose",
		name: "Waitrose",
		searchUrlTemplate: "https://www.waitrose.com/ecom/shop/search?searchTerm={query}",
	},
};

/**
 * Get all available retailers in display order
 */
export function getAllRetailers(): RetailerConfig[] {
	return Object.values(RETAILERS);
}

/**
 * Check if a string is a valid retailer slug
 */
export function isValidRetailerSlug(slug: string): slug is RetailerSlug {
	return Object.prototype.hasOwnProperty.call(RETAILERS, slug);
}

/**
 * Pinned product links must be https. Anything else falls back to search.
 */
export function isSafeHttpsUrl(url: string | null | undefined): url is string {
	return typeof url === "string" && url.startsWith("https://");
}

/**
 * Build a search URL for a specific retailer
 */
export function buildRetailerSearchUrl(
	retailerSlug: RetailerSlug,
	searchTerm: string
): string {
	const retailer = RETAILERS[retailerSlug];
	if (!retailer) {
		throw new Error(`Unknown retailer: ${retailerSlug}`);
	}

	const encodedQuery = encodeURIComponent(searchTerm.trim());
	return retailer.searchUrlTemplate.replace("{query}", encodedQuery);
}

const PREP_WORDS = new Set([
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
 * Ported from backend ingredientNormalizer to ensure identical behavior
 */
export function normalizeIngredientForSearch(name: string): string {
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
	while (words.length > 0 && PREP_WORDS.has(words[0])) {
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
