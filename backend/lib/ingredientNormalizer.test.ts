import { describe, expect, it } from "vitest";
import {
	normalizeIngredientName,
	roundQuantity,
	normalizeUnit,
	formatQuantityUnit,
} from "./ingredientNormalizer";
import { INGREDIENT_TEST_CORPUS } from "./sharedIngredientTestCorpus";

describe("normalizeIngredientName", () => {
	it("removes prep words like 'chopped', 'diced', 'sliced'", () => {
		expect(normalizeIngredientName("chopped onions")).toBe("onions");
		expect(normalizeIngredientName("diced tomatoes")).toBe("tomatoes");
		expect(normalizeIngredientName("sliced mushrooms")).toBe("mushrooms");
	});

	it("removes size descriptors like 'large', 'small', 'medium'", () => {
		expect(normalizeIngredientName("large onions")).toBe("onions");
		expect(normalizeIngredientName("small carrots")).toBe("carrots");
		expect(normalizeIngredientName("medium potatoes")).toBe("potatoes");
	});

	it("removes quality descriptors like 'fresh', 'frozen', 'dried'", () => {
		expect(normalizeIngredientName("fresh basil")).toBe("basil");
		expect(normalizeIngredientName("frozen peas")).toBe("peas");
		expect(normalizeIngredientName("dried oregano")).toBe("oregano");
	});

	it("handles multiple prep words", () => {
		expect(normalizeIngredientName("large diced onions")).toBe("onions");
		expect(normalizeIngredientName("fresh chopped parsley")).toBe("parsley");
		expect(normalizeIngredientName("boneless skinned chicken breast")).toBe("chicken breast");
	});

	it("removes quantities at the start", () => {
		expect(normalizeIngredientName("2 onions")).toBe("onions");
		expect(normalizeIngredientName("1.5 carrots")).toBe("carrots");
		expect(normalizeIngredientName("1/2 lemon")).toBe("lemon");
	});

	it("removes content in parentheses", () => {
		expect(normalizeIngredientName("tomatoes (about 400g)")).toBe("tomatoes");
		expect(normalizeIngredientName("basil (optional)")).toBe("basil");
	});

	it("handles commas within ingredient names", () => {
		expect(normalizeIngredientName("boneless, skinless chicken breast")).toBe("skinless chicken breast");
		expect(normalizeIngredientName("red, yellow peppers")).toBe("red yellow peppers");
	});

	it("handles 'tin/can/jar of X' patterns", () => {
		expect(normalizeIngredientName("tin of tomatoes")).toBe("tomatoes");
		expect(normalizeIngredientName("can of chickpeas")).toBe("chickpeas");
		expect(normalizeIngredientName("jar of pesto")).toBe("pesto");
	});

	it("preserves multi-word ingredient names", () => {
		expect(normalizeIngredientName("chicken breast")).toBe("chicken breast");
		expect(normalizeIngredientName("soy sauce")).toBe("soy sauce");
		expect(normalizeIngredientName("olive oil")).toBe("olive oil");
	});

	it("handles edge cases gracefully", () => {
		expect(normalizeIngredientName("")).toBe("");
		expect(normalizeIngredientName("   ")).toBe("");
		expect(normalizeIngredientName("chopped")).toBe("chopped");
	});

	it("converts to lowercase", () => {
		expect(normalizeIngredientName("Fresh BASIL")).toBe("basil");
		expect(normalizeIngredientName("CHICKEN BREAST")).toBe("chicken breast");
	});

	it("handles complex real-world examples", () => {
		expect(normalizeIngredientName("2 large onions, finely diced")).toBe("onions");
		expect(normalizeIngredientName("400g tin of chopped tomatoes")).toBe("chopped tomatoes");
		expect(normalizeIngredientName("Fresh coriander leaves (optional)")).toBe("coriander leaves");
		expect(normalizeIngredientName("1 boneless, skinless chicken breast")).toBe("skinless chicken breast");
	});

	it("passes shared corpus test for backend/frontend parity", () => {
		for (const testCase of INGREDIENT_TEST_CORPUS) {
			expect(normalizeIngredientName(testCase.input)).toBe(testCase.expected);
		}
	});
});

describe("roundQuantity", () => {
	it("returns null for null input", () => {
		expect(roundQuantity(null)).toBe(null);
	});

	it("returns null for invalid numbers", () => {
		expect(roundQuantity(NaN)).toBe(null);
		expect(roundQuantity(Infinity)).toBe(null);
		expect(roundQuantity(-Infinity)).toBe(null);
	});

	it("rounds very small quantities to 2 decimal places", () => {
		expect(roundQuantity(0.125)).toBe(0.13);
		expect(roundQuantity(0.333)).toBe(0.33);
		expect(roundQuantity(0.4567)).toBe(0.46);
	});

	it("rounds small quantities (0.5-10) to 1 decimal place", () => {
		expect(roundQuantity(2.5)).toBe(2.5);
		expect(roundQuantity(5.67)).toBe(5.7);
		expect(roundQuantity(9.99)).toBe(10.0);
	});

	it("rounds large quantities to nearest integer", () => {
		expect(roundQuantity(15.4)).toBe(15);
		expect(roundQuantity(100.6)).toBe(101);
		expect(roundQuantity(500.5)).toBe(501);
	});
});

describe("normalizeUnit", () => {
	it("returns null for null or empty input", () => {
		expect(normalizeUnit(null)).toBe(null);
		expect(normalizeUnit("")).toBe(null);
	});

	it("normalizes tablespoon variations", () => {
		expect(normalizeUnit("tablespoon")).toBe("tbsp");
		expect(normalizeUnit("tablespoons")).toBe("tbsp");
		expect(normalizeUnit("TABLESPOON")).toBe("tbsp");
	});

	it("normalizes teaspoon variations", () => {
		expect(normalizeUnit("teaspoon")).toBe("tsp");
		expect(normalizeUnit("teaspoons")).toBe("tsp");
	});

	it("normalizes metric units", () => {
		expect(normalizeUnit("gram")).toBe("g");
		expect(normalizeUnit("grams")).toBe("g");
		expect(normalizeUnit("kilogram")).toBe("kg");
		expect(normalizeUnit("milliliter")).toBe("ml");
		expect(normalizeUnit("millilitre")).toBe("ml");
		expect(normalizeUnit("liter")).toBe("l");
		expect(normalizeUnit("litre")).toBe("l");
	});

	it("preserves already-normalized units", () => {
		expect(normalizeUnit("g")).toBe("g");
		expect(normalizeUnit("kg")).toBe("kg");
		expect(normalizeUnit("ml")).toBe("ml");
		expect(normalizeUnit("tbsp")).toBe("tbsp");
	});

	it("preserves non-metric units", () => {
		expect(normalizeUnit("clove")).toBe("clove");
		expect(normalizeUnit("cloves")).toBe("cloves");
		expect(normalizeUnit("tin")).toBe("tin");
	});
});

describe("formatQuantityUnit", () => {
	it("formats metric units without space", () => {
		expect(formatQuantityUnit(500, "g")).toBe("500g");
		expect(formatQuantityUnit(1.5, "kg")).toBe("1.5kg");
		expect(formatQuantityUnit(250, "ml")).toBe("250ml");
	});

	it("formats non-metric units with space", () => {
		expect(formatQuantityUnit(2, "cloves")).toBe("2 cloves");
		expect(formatQuantityUnit(1, "tbsp")).toBe("1 tbsp");
		expect(formatQuantityUnit(3, "tsp")).toBe("3 tsp");
	});

	it("handles null quantities", () => {
		expect(formatQuantityUnit(null, "g")).toBe("g");
		expect(formatQuantityUnit(null, "cloves")).toBe("cloves");
		expect(formatQuantityUnit(null, null)).toBe("");
	});

	it("handles null units", () => {
		expect(formatQuantityUnit(5, null)).toBe("5");
	});

	it("applies quantity rounding", () => {
		expect(formatQuantityUnit(2.333, "g")).toBe("2.3g");
		expect(formatQuantityUnit(0.125, "tsp")).toBe("0.13 tsp");
	});
});
