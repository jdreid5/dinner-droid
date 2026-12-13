import { describe, expect, it } from "vitest";
import { capText, sanitizeRecipeText } from "./htmlText";

describe("sanitizeRecipeText", () => {
	it("strips tags, scripts, and entities", () => {
		expect(sanitizeRecipeText("  <b>Mac</b> &amp; cheese  ")).toBe("Mac & cheese");
		expect(sanitizeRecipeText("<script>alert(1)</script>Hello")).toBe("Hello");
		expect(sanitizeRecipeText("&lt;script&gt;alert(1)&lt;/script&gt;")).toBe("");
		expect(sanitizeRecipeText("Fish &amp;amp; chips")).toBe("Fish & chips");
		expect(sanitizeRecipeText("&#72;ello &#x21;")).toBe("Hello!");
		expect(sanitizeRecipeText("a\u0000b")).toBe("ab");
	});

	it("keeps line breaks from block tags in lines mode", () => {
		expect(sanitizeRecipeText("<p>Chop.</p><p>Cook.</p>", "lines")).toBe("Chop.\nCook.");
	});
});

describe("capText", () => {
	it("trims to a character limit", () => {
		expect(capText("abcdef", 3)).toBe("abc");
		expect(capText("ok", 5)).toBe("ok");
		expect(capText("ééé", 2)).toBe("éé");
	});
});
