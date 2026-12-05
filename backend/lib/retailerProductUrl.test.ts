import { describe, expect, it, vi } from "vitest";
import {
	MAX_PRODUCT_LABEL_LENGTH,
	MAX_PRODUCT_URL_LENGTH,
	parseRetailerProductUrl,
	validateOptionalLabel,
} from "./retailerProductUrl";
import type { RetailerSlug } from "./retailerUrlBuilder";

type RetailerUrlCase = {
	slug: RetailerSlug;
	validUrls: Array<{
		input: string;
		expectedId: string;
		expectedCanonical: string;
	}>;
	wrongHostUrl: string;
	lookalikeHostUrl: string;
	httpUrl: string;
	nonProductUrl: string;
	overlongBase: string;
};

const RETAILER_CASES: RetailerUrlCase[] = [
	{
		slug: "tesco",
		validUrls: [
			{
				input: "https://www.tesco.com/groceries/en-GB/products/299608538",
				expectedId: "299608538",
				expectedCanonical: "https://www.tesco.com/groceries/en-GB/products/299608538",
			},
			{
				input: "https://www.tesco.com/shop/en-GB/products/323315727?sc_cmp=ref#reviews",
				expectedId: "323315727",
				expectedCanonical: "https://www.tesco.com/shop/en-GB/products/323315727",
			},
			{
				input: "https://tesco.com/groceries/en-gb/products/268629324/",
				expectedId: "268629324",
				expectedCanonical: "https://www.tesco.com/groceries/en-GB/products/268629324",
			},
		],
		wrongHostUrl: "https://www.sainsburys.co.uk/gol-ui/product/sainsburys-milk",
		lookalikeHostUrl: "https://www.tesco.com.evil.example/groceries/en-GB/products/299608538",
		httpUrl: "http://www.tesco.com/groceries/en-GB/products/299608538",
		nonProductUrl: "https://www.tesco.com/shop/en-GB/search?query=chicken",
		overlongBase: "https://www.tesco.com/groceries/en-GB/products/299608538?q=",
	},
	{
		slug: "sainsburys",
		validUrls: [
			{
				input:
					"https://www.sainsburys.co.uk/gol-ui/product/sainsburys-british-semi-skimmed-milk-2-27l-4-pint",
				expectedId: "sainsburys-british-semi-skimmed-milk-2-27l-4-pint",
				expectedCanonical:
					"https://www.sainsburys.co.uk/gol-ui/product/sainsburys-british-semi-skimmed-milk-2-27l-4-pint",
			},
			{
				input:
					"https://www.sainsburys.co.uk/groceries/product/sainsburys-tangy-tomato-basil-pasta-470g?utm_source=test",
				expectedId: "sainsburys-tangy-tomato-basil-pasta-470g",
				expectedCanonical:
					"https://www.sainsburys.co.uk/groceries/product/sainsburys-tangy-tomato-basil-pasta-470g",
			},
			{
				input:
					"https://sainsburys.co.uk/gol-ui/product/ProductDisplay?productUid=8253975&track=1",
				expectedId: "8253975",
				expectedCanonical:
					"https://www.sainsburys.co.uk/gol-ui/product/ProductDisplay?productUid=8253975",
			},
		],
		wrongHostUrl: "https://www.tesco.com/groceries/en-GB/products/299608538",
		lookalikeHostUrl: "https://evil-sainsburys.co.uk/gol-ui/product/milk",
		httpUrl: "http://www.sainsburys.co.uk/gol-ui/product/sainsburys-milk",
		nonProductUrl: "https://www.sainsburys.co.uk/gol-ui/SearchResults/milk",
		overlongBase: "https://www.sainsburys.co.uk/gol-ui/product/milk-",
	},
	{
		slug: "ocado",
		validUrls: [
			{
				input: "https://www.ocado.com/products/ocado-british-chicken-breast-fillets/57453011",
				expectedId: "57453011",
				expectedCanonical:
					"https://www.ocado.com/products/ocado-british-chicken-breast-fillets/57453011",
			},
			{
				input: "https://ocado.com/products/shazans-chicken-breast/663909011/?ref=search#top",
				expectedId: "663909011",
				expectedCanonical: "https://www.ocado.com/products/shazans-chicken-breast/663909011",
			},
		],
		wrongHostUrl: "https://www.tesco.com/groceries/en-GB/products/299608538",
		lookalikeHostUrl: "https://ocado.com.attacker.test/products/chicken/57453011",
		httpUrl: "http://www.ocado.com/products/ocado-british-chicken-breast-fillets/57453011",
		nonProductUrl: "https://www.ocado.com/search?q=chicken",
		overlongBase: "https://www.ocado.com/products/chicken-breast/57453011?q=",
	},
	{
		slug: "asda",
		validUrls: [
			{
				input:
					"https://groceries.asda.com/product/breasts-drumsticks-portions/just-essentials-by-asda-chicken-breast-fillets/1000000472837",
				expectedId: "1000000472837",
				expectedCanonical:
					"https://groceries.asda.com/product/breasts-drumsticks-portions/just-essentials-by-asda-chicken-breast-fillets/1000000472837",
			},
			{
				input:
					"https://www.asda.com/groceries/product/pasta-tubes-shells-spirals/penne-500g/2567932?cmp=1",
				expectedId: "2567932",
				expectedCanonical:
					"https://www.asda.com/groceries/product/pasta-tubes-shells-spirals/penne-500g/2567932",
			},
			{
				input: "https://asda.com/groceries/product/5611431/",
				expectedId: "5611431",
				expectedCanonical: "https://www.asda.com/groceries/product/5611431",
			},
		],
		wrongHostUrl: "https://groceries.morrisons.com/products/pasta/112077141",
		lookalikeHostUrl: "https://groceries.asda.com.evil.test/product/milk/123456",
		httpUrl: "http://groceries.asda.com/product/milk/1000000472837",
		nonProductUrl: "https://groceries.asda.com/search/chicken",
		overlongBase: "https://groceries.asda.com/product/milk/1000000472837?q=",
	},
	{
		slug: "morrisons",
		validUrls: [
			{
				input:
					"https://groceries.morrisons.com/products/morrisons-british-chicken-breast-fillets-330g/112077141",
				expectedId: "112077141",
				expectedCanonical:
					"https://groceries.morrisons.com/products/morrisons-british-chicken-breast-fillets-330g/112077141",
			},
			{
				input:
					"https://groceries.morrisons.com/products/morrisons-british-chicken-breast-fillets-1kg/108444711/?ref=abc",
				expectedId: "108444711",
				expectedCanonical:
					"https://groceries.morrisons.com/products/morrisons-british-chicken-breast-fillets-1kg/108444711",
			},
		],
		wrongHostUrl: "https://www.morrisons.com/products/chicken/112077141",
		lookalikeHostUrl: "https://groceries.morrisons.com.evil.test/products/chicken/112077141",
		httpUrl:
			"http://groceries.morrisons.com/products/morrisons-british-chicken-breast-fillets-330g/112077141",
		nonProductUrl: "https://groceries.morrisons.com/search?q=chicken",
		overlongBase: "https://groceries.morrisons.com/products/chicken/112077141?q=",
	},
	{
		slug: "waitrose",
		validUrls: [
			{
				input:
					"https://www.waitrose.com/ecom/products/waitrose-slower-reared-chicken-breast-fillets/486988-707752-707753",
				expectedId: "486988-707752-707753",
				expectedCanonical:
					"https://www.waitrose.com/ecom/products/waitrose-slower-reared-chicken-breast-fillets/486988-707752-707753",
			},
			{
				input:
					"https://waitrose.com/ecom/products/waitrose-frozen-chicken-breast-fillets/956947-1-2/?source=web",
				expectedId: "956947-1-2",
				expectedCanonical:
					"https://www.waitrose.com/ecom/products/waitrose-frozen-chicken-breast-fillets/956947-1-2",
			},
		],
		wrongHostUrl: "https://www.ocado.com/products/chicken/57453011",
		lookalikeHostUrl: "https://www.waitrose.com.evil.test/ecom/products/chicken/486988-1-2",
		httpUrl:
			"http://www.waitrose.com/ecom/products/waitrose-slower-reared-chicken-breast-fillets/486988-707752-707753",
		nonProductUrl: "https://www.waitrose.com/ecom/shop/search?searchTerm=chicken",
		overlongBase:
			"https://www.waitrose.com/ecom/products/waitrose-chicken/486988-707752-707753?q=",
	},
];

describe("parseRetailerProductUrl", () => {
	describe.each(RETAILER_CASES)("for $slug", (testCase) => {
		it("parses verified valid product URLs without making network requests", () => {
			const fetchSpy = vi.spyOn(globalThis, "fetch");
			try {
				for (const item of testCase.validUrls) {
					const result = parseRetailerProductUrl(testCase.slug, item.input);
					expect(result.ok).toBe(true);
					if (result.ok) {
						expect(result.product.retailerSlug).toBe(testCase.slug);
						expect(result.product.productId).toBe(item.expectedId);
						expect(result.product.canonicalUrl).toBe(item.expectedCanonical);
						expect(result.product.derivedName.length).toBeGreaterThan(0);
					}
				}
				expect(fetchSpy).not.toHaveBeenCalled();
			} finally {
				fetchSpy.mockRestore();
			}
		});

		it("rejects wrong-host and lookalike-host URLs", () => {
			const wrongHost = parseRetailerProductUrl(testCase.slug, testCase.wrongHostUrl);
			expect(wrongHost.ok).toBe(false);
			if (!wrongHost.ok) {
				expect(wrongHost.error).toMatch(/host does not belong/i);
			}

			const lookalike = parseRetailerProductUrl(testCase.slug, testCase.lookalikeHostUrl);
			expect(lookalike.ok).toBe(false);
			if (!lookalike.ok) {
				expect(lookalike.error).toMatch(/host does not belong/i);
			}

			const ssrfLocal = parseRetailerProductUrl(testCase.slug, "https://127.0.0.1/admin");
			expect(ssrfLocal.ok).toBe(false);
		});

		it("rejects non-HTTPS (http:// and javascript:) URLs", () => {
			const httpRes = parseRetailerProductUrl(testCase.slug, testCase.httpUrl);
			expect(httpRes.ok).toBe(false);
			if (!httpRes.ok) {
				expect(httpRes.error).toMatch(/https/i);
			}

			const jsRes = parseRetailerProductUrl(testCase.slug, "javascript:alert(1)");
			expect(jsRes.ok).toBe(false);
			if (!jsRes.ok) {
				expect(jsRes.error).toMatch(/https/i);
			}
		});

		it("rejects non-product pages, junk inputs, credentials, custom ports, and traversal", () => {
			const nonProduct = parseRetailerProductUrl(testCase.slug, testCase.nonProductUrl);
			expect(nonProduct.ok).toBe(false);

			for (const junk of [
				"",
				"   ",
				"not a url",
				"://broken",
				null,
				undefined,
				12345,
				`${testCase.validUrls[0]!.input}\nhttps://evil.test`,
				`https://user:pass@${new URL(testCase.validUrls[0]!.input).host}${new URL(testCase.validUrls[0]!.input).pathname}`,
				`https://${new URL(testCase.validUrls[0]!.input).host}:8443${new URL(testCase.validUrls[0]!.input).pathname}`,
				`${testCase.validUrls[0]!.input}/../admin`,
				`${testCase.validUrls[0]!.input}%2fadmin`,
			]) {
				const res = parseRetailerProductUrl(testCase.slug, junk);
				expect(res.ok).toBe(false);
			}
		});

		it("rejects overlong URLs exceeding MAX_PRODUCT_URL_LENGTH", () => {
			const paddingLength = MAX_PRODUCT_URL_LENGTH - testCase.overlongBase.length + 1;
			const overlongUrl = `${testCase.overlongBase}${"a".repeat(paddingLength)}`;
			expect(overlongUrl.length).toBe(MAX_PRODUCT_URL_LENGTH + 1);

			const res = parseRetailerProductUrl(testCase.slug, overlongUrl);
			expect(res.ok).toBe(false);
			if (!res.ok) {
				expect(res.error).toMatch(/at most/i);
			}
		});
	});

	it("rejects Sainsbury's ProductDisplay without a valid numeric productUid", () => {
		expect(
			parseRetailerProductUrl(
				"sainsburys",
				"https://www.sainsburys.co.uk/gol-ui/product/ProductDisplay",
			).ok,
		).toBe(false);
		expect(
			parseRetailerProductUrl(
				"sainsburys",
				"https://www.sainsburys.co.uk/gol-ui/product/ProductDisplay?productUid=abc",
			).ok,
		).toBe(false);
	});

	it("rejects unsupported retailer slugs", () => {
		for (const slug of ["lidl", "aldi", "", "toString"]) {
			const res = parseRetailerProductUrl(
				slug,
				"https://www.tesco.com/groceries/en-GB/products/299608538",
			);
			expect(res.ok).toBe(false);
			if (!res.ok) {
				expect(res.error).toBe("Unsupported retailer");
			}
		}
	});
});

describe("validateOptionalLabel", () => {
	it("accepts undefined, null, blank strings, and trimmed valid labels", () => {
		expect(validateOptionalLabel(undefined)).toEqual({ ok: true, label: null });
		expect(validateOptionalLabel(null)).toEqual({ ok: true, label: null });
		expect(validateOptionalLabel("")).toEqual({ ok: true, label: null });
		expect(validateOptionalLabel("   ")).toEqual({ ok: true, label: null });
		expect(validateOptionalLabel("  Free-range 500g  ")).toEqual({
			ok: true,
			label: "Free-range 500g",
		});
	});

	it("rejects non-strings, control characters, and overlong labels", () => {
		expect(validateOptionalLabel(42).ok).toBe(false);
		expect(validateOptionalLabel("line1\nline2").ok).toBe(false);
		expect(validateOptionalLabel("a".repeat(MAX_PRODUCT_LABEL_LENGTH + 1)).ok).toBe(false);
		expect(validateOptionalLabel("a".repeat(MAX_PRODUCT_LABEL_LENGTH)).ok).toBe(true);
	});
});
