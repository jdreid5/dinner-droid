import { describe, expect, it } from "vitest";
import { buildRetailerSearchUrl, normalizeIngredientForSearch, RETAILERS } from "./retailer";
import { INGREDIENT_TEST_CORPUS } from "./sharedIngredientTestCorpus";

describe("buildRetailerSearchUrl", () => {
	it("builds correct Tesco search URL", () => {
		const url = buildRetailerSearchUrl("tesco", "chicken breast");
		expect(url).toBe("https://www.tesco.com/shop/en-GB/search?query=chicken%20breast");
	});

	it("URL-encodes special characters", () => {
		const url = buildRetailerSearchUrl("tesco", "salt & pepper");
		expect(url).toContain("salt%20%26%20pepper");
	});

	it("handles empty search terms", () => {
		const url = buildRetailerSearchUrl("tesco", "");
		expect(url).toBe("https://www.tesco.com/shop/en-GB/search?query=");
	});

	it("throws error for unknown retailer", () => {
		expect(() => buildRetailerSearchUrl("unknown" as any, "test")).toThrow(
			"Unknown retailer: unknown"
		);
	});
});

describe("normalizeIngredientForSearch", () => {
	it("removes prep words like 'chopped', 'diced', 'sliced'", () => {
		expect(normalizeIngredientForSearch("chopped onions")).toBe("onions");
		expect(normalizeIngredientForSearch("diced tomatoes")).toBe("tomatoes");
	});

	it("removes size descriptors like 'large', 'small'", () => {
		expect(normalizeIngredientForSearch("large onions")).toBe("onions");
		expect(normalizeIngredientForSearch("small carrots")).toBe("carrots");
	});

	it("removes quantities at the start", () => {
		expect(normalizeIngredientForSearch("2 onions")).toBe("onions");
		expect(normalizeIngredientForSearch("400g tomatoes")).toBe("tomatoes");
	});

	it("removes content in parentheses", () => {
		expect(normalizeIngredientForSearch("tomatoes (about 400g)")).toBe("tomatoes");
		expect(normalizeIngredientForSearch("basil (optional)")).toBe("basil");
	});

	it("handles 'tin/can/jar of X' patterns", () => {
		expect(normalizeIngredientForSearch("tin of tomatoes")).toBe("tomatoes");
		expect(normalizeIngredientForSearch("can of chickpeas")).toBe("chickpeas");
	});

	it("handles prep instructions after commas", () => {
		expect(normalizeIngredientForSearch("onions, finely diced")).toBe("onions");
	});

	it("preserves multi-word ingredient names", () => {
		expect(normalizeIngredientForSearch("chicken breast")).toBe("chicken breast");
		expect(normalizeIngredientForSearch("soy sauce")).toBe("soy sauce");
	});

	it("handles edge cases gracefully", () => {
		expect(normalizeIngredientForSearch("")).toBe("");
		expect(normalizeIngredientForSearch("   ")).toBe("");
	});

	it("converts to lowercase", () => {
		expect(normalizeIngredientForSearch("Fresh BASIL")).toBe("basil");
		expect(normalizeIngredientForSearch("CHICKEN BREAST")).toBe("chicken breast");
	});

	it("passes shared corpus test for backend/frontend parity", () => {
		for (const testCase of INGREDIENT_TEST_CORPUS) {
			expect(normalizeIngredientForSearch(testCase.input)).toBe(testCase.expected);
		}
	});
});

describe("RETAILERS constant", () => {
	it("includes Tesco with verified URL", () => {
		expect(RETAILERS.tesco.searchUrlTemplate).toBe(
			"https://www.tesco.com/shop/en-GB/search?query={query}"
		);
	});

	it("all retailer URLs contain {query} placeholder", () => {
		Object.values(RETAILERS).forEach(retailer => {
			expect(retailer.searchUrlTemplate).toContain("{query}");
		});
	});

	it("includes all major UK supermarkets", () => {
		expect(RETAILERS.tesco).toBeDefined();
		expect(RETAILERS.sainsburys).toBeDefined();
		expect(RETAILERS.ocado).toBeDefined();
		expect(RETAILERS.asda).toBeDefined();
		expect(RETAILERS.morrisons).toBeDefined();
		expect(RETAILERS.waitrose).toBeDefined();
	});

	it("snapshot: all 6 retailer URL templates", () => {
		expect(RETAILERS.tesco.searchUrlTemplate).toBe("https://www.tesco.com/shop/en-GB/search?query={query}");
		expect(RETAILERS.sainsburys.searchUrlTemplate).toBe("https://www.sainsburys.co.uk/shop/SearchDisplay?searchTerm={query}");
		expect(RETAILERS.ocado.searchUrlTemplate).toBe("https://www.ocado.com/search?entry={query}");
		expect(RETAILERS.asda.searchUrlTemplate).toBe("https://groceries.asda.com/search/{query}");
		expect(RETAILERS.morrisons.searchUrlTemplate).toBe("https://groceries.morrisons.com/search?entry={query}");
		expect(RETAILERS.waitrose.searchUrlTemplate).toBe("https://www.waitrose.com/ecom/shop/search?&searchTerm={query}");
	});
});

describe("URL encoding edge cases", () => {
	it("encodes ampersand (&)", () => {
		const url = buildRetailerSearchUrl("tesco", "salt & pepper");
		expect(url).toContain("%26");
		expect(url).not.toContain("&pepper");
	});

	it("encodes hash (#)", () => {
		const url = buildRetailerSearchUrl("tesco", "item #1");
		expect(url).toContain("%23");
	});

	it("encodes plus (+)", () => {
		const url = buildRetailerSearchUrl("tesco", "sugar + spice");
		expect(url).toContain("%2B");
	});

	it("encodes percent (%)", () => {
		const url = buildRetailerSearchUrl("tesco", "50% fat");
		expect(url).toContain("%25");
	});

	it("handles apostrophes (safely left unencoded by encodeURIComponent)", () => {
		const url = buildRetailerSearchUrl("tesco", "it's good");
		expect(url).toContain("it's%20good");
	});

	it("preserves Unicode characters - jalapeño", () => {
		const url = buildRetailerSearchUrl("tesco", "jalapeño");
		expect(url).toContain("jalape%C3%B1o");
	});

	it("preserves Unicode characters - crème fraîche", () => {
		const url = buildRetailerSearchUrl("tesco", "crème fraîche");
		expect(url).toContain("cr%C3%A8me");
		expect(url).toContain("fra%C3%AEche");
	});

	it("handles quantities and units", () => {
		const url = buildRetailerSearchUrl("tesco", "2.5kg potatoes");
		expect(url).toContain("2.5kg");
	});

	it("handles forward slashes in fractions", () => {
		const url = buildRetailerSearchUrl("tesco", "1/2 cup");
		expect(url).toContain("1%2F2");
	});

	it("handles spaces correctly", () => {
		const url = buildRetailerSearchUrl("tesco", "chicken breast fillets");
		expect(url).toContain("chicken%20breast%20fillets");
	});
});
