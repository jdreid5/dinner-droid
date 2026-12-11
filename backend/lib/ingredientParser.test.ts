import { describe, expect, it } from "vitest";
import { normalizeUnit } from "./ingredientNormalizer";
import {
	parseIngredientLine,
	type IngredientQuantity,
	type ParsedIngredientLine,
} from "./ingredientParser";

type ExpectedLine = {
	line: string;
	quantity: IngredientQuantity | null;
	unit: string | null;
	name: string;
	notes?: string | null;
};

const LINES: ExpectedLine[] = [
	// Weights and volumes
	{ line: "200g spaghetti", quantity: 200, unit: "g", name: "spaghetti" },
	{ line: "500 grams beef mince", quantity: 500, unit: "g", name: "beef mince" },
	{ line: "1.5kg potatoes", quantity: 1.5, unit: "kg", name: "potatoes" },
	{ line: "1 kg flour", quantity: 1, unit: "kg", name: "flour" },
	{ line: "2 kilogrammes carrots", quantity: 2, unit: "kg", name: "carrots" },
	{ line: "250ml milk", quantity: 250, unit: "ml", name: "milk" },
	{ line: "150 millilitres double cream", quantity: 150, unit: "ml", name: "double cream" },
	{ line: "1 litre vegetable stock", quantity: 1, unit: "l", name: "vegetable stock" },
	{ line: "2 litres water", quantity: 2, unit: "l", name: "water" },
	{ line: "1 liter chicken stock", quantity: 1, unit: "l", name: "chicken stock" },
	{ line: "15ml olive oil", quantity: 15, unit: "ml", name: "olive oil" },
	{ line: "2 tbsp olive oil", quantity: 2, unit: "tbsp", name: "olive oil" },
	{ line: "1 tablespoon tomato purée", quantity: 1, unit: "tbsp", name: "tomato purée" },
	{ line: "3 tablespoons plain flour", quantity: 3, unit: "tbsp", name: "plain flour" },
	{ line: "1 tsp dried oregano", quantity: 1, unit: "tsp", name: "dried oregano" },
	{ line: "2 teaspoons caster sugar", quantity: 2, unit: "tsp", name: "caster sugar" },
	{ line: "1 cup basmati rice", quantity: 1, unit: "cup", name: "basmati rice" },
	{ line: "2 cups self-raising flour", quantity: 2, unit: "cup", name: "self-raising flour" },
	{ line: "4 oz cheddar", quantity: 4, unit: "oz", name: "cheddar" },
	{ line: "1 pound minced beef", quantity: 1, unit: "lb", name: "minced beef" },
	{ line: "2 ounces butter", quantity: 2, unit: "oz", name: "butter" },
	{ line: "1 pint milk", quantity: 1, unit: "pint", name: "milk" },
	{ line: "1 heaped tsp cumin", quantity: 1, unit: "tsp", name: "cumin", notes: "heaped" },
	{ line: "1 level tbsp cocoa powder", quantity: 1, unit: "tbsp", name: "cocoa powder", notes: "level" },
	{ line: "1 packed cup spinach", quantity: 1, unit: "cup", name: "spinach", notes: "packed" },

	// Fractions, mixed numbers, decimals, ranges
	{ line: "1/2 lemon", quantity: 0.5, unit: null, name: "lemon" },
	{ line: "1/4 tsp salt", quantity: 0.25, unit: "tsp", name: "salt" },
	{ line: "3/4 cup milk", quantity: 0.75, unit: "cup", name: "milk" },
	{ line: "1/3 cup sugar", quantity: 0.3333, unit: "cup", name: "sugar" },
	{ line: "2/3 cup yoghurt", quantity: 0.6667, unit: "cup", name: "yoghurt" },
	{ line: "1/8 tsp cayenne", quantity: 0.125, unit: "tsp", name: "cayenne" },
	{ line: "½ onion", quantity: 0.5, unit: null, name: "onion" },
	{ line: "¼ tsp chilli flakes", quantity: 0.25, unit: "tsp", name: "chilli flakes" },
	{ line: "1½ tbsp olive oil", quantity: 1.5, unit: "tbsp", name: "olive oil" },
	{ line: "1 1/2 tbsp honey", quantity: 1.5, unit: "tbsp", name: "honey" },
	{ line: "2 1/4 cups plain flour", quantity: 2.25, unit: "cup", name: "plain flour" },
	{ line: "2½ tbsp soy sauce", quantity: 2.5, unit: "tbsp", name: "soy sauce" },
	{ line: "0.5 tsp vanilla extract", quantity: 0.5, unit: "tsp", name: "vanilla extract" },
	{ line: "2-3 tbsp olive oil", quantity: { min: 2, max: 3 }, unit: "tbsp", name: "olive oil" },
	{ line: "2–3 cloves garlic", quantity: { min: 2, max: 3 }, unit: "clove", name: "garlic" },
	{ line: "100-150g spinach", quantity: { min: 100, max: 150 }, unit: "g", name: "spinach" },
	{ line: "100g-150g spinach", quantity: { min: 100, max: 150 }, unit: "g", name: "spinach" },
	{ line: "1/2-1 tsp salt", quantity: { min: 0.5, max: 1 }, unit: "tsp", name: "salt" },
	{ line: "½–1 tsp chilli flakes", quantity: { min: 0.5, max: 1 }, unit: "tsp", name: "chilli flakes" },
	{ line: "2 to 3 carrots", quantity: { min: 2, max: 3 }, unit: null, name: "carrots" },
	{ line: "1-2 tbsp water", quantity: { min: 1, max: 2 }, unit: "tbsp", name: "water" },

	// Tins, packs, and x multipliers
	{ line: "400g tin of chopped tomatoes", quantity: 1, unit: "tin", name: "chopped tomatoes", notes: "400g" },
	{ line: "400g tin chopped tomatoes", quantity: 1, unit: "tin", name: "chopped tomatoes", notes: "400g" },
	{ line: "2 x 400g tins chopped tomatoes", quantity: 2, unit: "tin", name: "chopped tomatoes", notes: "400g" },
	{ line: "2 x 400g tins of chopped tomatoes", quantity: 2, unit: "tin", name: "chopped tomatoes", notes: "400g" },
	{ line: "2x400g cans chickpeas", quantity: 2, unit: "tin", name: "chickpeas", notes: "400g" },
	{ line: "2 × 400g cans of black beans", quantity: 2, unit: "tin", name: "black beans", notes: "400g" },
	{ line: "1 x 400g tin chopped tomatoes", quantity: 1, unit: "tin", name: "chopped tomatoes", notes: "400g" },
	{ line: "2 400g tins chopped tomatoes", quantity: 2, unit: "tin", name: "chopped tomatoes", notes: "400g" },
	{ line: "2 tins chopped tomatoes", quantity: 2, unit: "tin", name: "chopped tomatoes" },
	{ line: "1 can of coconut milk", quantity: 1, unit: "tin", name: "coconut milk" },
	{ line: "2 cans kidney beans", quantity: 2, unit: "tin", name: "kidney beans" },
	{ line: "250ml pot of double cream", quantity: 1, unit: "pot", name: "double cream", notes: "250ml" },
	{ line: "2 x 180g packs halloumi", quantity: 2, unit: "pack", name: "halloumi", notes: "180g" },
	{ line: "1 packet parsley", quantity: 1, unit: "pack", name: "parsley" },
	{ line: "2 x 150g salmon fillets", quantity: 300, unit: "g", name: "salmon fillets", notes: "2 x 150g" },
	{ line: "2 x salmon fillets", quantity: 2, unit: null, name: "salmon fillets" },
	{ line: "3 x 180g packs of feta", quantity: 3, unit: "pack", name: "feta", notes: "180g" },
	{ line: "2-3 x 400g tins chopped tomatoes", quantity: { min: 2, max: 3 }, unit: "tin", name: "chopped tomatoes", notes: "400g" },

	// No quantity, articles, vague amounts
	{ line: "salt and pepper", quantity: null, unit: null, name: "salt and pepper" },
	{ line: "salt & pepper", quantity: null, unit: null, name: "salt & pepper" },
	{ line: "salt & black pepper", quantity: null, unit: null, name: "salt & black pepper" },
	{ line: "a handful of basil", quantity: 1, unit: "handful", name: "basil" },
	{ line: "handful of fresh basil", quantity: 1, unit: "handful", name: "basil", notes: "fresh" },
	{ line: "a generous handful of spinach", quantity: 1, unit: "handful", name: "spinach", notes: "generous" },
	{ line: "a pinch of salt", quantity: 1, unit: "pinch", name: "salt" },
	{ line: "pinch of cayenne pepper", quantity: 1, unit: "pinch", name: "cayenne pepper" },
	{ line: "an onion", quantity: 1, unit: null, name: "onion" },
	{ line: "a large onion", quantity: 1, unit: null, name: "onion", notes: "large" },
	{ line: "a couple of onions", quantity: 2, unit: null, name: "onions" },
	{ line: "a couple of cloves of garlic", quantity: 2, unit: "clove", name: "garlic" },
	{ line: "a few sprigs of thyme", quantity: null, unit: "sprig", name: "thyme", notes: "a few" },
	{ line: "a little olive oil", quantity: null, unit: null, name: "olive oil", notes: "a little" },
	{ line: "some basil", quantity: null, unit: null, name: "basil", notes: "some" },
	{ line: "little gem lettuce", quantity: null, unit: null, name: "little gem lettuce" },
	{ line: "a little gem lettuce", quantity: 1, unit: null, name: "little gem lettuce" },
	{ line: "half a lemon", quantity: 0.5, unit: null, name: "lemon" },
	{ line: "half a tsp of salt", quantity: 0.5, unit: "tsp", name: "salt" },
	{ line: "quarter of a cucumber", quantity: 0.25, unit: null, name: "cucumber" },
	{ line: "knob of butter", quantity: 1, unit: "knob", name: "butter" },
	{ line: "a drizzle of olive oil", quantity: 1, unit: "drizzle", name: "olive oil" },
	{ line: "splash of milk", quantity: 1, unit: "splash", name: "milk" },
	{ line: "glug of oil", quantity: 1, unit: "glug", name: "oil" },
	{ line: "bunch of coriander", quantity: 1, unit: "bunch", name: "coriander" },
	{ line: "2 bunches of spring onions", quantity: 2, unit: "bunch", name: "spring onions" },
	{ line: "sprig of rosemary", quantity: 1, unit: "sprig", name: "rosemary" },
	{ line: "tin of chopped tomatoes", quantity: 1, unit: "tin", name: "chopped tomatoes" },
	{ line: "jar of pesto", quantity: 1, unit: "jar", name: "pesto" },

	// Garlic, prep notes, brackets, descriptors
	{ line: "2 garlic cloves, crushed", quantity: 2, unit: "clove", name: "garlic", notes: "crushed" },
	{ line: "2 cloves garlic", quantity: 2, unit: "clove", name: "garlic" },
	{ line: "2 cloves of garlic", quantity: 2, unit: "clove", name: "garlic" },
	{ line: "4 garlic cloves", quantity: 4, unit: "clove", name: "garlic" },
	{ line: "1 tsp ground cloves", quantity: 1, unit: "tsp", name: "ground cloves" },
	{ line: "2 large onions, finely diced", quantity: 2, unit: null, name: "onions", notes: "large, finely diced" },
	{ line: "1 onion, chopped", quantity: 1, unit: null, name: "onion", notes: "chopped" },
	{ line: "finely chopped parsley", quantity: null, unit: null, name: "parsley", notes: "finely chopped" },
	{ line: "freshly ground black pepper", quantity: null, unit: null, name: "black pepper", notes: "freshly ground" },
	{ line: "chopped tomatoes", quantity: null, unit: null, name: "chopped tomatoes" },
	{ line: "fresh basil", quantity: null, unit: null, name: "basil", notes: "fresh" },
	{ line: "frozen peas", quantity: null, unit: null, name: "frozen peas" },
	{ line: "dried apricots", quantity: null, unit: null, name: "dried apricots" },
	{ line: "skinless boneless chicken thighs", quantity: null, unit: null, name: "chicken thighs", notes: "skinless boneless" },
	{ line: "2 large free-range eggs", quantity: 2, unit: null, name: "eggs", notes: "large free-range" },
	{ line: "1 small onion", quantity: 1, unit: null, name: "onion", notes: "small" },
	{ line: "3 medium carrots", quantity: 3, unit: null, name: "carrots", notes: "medium" },
	{ line: "1 unwaxed lemon", quantity: 1, unit: null, name: "lemon", notes: "unwaxed" },
	{ line: "basil (optional)", quantity: null, unit: null, name: "basil", notes: "optional" },
	{ line: "tomatoes (about 400g)", quantity: null, unit: null, name: "tomatoes", notes: "about 400g" },
	{ line: "2 large onions (about 300g), finely diced", quantity: 2, unit: null, name: "onions", notes: "large, finely diced, about 300g" },
	{ line: "salt, to taste", quantity: null, unit: null, name: "salt", notes: "to taste" },
	{ line: "salt and pepper to taste", quantity: null, unit: null, name: "salt and pepper", notes: "to taste" },
	{ line: "butter, for greasing", quantity: null, unit: null, name: "butter", notes: "for greasing" },
	{ line: "plain flour, plus extra for dusting", quantity: null, unit: null, name: "plain flour", notes: "plus extra for dusting" },
	{ line: "about 400g tomatoes", quantity: 400, unit: "g", name: "tomatoes", notes: "about" },
	{ line: "roughly 2 tbsp oil", quantity: 2, unit: "tbsp", name: "oil", notes: "roughly" },
	{ line: "juice of 1 lemon", quantity: 1, unit: null, name: "lemon juice" },
	{ line: "zest of 1 lemon", quantity: 1, unit: null, name: "lemon zest" },
	{ line: "juice of half a lemon", quantity: 0.5, unit: null, name: "lemon juice" },
	{ line: "zest and juice of 1 lemon", quantity: 1, unit: null, name: "lemon", notes: "zest and juice" },
	{ line: "1 head of broccoli", quantity: 1, unit: "head", name: "broccoli" },
	{ line: "1 bulb of garlic", quantity: 1, unit: "bulb", name: "garlic" },
	{ line: "2 slices of bread", quantity: 2, unit: "slice", name: "bread" },
	{ line: "4 rashers streaky bacon", quantity: 4, unit: "rasher", name: "streaky bacon" },
	{ line: "1 cinnamon stick", quantity: 1, unit: null, name: "cinnamon stick" },
	{ line: "2 sticks of butter", quantity: 2, unit: "stick", name: "butter" },
	{ line: "one large onion", quantity: 1, unit: null, name: "onion", notes: "large" },
	{ line: "two garlic cloves", quantity: 2, unit: "clove", name: "garlic" },
	{ line: "dozen eggs", quantity: 12, unit: null, name: "eggs" },

	// List markers, product names that must stay intact, junk
	{ line: "1. 200g plain flour", quantity: 200, unit: "g", name: "plain flour" },
	{ line: "2) 3 tbsp oil", quantity: 3, unit: "tbsp", name: "oil" },
	{ line: "• 2 carrots", quantity: 2, unit: null, name: "carrots" },
	{ line: "- 1 onion", quantity: 1, unit: null, name: "onion" },
	{ line: "1. onion", quantity: 1, unit: null, name: "onion" },
	{ line: "extra-virgin olive oil", quantity: null, unit: null, name: "extra-virgin olive oil" },
	{ line: "self-raising flour", quantity: null, unit: null, name: "self-raising flour" },
	{ line: "sun-dried tomatoes", quantity: null, unit: null, name: "sun-dried tomatoes" },
	{ line: "00 flour", quantity: null, unit: null, name: "00 flour" },
	{ line: "T55 flour", quantity: null, unit: null, name: "t55 flour" },
	{ line: "red, yellow and green peppers", quantity: null, unit: null, name: "red yellow and green peppers" },
	{ line: "boneless, skinless chicken breast", quantity: null, unit: null, name: "chicken breast", notes: "boneless skinless" },
	{ line: "Chicken Breast", quantity: null, unit: null, name: "chicken breast" },
	{ line: "  200g  spaghetti  ", quantity: 200, unit: "g", name: "spaghetti" },
	{ line: "ground almonds", quantity: null, unit: null, name: "ground almonds" },
	{ line: "whole milk", quantity: null, unit: null, name: "whole milk" },
	{ line: "crème fraîche", quantity: null, unit: null, name: "crème fraîche" },
	{ line: "jalapeño", quantity: null, unit: null, name: "jalapeño" },
	{ line: "", quantity: null, unit: null, name: "" },
	{ line: "   ", quantity: null, unit: null, name: "" },
	{ line: "---", quantity: null, unit: null, name: "" },
	{ line: "...", quantity: null, unit: null, name: "" },
	{ line: "n/a", quantity: null, unit: null, name: "" },
	{ line: "Ingredients", quantity: null, unit: null, name: "" },
	{ line: "Ingredients:", quantity: null, unit: null, name: "" },
	{ line: "Method", quantity: null, unit: null, name: "" },
	{ line: "For the sauce:", quantity: null, unit: null, name: "" },
	{ line: "For the dough", quantity: null, unit: null, name: "" },
	{ line: "To serve", quantity: null, unit: null, name: "" },
	{ line: "You will need:", quantity: null, unit: null, name: "" },
	{ line: "100g-150ml stock", quantity: null, unit: null, name: "100g-150ml stock" },
];

function expectLine(row: ExpectedLine): ParsedIngredientLine {
	const parsed = parseIngredientLine(row.line);
	expect(parsed.original, row.line).toBe(row.line);
	expect(parsed.quantity, row.line).toEqual(row.quantity);
	expect(parsed.unit, row.line).toBe(row.unit);
	expect(parsed.name, row.line).toBe(row.name);
	expect(parsed.notes, row.line).toBe(row.notes ?? null);
	return parsed;
}

describe("parseIngredientLine", () => {
	it("covers a large set of realistic UK recipe lines", () => {
		expect(LINES.length).toBeGreaterThanOrEqual(80);
		for (const row of LINES) expectLine(row);
	});

	it.each(LINES.map((row) => [row.line, row] as const))("parses %s", (_line, row) => {
		expectLine(row);
	});

	it("agrees with normalizeUnit for units that helper already canonicalises", () => {
		const cases: Array<[string, string]> = [
			["tablespoon", "tbsp"],
			["tablespoons", "tbsp"],
			["teaspoon", "tsp"],
			["teaspoons", "tsp"],
			["gram", "g"],
			["grams", "g"],
			["kilogram", "kg"],
			["millilitre", "ml"],
			["millilitres", "ml"],
			["litre", "l"],
			["litres", "l"],
			["ounce", "oz"],
			["ounces", "oz"],
			["pound", "lb"],
			["pounds", "lb"],
		];
		for (const [raw, expected] of cases) {
			expect(normalizeUnit(raw)).toBe(expected);
			expect(parseIngredientLine(`2 ${raw} sugar`).unit).toBe(expected);
		}
	});

	it("preserves the original line exactly, including surrounding spaces", () => {
		const line = "  200g spaghetti  ";
		expect(parseIngredientLine(line).original).toBe(line);
	});

	it("does not throw on odd or empty input", () => {
		for (const line of ["", "   ", "@@", "n/a", "2", "cloves", "?? salt"]) {
			expect(() => parseIngredientLine(line)).not.toThrow();
		}
	});
});
