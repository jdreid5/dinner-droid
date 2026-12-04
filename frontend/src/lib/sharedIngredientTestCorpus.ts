/**
 * Shared test corpus for ingredient normalization
 * Used by both backend and frontend test suites to ensure parity
 */

export const INGREDIENT_TEST_CORPUS = [
	// Basic cases
	{ input: "onions", expected: "onions" },
	{ input: "chicken breast", expected: "chicken breast" },
	{ input: "olive oil", expected: "olive oil" },
	
	// Prep words - chopped, diced, etc.
	{ input: "chopped onions", expected: "onions" },
	{ input: "diced tomatoes", expected: "tomatoes" },
	{ input: "sliced mushrooms", expected: "mushrooms" },
	{ input: "minced garlic", expected: "garlic" },
	{ input: "crushed garlic", expected: "garlic" },
	{ input: "grated cheese", expected: "cheese" },
	{ input: "shredded cheese", expected: "cheese" },
	{ input: "cubed potatoes", expected: "potatoes" },
	
	// Size descriptors
	{ input: "large onions", expected: "onions" },
	{ input: "small carrots", expected: "carrots" },
	{ input: "medium potatoes", expected: "potatoes" },
	
	// Quality descriptors
	{ input: "fresh basil", expected: "basil" },
	{ input: "frozen peas", expected: "peas" },
	{ input: "dried oregano", expected: "oregano" },
	
	// Prep words: halved, quartered, pitted, roasted
	{ input: "halved cherry tomatoes", expected: "cherry tomatoes" },
	{ input: "quartered potatoes", expected: "potatoes" },
	{ input: "pitted olives", expected: "olives" },
	{ input: "roasted red peppers", expected: "red peppers" },
	
	// Multiple prep words
	{ input: "large diced onions", expected: "onions" },
	{ input: "fresh chopped parsley", expected: "parsley" },
	{ input: "boneless skinned chicken breast", expected: "chicken breast" },
	
	// Quantities at start
	{ input: "2 onions", expected: "onions" },
	{ input: "1.5 carrots", expected: "carrots" },
	{ input: "1/2 lemon", expected: "lemon" },
	{ input: "400g tomatoes", expected: "tomatoes" },
	{ input: "1kg potatoes", expected: "potatoes" },
	
	// Tin/can/jar of patterns
	{ input: "tin of tomatoes", expected: "tomatoes" },
	{ input: "can of chickpeas", expected: "chickpeas" },
	{ input: "jar of pesto", expected: "pesto" },
	
	// The critical bug case from the issue
	{ input: "400g tin of chopped tomatoes", expected: "chopped tomatoes" },
	
	// Parentheses
	{ input: "tomatoes (about 400g)", expected: "tomatoes" },
	{ input: "basil (optional)", expected: "basil" },
	
	// Comma-separated prep instructions
	{ input: "2 large onions, finely diced", expected: "onions" },
	{ input: "onions, finely diced", expected: "onions" },
	
	// Complex real-world examples
	{ input: "Fresh coriander leaves (optional)", expected: "coriander leaves" },
	{ input: "1 boneless, skinless chicken breast", expected: "skinless chicken breast" },
	
	// Edge cases
	{ input: "", expected: "" },
	{ input: "   ", expected: "" },
	{ input: "Fresh BASIL", expected: "basil" },
	{ input: "CHICKEN BREAST", expected: "chicken breast" },
	
	// Unicode and special characters (for encoding tests)
	{ input: "jalapeño peppers", expected: "jalapeño peppers" },
	{ input: "crème fraîche", expected: "crème fraîche" },
	{ input: "salt & pepper", expected: "salt & pepper" },
	
	// Preserve multi-word names
	{ input: "soy sauce", expected: "soy sauce" },
	{ input: "red wine vinegar", expected: "red wine vinegar" },
	{ input: "spring onions", expected: "spring onions" },
] as const;
