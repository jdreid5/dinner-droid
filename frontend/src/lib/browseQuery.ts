export const BROWSE_PAGE_SIZE = 24;

export const BROWSE_TIME_LIMITS = [20, 30, 45] as const;
export const BROWSE_KCAL_LIMITS = [500, 650, 800] as const;
export const BROWSE_SORTS = ["newest", "quickest", "calories", "protein", "relevance"] as const;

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

type SearchParamValue = string | string[] | undefined;

function firstParam(raw: SearchParamValue): string | undefined {
	return typeof raw === "string" ? raw : undefined;
}

function parseAllowedInt<T extends number>(raw: SearchParamValue, allowed: readonly T[]): T | null {
	const value = firstParam(raw);
	if (value === undefined || value.trim() === "") return null;
	if (!/^[0-9]+$/.test(value.trim())) return null;
	const parsed = Number(value.trim());
	return (allowed as readonly number[]).includes(parsed) ? (parsed as T) : null;
}

function parsePage(raw: SearchParamValue): number {
	const value = firstParam(raw);
	if (value === undefined || value.trim() === "") return 1;
	if (!/^[1-9][0-9]*$/.test(value.trim())) return 1;
	const parsed = Number(value.trim());
	if (!Number.isSafeInteger(parsed) || parsed < 1) return 1;
	return parsed;
}

function parseSort(raw: SearchParamValue, hasSearch: boolean): BrowseSort {
	const value = firstParam(raw)?.trim();
	const fallback: BrowseSort = hasSearch ? "relevance" : "newest";
	if (!value) return fallback;
	if (!(BROWSE_SORTS as readonly string[]).includes(value)) return fallback;
	if (value === "relevance" && !hasSearch) return "newest";
	return value as BrowseSort;
}

type ReadableSearchParams = {
	get(name: string): string | null;
	getAll(name: string): string[];
};

function isReadableSearchParams(params: unknown): params is ReadableSearchParams {
	return (
		typeof params === "object" &&
		params !== null &&
		typeof (params as ReadableSearchParams).get === "function" &&
		typeof (params as ReadableSearchParams).getAll === "function"
	);
}

export function parseBrowseSearchParams(
	params: Record<string, SearchParamValue> | ReadableSearchParams,
): BrowseQuery {
	const read = (key: string): SearchParamValue => {
		if (isReadableSearchParams(params)) {
			const all = params.getAll(key);
			if (all.length !== 1) return all.length === 0 ? undefined : all;
			return all[0];
		}
		return params[key];
	};

	const q = firstParam(read("q"))?.trim() ?? "";
	return {
		q,
		time: parseAllowedInt(read("time"), BROWSE_TIME_LIMITS),
		kcal: parseAllowedInt(read("kcal"), BROWSE_KCAL_LIMITS),
		fav: firstParam(read("fav")) === "1",
		sort: parseSort(read("sort"), q.length > 0),
		page: parsePage(read("page")),
	};
}

export function browseQueryToSearchParams(query: BrowseQuery): URLSearchParams {
	const params = new URLSearchParams();
	if (query.q) params.set("q", query.q);
	if (query.time !== null) params.set("time", String(query.time));
	if (query.kcal !== null) params.set("kcal", String(query.kcal));
	if (query.fav) params.set("fav", "1");
	const defaultSort: BrowseSort = query.q ? "relevance" : "newest";
	if (query.sort !== defaultSort) params.set("sort", query.sort);
	if (query.page > 1) params.set("page", String(query.page));
	return params;
}

export function browseHref(pathname: string, query: BrowseQuery): string {
	const params = browseQueryToSearchParams(query).toString();
	return params ? `${pathname}?${params}` : pathname;
}

export function browseApiSearch(query: BrowseQuery): string {
	return browseQueryToSearchParams(query).toString();
}

export function hasActiveBrowseFilters(query: BrowseQuery): boolean {
	return query.time !== null || query.kcal !== null || query.fav;
}

export function defaultBrowseSort(q: string): BrowseSort {
	return q ? "relevance" : "newest";
}
