import { describe, expect, it } from "vitest";
import {
	buildRetailerSearchUrl,
	DEFAULT_RETAILER,
	getAllRetailers,
	isValidRetailerSlug,
	normalizeIngredientForSearch,
	RETAILERS,
	type RetailerSlug,
} from "./retailer";
import { INGREDIENT_TEST_CORPUS } from "./sharedIngredientTestCorpus";
import {
	RETAILERS as BACKEND_RETAILERS,
	buildRetailerSearchUrl as buildBackendRetailerSearchUrl,
} from "../../../backend/lib/retailerUrlBuilder";

const EXPECTED_URLS_BY_RETAILER: Record<
	RetailerSlug,
	{
		name: string;
		template: string;
		spaces: string;
		ampersand: string;
		apostrophe: string;
		nonAscii: string;
	}
> = {
	tesco: {
		name: "Tesco",
		template: "https://www.tesco.com/shop/en-GB/search?query={query}",
		spaces: "https://www.tesco.com/shop/en-GB/search?query=chicken%20breast",
		ampersand: "https://www.tesco.com/shop/en-GB/search?query=salt%20%26%20pepper",
		apostrophe: "https://www.tesco.com/shop/en-GB/search?query=bird's%20eye%20chilli",
		nonAscii: "https://www.tesco.com/shop/en-GB/search?query=cr%C3%A8me%20fra%C3%AEche",
	},
	sainsburys: {
		name: "Sainsbury's",
		template: "https://www.sainsburys.co.uk/gol-ui/SearchResults/{query}",
		spaces: "https://www.sainsburys.co.uk/gol-ui/SearchResults/chicken%20breast",
		ampersand: "https://www.sainsburys.co.uk/gol-ui/SearchResults/salt%20%26%20pepper",
		apostrophe: "https://www.sainsburys.co.uk/gol-ui/SearchResults/bird's%20eye%20chilli",
		nonAscii: "https://www.sainsburys.co.uk/gol-ui/SearchResults/cr%C3%A8me%20fra%C3%AEche",
	},
	ocado: {
		name: "Ocado",
		template: "https://www.ocado.com/search?q={query}",
		spaces: "https://www.ocado.com/search?q=chicken%20breast",
		ampersand: "https://www.ocado.com/search?q=salt%20%26%20pepper",
		apostrophe: "https://www.ocado.com/search?q=bird's%20eye%20chilli",
		nonAscii: "https://www.ocado.com/search?q=cr%C3%A8me%20fra%C3%AEche",
	},
	asda: {
		name: "Asda",
		template: "https://groceries.asda.com/search/{query}",
		spaces: "https://groceries.asda.com/search/chicken%20breast",
		ampersand: "https://groceries.asda.com/search/salt%20%26%20pepper",
		apostrophe: "https://groceries.asda.com/search/bird's%20eye%20chilli",
		nonAscii: "https://groceries.asda.com/search/cr%C3%A8me%20fra%C3%AEche",
	},
	morrisons: {
		name: "Morrisons",
		template: "https://groceries.morrisons.com/search?q={query}",
		spaces: "https://groceries.morrisons.com/search?q=chicken%20breast",
		ampersand: "https://groceries.morrisons.com/search?q=salt%20%26%20pepper",
		apostrophe: "https://groceries.morrisons.com/search?q=bird's%20eye%20chilli",
		nonAscii: "https://groceries.morrisons.com/search?q=cr%C3%A8me%20fra%C3%AEche",
	},
	waitrose: {
		name: "Waitrose",
		template: "https://www.waitrose.com/ecom/shop/search?searchTerm={query}",
		spaces: "https://www.waitrose.com/ecom/shop/search?searchTerm=chicken%20breast",
		ampersand: "https://www.waitrose.com/ecom/shop/search?searchTerm=salt%20%26%20pepper",
		apostrophe: "https://www.waitrose.com/ecom/shop/search?searchTerm=bird's%20eye%20chilli",
		nonAscii: "https://www.waitrose.com/ecom/shop/search?searchTerm=cr%C3%A8me%20fra%C3%AEche",
	},
};

const ALL_SLUGS = Object.keys(EXPECTED_URLS_BY_RETAILER) as RetailerSlug[];

describe("buildRetailerSearchUrl", () => {
	describe.each(ALL_SLUGS)("for %s", (slug) => {
		const expected = EXPECTED_URLS_BY_RETAILER[slug];

		it("encodes spaces", () => {
			expect(buildRetailerSearchUrl(slug, "chicken breast")).toBe(expected.spaces);
		});

		it("encodes ampersands", () => {
			expect(buildRetailerSearchUrl(slug, "salt & pepper")).toBe(expected.ampersand);
		});

		it("handles apostrophes", () => {
			expect(buildRetailerSearchUrl(slug, "bird's eye chilli")).toBe(expected.apostrophe);
		});

		it("encodes non-ASCII characters", () => {
			expect(buildRetailerSearchUrl(slug, "crème fraîche")).toBe(expected.nonAscii);
			expect(buildRetailerSearchUrl(slug, "jalapeño")).toBe(
				expected.template.replace("{query}", "jalape%C3%B1o")
			);
		});
	});

	it("handles empty search terms", () => {
		const url = buildRetailerSearchUrl("tesco", "");
		expect(url).toBe("https://www.tesco.com/shop/en-GB/search?query=");
	});

	it("trims whitespace from search terms", () => {
		const url = buildRetailerSearchUrl("tesco", "  chicken  ");
		expect(url).toBe("https://www.tesco.com/shop/en-GB/search?query=chicken");
	});

	it("throws error for unknown retailer", () => {
		expect(() => buildRetailerSearchUrl("unknown" as RetailerSlug, "test")).toThrow(
			"Unknown retailer: unknown"
		);
	});
});

describe("retailer helpers", () => {
	it("defaults to Tesco", () => {
		expect(DEFAULT_RETAILER).toBe("tesco");
	});

	it("getAllRetailers returns all 6 retailers in order with Tesco first", () => {
		const retailers = getAllRetailers();
		expect(retailers).toHaveLength(6);
		expect(retailers.map((r) => r.slug)).toEqual(ALL_SLUGS);
	});

	it("isValidRetailerSlug validates known slugs and rejects invalid or prototype keys", () => {
		for (const slug of ALL_SLUGS) {
			expect(isValidRetailerSlug(slug)).toBe(true);
		}
		expect(isValidRetailerSlug("invalid")).toBe(false);
		expect(isValidRetailerSlug("")).toBe(false);
		expect(isValidRetailerSlug("TESCO")).toBe(false);
		expect(isValidRetailerSlug("toString")).toBe(false);
		expect(isValidRetailerSlug("constructor")).toBe(false);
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
		Object.values(RETAILERS).forEach((retailer) => {
			expect(retailer.searchUrlTemplate).toContain("{query}");
		});
	});

	it("includes all major UK supermarkets", () => {
		for (const slug of ALL_SLUGS) {
			expect(RETAILERS[slug]).toBeDefined();
		}
	});

	it("has verified URL templates for all 6 retailers", () => {
		expect(RETAILERS.tesco.searchUrlTemplate).toBe("https://www.tesco.com/shop/en-GB/search?query={query}");
		expect(RETAILERS.sainsburys.searchUrlTemplate).toBe("https://www.sainsburys.co.uk/gol-ui/SearchResults/{query}");
		expect(RETAILERS.ocado.searchUrlTemplate).toBe("https://www.ocado.com/search?q={query}");
		expect(RETAILERS.asda.searchUrlTemplate).toBe("https://groceries.asda.com/search/{query}");
		expect(RETAILERS.morrisons.searchUrlTemplate).toBe("https://groceries.morrisons.com/search?q={query}");
		expect(RETAILERS.waitrose.searchUrlTemplate).toBe("https://www.waitrose.com/ecom/shop/search?searchTerm={query}");
	});
});

describe("backend/frontend retailer parity", () => {
	it("has identical RETAILERS table in frontend and backend", () => {
		expect(Object.keys(RETAILERS)).toEqual(Object.keys(BACKEND_RETAILERS));
		expect(RETAILERS).toEqual(BACKEND_RETAILERS);
	});

	it("builds identical search URLs in frontend and backend for every retailer", () => {
		const queries = [
			"chicken breast",
			"salt & pepper",
			"bird's eye chilli",
			"jalapeño",
			"crème fraîche",
			"  onions  ",
			"",
		];
		for (const slug of ALL_SLUGS) {
			for (const query of queries) {
				expect(buildRetailerSearchUrl(slug, query)).toBe(
					buildBackendRetailerSearchUrl(slug, query)
				);
			}
		}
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
