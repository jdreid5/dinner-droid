import { describe, expect, it } from "vitest";
import {
	buildRetailerSearchUrl,
	getRetailerConfig,
	getAllRetailers,
	isValidRetailerSlug,
	RETAILERS,
	type RetailerSlug,
} from "./retailerUrlBuilder";
import {
	RETAILERS as FRONTEND_RETAILERS,
	buildRetailerSearchUrl as buildFrontendRetailerSearchUrl,
} from "../../frontend/src/lib/retailer";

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

describe("getRetailerConfig", () => {
	it("returns config for valid retailer", () => {
		const config = getRetailerConfig("tesco");
		expect(config).toBeDefined();
		expect(config?.slug).toBe("tesco");
		expect(config?.name).toBe("Tesco");
		expect(config?.searchUrlTemplate).toContain("{query}");
	});

	it("returns undefined for invalid retailer", () => {
		const config = getRetailerConfig("invalid" as RetailerSlug);
		expect(config).toBeUndefined();
	});

	it("returns all expected UK retailers", () => {
		for (const slug of ALL_SLUGS) {
			expect(getRetailerConfig(slug)).toBeDefined();
		}
	});
});

describe("getAllRetailers", () => {
	it("returns array of all retailer configs", () => {
		const retailers = getAllRetailers();
		expect(Array.isArray(retailers)).toBe(true);
		expect(retailers).toHaveLength(6);
	});

	it("includes Tesco first as default", () => {
		const retailers = getAllRetailers();
		expect(retailers[0]?.slug).toBe("tesco");
		expect(retailers[0]?.name).toBe("Tesco");
	});

	it("all retailers have required properties", () => {
		const retailers = getAllRetailers();
		retailers.forEach((retailer) => {
			expect(retailer.slug).toBeDefined();
			expect(retailer.name).toBeDefined();
			expect(retailer.searchUrlTemplate).toBeDefined();
			expect(retailer.searchUrlTemplate).toContain("{query}");
		});
	});
});

describe("isValidRetailerSlug", () => {
	it("returns true for all valid retailer slugs", () => {
		for (const slug of ALL_SLUGS) {
			expect(isValidRetailerSlug(slug)).toBe(true);
		}
	});

	it("returns false for invalid slugs and prototype keys", () => {
		expect(isValidRetailerSlug("invalid")).toBe(false);
		expect(isValidRetailerSlug("")).toBe(false);
		expect(isValidRetailerSlug("TESCO")).toBe(false);
		expect(isValidRetailerSlug("toString")).toBe(false);
		expect(isValidRetailerSlug("constructor")).toBe(false);
	});
});

describe("RETAILERS constant", () => {
	it("has verified URL templates and names for all 6 retailers", () => {
		for (const slug of ALL_SLUGS) {
			expect(RETAILERS[slug].slug).toBe(slug);
			expect(RETAILERS[slug].name).toBe(EXPECTED_URLS_BY_RETAILER[slug].name);
			expect(RETAILERS[slug].searchUrlTemplate).toBe(
				EXPECTED_URLS_BY_RETAILER[slug].template
			);
		}
	});

	it("all retailer URLs contain {query} placeholder", () => {
		Object.values(RETAILERS).forEach((retailer) => {
			expect(retailer.searchUrlTemplate).toContain("{query}");
		});
	});
});

describe("backend/frontend retailer parity", () => {
	it("has identical RETAILERS table in backend and frontend", () => {
		expect(Object.keys(RETAILERS)).toEqual(Object.keys(FRONTEND_RETAILERS));
		expect(RETAILERS).toEqual(FRONTEND_RETAILERS);
	});

	it("builds identical search URLs in backend and frontend for every retailer", () => {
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
					buildFrontendRetailerSearchUrl(slug, query)
				);
			}
		}
	});
});
