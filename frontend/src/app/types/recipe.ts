export type Ingredient = {
	name: string;
	qty: number | null;
	unit: string | null;
	altText: string | null;
	isPantry: boolean;
	/** Catalogue row this line is stored against. */
	catalogueIngredientId?: number;
	/** Present only for an ingredient that belongs to the signed-in user. */
	private?: boolean;
	userIngredientId?: number;
}

export type RecipeNutrition = {
	calories: number | null;
	protein: number | null;
	carbohydrate: number | null;
	fat: number | null;
	fibre: number | null;
	salt: number | null;
};

export type Step = {
	n: number;
	body: string;
}

export type Recipe = {
	id: number;
	title: string;
	sourceUrl?: string | null;
	imageUrl?: string | null;
	imageKey?: string | null;
	tags?: string[];
	servings?: number | null;
	cookMinutes?: number | null;
	calories?: number | null;
	protein?: number | null;
	carbohydrate?: number | null;
	fat?: number | null;
	fibre?: number | null;
	salt?: number | null;
	notes?: string | null;
	steps?: Step[];
	ingredients?: Ingredient[];
	/** True when the signed-in user owns this recipe. */
	isOwner?: boolean;
}

export type Nutrition = {
	calories?: number | null;
	protein?: number | null;
	carbohydrate?: number | null;
	fat?: number | null;
	fibre?: number | null;
	salt?: number | null;
}

export type PlanItemSummary = {
	recipeId: number;
	title: string;
	imageUrl: string | null;
	cookMinutes: number | null;
	dayIndex: number | null;
	/** Per-recipe override. Null uses the plan-wide portion count. */
	portions: number | null;
	servings: number | null;
	/** Per-portion nutrition. Absent on older payloads; null fields mean unset. */
	nutrition?: RecipeNutrition;
};

export type PlanNutritionSummary = RecipeNutrition & {
	includedRecipeCount: number;
	excludedRecipeCount: number;
	omittedFieldCounts: Record<keyof RecipeNutrition, number>;
};

export type Plan = {
	id: number;
	startsOn: string;
	notes: string | null;
	createdAt: string;
	items: PlanItemSummary[];
	nutritionSummary?: PlanNutritionSummary;
};

export type ShoppingListItem = {
	ingredientId?: number;
	userIngredientId?: number;
	name: string;
	qty: number | null;
	unit: string | null;
	isPantry: boolean;
	/** True for a private ingredient. Those lines have no retailer product. */
	private?: boolean;
	/** Present only for a plan extra that is not a recipe ingredient. */
	extraId?: number;
	/** Free-text amount for an extra. Never treated as a number. */
	qtyText?: string | null;
};

export type PlanExtra = {
	id: number;
	name: string;
	qtyText: string | null;
};

export type PinnedProduct = {
	id: number;
	productId: string;
	name: string;
	productUrl: string;
};

export type ProductChoice = {
	ingredientId: number;
	retailerSlug: string;
	label: string | null;
	product: PinnedProduct;
	updatedAt: string;
};

export type RecipeIngredientInput =
	| string
	| {
			line: string;
			catalogueIngredientId?: number;
			userIngredientId?: number;
			createPrivateName?: string;
	  };

export type RecipeWriteBody = {
	title: string;
	servings: number;
	cookMinutes: number;
	imageUrl: string | null;
	imageKey: string | null;
	sourceUrl: string | null;
	steps: { n: number; body: string }[];
	ingredients: RecipeIngredientInput[];
	tags: string[];
	calories: number | null;
	protein: number | null;
	carbohydrate: number | null;
	fat: number | null;
	fibre: number | null;
	salt: number | null;
};

export type User = {
	id: number;
	email: string;
	name: string | null;
};

export type FavouriteRecipe = {
	id: number;
	title: string;
	imageUrl: string | null;
	cookMinutes: number | null;
	favouritedAt: string;
};