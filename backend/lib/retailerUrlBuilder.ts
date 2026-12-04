/**
 * Retailer URL builder for UK supermarkets
 * 
 * Generates search URLs for various UK supermarket chains based on
 * ingredient search terms. Supports extensibility for future retailers.
 */

export type RetailerSlug = "tesco" | "sainsburys" | "ocado" | "asda" | "morrisons" | "waitrose";

export interface RetailerConfig {
	slug: RetailerSlug;
	name: string;
	searchUrlTemplate: string;
}

/**
 * UK supermarket retailer configurations with verified search URL templates.
 * Kept in parity with `frontend/src/lib/retailer.ts` (enforced by tests).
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
 * Build a search URL for a specific retailer
 * 
 * @param retailerSlug - The retailer identifier
 * @param searchTerm - The normalized ingredient search term
 * @returns Complete search URL
 * 
 * @example
 * buildRetailerSearchUrl("tesco", "chicken breast")
 * // "https://www.tesco.com/shop/en-GB/search?query=chicken%20breast"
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

/**
 * Get retailer configuration by slug
 * 
 * @param retailerSlug - The retailer identifier
 * @returns Retailer configuration or undefined
 */
export function getRetailerConfig(retailerSlug: RetailerSlug): RetailerConfig | undefined {
	return RETAILERS[retailerSlug];
}

/**
 * Get all available retailers
 * 
 * @returns Array of all retailer configurations
 */
export function getAllRetailers(): RetailerConfig[] {
	return Object.values(RETAILERS);
}

/**
 * Check if a retailer slug is valid
 * 
 * @param slug - Potential retailer slug
 * @returns True if valid retailer
 */
export function isValidRetailerSlug(slug: string): slug is RetailerSlug {
	return Object.prototype.hasOwnProperty.call(RETAILERS, slug);
}
