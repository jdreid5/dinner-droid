export const BROWSE_PAGE_SIZE = 24;
export const BROWSE_RANDOM_SIZE = 16;

export const BROWSE_TIME_LIMITS = [20, 30, 45] as const;
export const BROWSE_KCAL_LIMITS = [500, 650, 800] as const;
export const BROWSE_SORTS = ["random", "newest", "quickest", "calories", "protein", "relevance"] as const;

export type BrowseTimeLimit = (typeof BROWSE_TIME_LIMITS)[number];
export type BrowseKcalLimit = (typeof BROWSE_KCAL_LIMITS)[number];
export type BrowseSort = (typeof BROWSE_SORTS)[number];

export type BrowseQuery = {
	q: string;
	time: BrowseTimeLimit | null;
	kcal: BrowseKcalLimit | null;
	fav: boolean;
	sort: BrowseSort;
	page: number;
};

export type BrowseRecipeRow = {
	id: number;
	title: string;
	imageUrl: string | null;
	cookMinutes: number | null;
	calories: number | null;
	protein: number | null;
	createdAt: Date;
};

export type BrowseRecipeCard = {
	id: number;
	title: string;
	imageUrl: string | null;
	cookMinutes: number | null;
	calories: number | null;
	protein: number | null;
};

export type BrowseRecipesResult = {
	items: BrowseRecipeCard[];
	total: number;
	missingCount: number;
	page: number;
	pageSize: number;
};

export const EMPTY_BROWSE_RESULT: BrowseRecipesResult = {
	items: [],
	total: 0,
	missingCount: 0,
	page: 1,
	pageSize: BROWSE_PAGE_SIZE,
};

/** Repeated query values arrive as arrays and are ignored. */
export function firstQueryValue(raw: unknown): string | undefined {
	return typeof raw === "string" ? raw : undefined;
}

function parseAllowedInt<T extends number>(raw: unknown, allowed: readonly T[]): T | null {
	const value = firstQueryValue(raw);
	if (value === undefined || value.trim() === "") return null;
	if (!/^[0-9]+$/.test(value.trim())) return null;
	const parsed = Number(value.trim());
	return (allowed as readonly number[]).includes(parsed) ? (parsed as T) : null;
}

function parsePage(raw: unknown): number {
	const value = firstQueryValue(raw);
	if (value === undefined || value.trim() === "") return 1;
	if (!/^[1-9][0-9]*$/.test(value.trim())) return 1;
	const parsed = Number(value.trim());
	if (!Number.isSafeInteger(parsed) || parsed < 1) return 1;
	return parsed;
}

export function defaultBrowseSort(hasSearch: boolean, hasFilter: boolean): BrowseSort {
	if (hasSearch) return "relevance";
	if (hasFilter) return "newest";
	return "random";
}

function parseSort(raw: unknown, hasSearch: boolean, hasFilter: boolean): BrowseSort {
	const value = firstQueryValue(raw)?.trim();
	const fallback = defaultBrowseSort(hasSearch, hasFilter);
	if (!value) return fallback;
	if (!(BROWSE_SORTS as readonly string[]).includes(value)) return fallback;
	if (value === "relevance" && !hasSearch) return fallback;
	if (value === "random" && (hasSearch || hasFilter)) return fallback;
	return value as BrowseSort;
}

export function parseBrowseQuery(query: {
	q?: unknown;
	time?: unknown;
	kcal?: unknown;
	fav?: unknown;
	sort?: unknown;
	page?: unknown;
}): BrowseQuery {
	const q = firstQueryValue(query.q)?.trim() ?? "";
	const time = parseAllowedInt(query.time, BROWSE_TIME_LIMITS);
	const kcal = parseAllowedInt(query.kcal, BROWSE_KCAL_LIMITS);
	const fav = firstQueryValue(query.fav) === "1";
	const sort = parseSort(query.sort, q.length > 0, time !== null || kcal !== null || fav);
	return {
		q,
		time,
		kcal,
		fav,
		sort,
		page: sort === "random" ? 1 : parsePage(query.page),
	};
}

export function recipePassesValueFilters(
	recipe: Pick<BrowseRecipeRow, "cookMinutes" | "calories">,
	query: Pick<BrowseQuery, "time" | "kcal">,
): boolean {
	if (query.time !== null) {
		if (recipe.cookMinutes === null || recipe.cookMinutes > query.time) return false;
	}
	if (query.kcal !== null) {
		if (recipe.calories === null || recipe.calories > query.kcal) return false;
	}
	return true;
}

/**
 * A recipe left out only because a filtered value is missing, and which still
 * matches every limit it does have a value for.
 */
export function recipeMissingOnlyFilteredValues(
	recipe: Pick<BrowseRecipeRow, "cookMinutes" | "calories">,
	query: Pick<BrowseQuery, "time" | "kcal">,
): boolean {
	if (query.time === null && query.kcal === null) return false;
	if (recipePassesValueFilters(recipe, query)) return false;

	if (query.time !== null) {
		if (recipe.cookMinutes !== null && recipe.cookMinutes > query.time) return false;
	}
	if (query.kcal !== null) {
		if (recipe.calories !== null && recipe.calories > query.kcal) return false;
	}

	const missingTime = query.time !== null && recipe.cookMinutes === null;
	const missingKcal = query.kcal !== null && recipe.calories === null;
	return missingTime || missingKcal;
}

const titleCollator = new Intl.Collator("en", { sensitivity: "accent" });

function compareTitleThenId(a: BrowseRecipeRow, b: BrowseRecipeRow): number {
	const title = titleCollator.compare(a.title, b.title);
	if (title !== 0) return title;
	return a.id - b.id;
}

function compareNullableAsc(
	aValue: number | null,
	bValue: number | null,
): number | null {
	const aMissing = aValue === null;
	const bMissing = bValue === null;
	if (aMissing && bMissing) return 0;
	if (aMissing) return 1;
	if (bMissing) return -1;
	if (aValue === bValue) return 0;
	return aValue < bValue ? -1 : 1;
}

function compareNullableDesc(
	aValue: number | null,
	bValue: number | null,
): number | null {
	const aMissing = aValue === null;
	const bMissing = bValue === null;
	if (aMissing && bMissing) return 0;
	if (aMissing) return 1;
	if (bMissing) return -1;
	if (aValue === bValue) return 0;
	return aValue > bValue ? -1 : 1;
}

export function sortBrowseRecipes(
	recipes: BrowseRecipeRow[],
	sort: BrowseSort,
	relevanceOrder: readonly number[] | null,
): BrowseRecipeRow[] {
	const copy = [...recipes];
	if (sort === "relevance" && relevanceOrder) {
		const rank = new Map(relevanceOrder.map((id, index) => [id, index]));
		copy.sort((a, b) => (rank.get(a.id) ?? Number.MAX_SAFE_INTEGER) - (rank.get(b.id) ?? Number.MAX_SAFE_INTEGER));
		return copy;
	}

	copy.sort((a, b) => {
		if (sort === "newest" || sort === "relevance") {
			const time = b.createdAt.getTime() - a.createdAt.getTime();
			if (time !== 0) return time;
			return b.id - a.id;
		}
		if (sort === "quickest") {
			const value = compareNullableAsc(a.cookMinutes, b.cookMinutes);
			if (value) return value;
			return compareTitleThenId(a, b);
		}
		if (sort === "calories") {
			const value = compareNullableAsc(a.calories, b.calories);
			if (value) return value;
			return compareTitleThenId(a, b);
		}
		const value = compareNullableDesc(a.protein, b.protein);
		if (value) return value;
		return compareTitleThenId(a, b);
	});
	return copy;
}

export function paginateBrowseRecipes<T>(
	recipes: T[],
	requestedPage: number,
	pageSize: number = BROWSE_PAGE_SIZE,
): { items: T[]; page: number; total: number } {
	const total = recipes.length;
	const lastPage = Math.max(1, Math.ceil(total / pageSize) || 1);
	const page = total === 0 ? 1 : Math.min(requestedPage, lastPage);
	const start = (page - 1) * pageSize;
	return {
		items: recipes.slice(start, start + pageSize),
		page,
		total,
	};
}

export function toBrowseCard(recipe: BrowseRecipeRow): BrowseRecipeCard {
	return {
		id: recipe.id,
		title: recipe.title,
		imageUrl: recipe.imageUrl,
		cookMinutes: recipe.cookMinutes,
		calories: recipe.calories,
		protein: recipe.protein,
	};
}
