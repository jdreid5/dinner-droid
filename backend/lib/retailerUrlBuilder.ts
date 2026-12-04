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
 * UK Supermarket retailer configurations
 * 
 * Note: Search URL formats are based on publicly accessible URLs and may change.
 * Only Tesco's format has been verified as of Dec 2026. Other formats are
 * placeholders for future implementation and should be verified before use.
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
		// TODO: Verify URL format - placeholder based on expected pattern
		searchUrlTemplate: "https://www.sainsburys.co.uk/shop/SearchDisplay?searchTerm={query}",
	},
	ocado: {
		slug: "ocado",
		name: "Ocado",
		// TODO: Verify URL format - placeholder based on expected pattern
		searchUrlTemplate: "https://www.ocado.com/search?entry={query}",
	},
	asda: {
		slug: "asda",
		name: "Asda",
		// TODO: Verify URL format - placeholder based on expected pattern
		searchUrlTemplate: "https://groceries.asda.com/search/{query}",
	},
	morrisons: {
		slug: "morrisons",
		name: "Morrisons",
		// TODO: Verify URL format - placeholder based on expected pattern
		searchUrlTemplate: "https://groceries.morrisons.com/search?entry={query}",
	},
	waitrose: {
		slug: "waitrose",
		name: "Waitrose",
		// TODO: Verify URL format - placeholder based on expected pattern
		searchUrlTemplate: "https://www.waitrose.com/ecom/shop/search?&searchTerm={query}",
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
	return slug in RETAILERS;
}
