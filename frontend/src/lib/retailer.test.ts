import { describe, expect, it } from "vitest";
import { buildRetailerSearchUrl, normalizeIngredientForSearch, RETAILERS } from "./retailer";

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
});
