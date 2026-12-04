import { describe, expect, it } from "vitest";
import {
	buildRetailerSearchUrl,
	getRetailerConfig,
	getAllRetailers,
	isValidRetailerSlug,
	RETAILERS,
} from "./retailerUrlBuilder";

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

	it("trims whitespace from search terms", () => {
		const url = buildRetailerSearchUrl("tesco", "  chicken  ");
		expect(url).toBe("https://www.tesco.com/shop/en-GB/search?query=chicken");
	});

	it("throws error for unknown retailer", () => {
		expect(() => buildRetailerSearchUrl("unknown" as any, "test")).toThrow(
			"Unknown retailer: unknown"
		);
	});

	it("builds URLs for all defined retailers", () => {
		const retailers = getAllRetailers();
		retailers.forEach(retailer => {
			const url = buildRetailerSearchUrl(retailer.slug, "test");
			expect(url).toContain("test");
			expect(url).toMatch(/^https?:\/\//);
		});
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
		const config = getRetailerConfig("invalid" as any);
		expect(config).toBeUndefined();
	});

	it("returns all expected UK retailers", () => {
		expect(getRetailerConfig("tesco")).toBeDefined();
		expect(getRetailerConfig("sainsburys")).toBeDefined();
		expect(getRetailerConfig("ocado")).toBeDefined();
		expect(getRetailerConfig("asda")).toBeDefined();
		expect(getRetailerConfig("morrisons")).toBeDefined();
		expect(getRetailerConfig("waitrose")).toBeDefined();
	});
});

describe("getAllRetailers", () => {
	it("returns array of all retailer configs", () => {
		const retailers = getAllRetailers();
		expect(Array.isArray(retailers)).toBe(true);
		expect(retailers.length).toBeGreaterThan(0);
	});

	it("includes Tesco", () => {
		const retailers = getAllRetailers();
		const tesco = retailers.find(r => r.slug === "tesco");
		expect(tesco).toBeDefined();
		expect(tesco?.name).toBe("Tesco");
	});

	it("all retailers have required properties", () => {
		const retailers = getAllRetailers();
		retailers.forEach(retailer => {
			expect(retailer.slug).toBeDefined();
			expect(retailer.name).toBeDefined();
			expect(retailer.searchUrlTemplate).toBeDefined();
			expect(retailer.searchUrlTemplate).toContain("{query}");
		});
	});
});

describe("isValidRetailerSlug", () => {
	it("returns true for valid retailer slugs", () => {
		expect(isValidRetailerSlug("tesco")).toBe(true);
		expect(isValidRetailerSlug("sainsburys")).toBe(true);
		expect(isValidRetailerSlug("ocado")).toBe(true);
	});

	it("returns false for invalid slugs", () => {
		expect(isValidRetailerSlug("invalid")).toBe(false);
		expect(isValidRetailerSlug("")).toBe(false);
		expect(isValidRetailerSlug("TESCO")).toBe(false);
	});
});

describe("RETAILERS constant", () => {
	it("Tesco has verified URL format", () => {
		expect(RETAILERS.tesco.searchUrlTemplate).toBe(
			"https://www.tesco.com/shop/en-GB/search?query={query}"
		);
	});

	it("all retailer URLs contain {query} placeholder", () => {
		Object.values(RETAILERS).forEach(retailer => {
			expect(retailer.searchUrlTemplate).toContain("{query}");
		});
	});

	it("all retailer names are properly capitalized", () => {
		expect(RETAILERS.tesco.name).toBe("Tesco");
		expect(RETAILERS.sainsburys.name).toBe("Sainsbury's");
		expect(RETAILERS.ocado.name).toBe("Ocado");
		expect(RETAILERS.asda.name).toBe("Asda");
		expect(RETAILERS.morrisons.name).toBe("Morrisons");
		expect(RETAILERS.waitrose.name).toBe("Waitrose");
	});
});
