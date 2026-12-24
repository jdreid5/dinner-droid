import { RECIPE_COLLECTION } from "./recipeCollection";
import type { RecipeSearchDocument } from "./recipeDocument";
import { getTypesenseSearchClient } from "./typesenseClient";

export const TYPESENSE_MAX_PER_PAGE = 250;

export class SearchUnavailableError extends Error {
	constructor(cause?: unknown) {
		super("search_unavailable");
		this.name = "SearchUnavailableError";
		if (cause !== undefined) {
			this.cause = cause;
		}
	}
}

type MultiSearchResult = {
	found?: number;
	hits?: { document: RecipeSearchDocument }[];
	error?: string;
	code?: number;
};

/**
 * Rank every Typesense match whose id is in `visibleIds`.
 * Uses multi_search so a few thousand ids are not capped by the 4,000-character
 * query-string limit, and pages past Typesense's 250-hit maximum.
 */
export async function searchVisibleRecipeIds(
	query: string,
	visibleIds: readonly number[],
): Promise<number[]> {
	const trimmed = query.trim();
	if (!trimmed || visibleIds.length === 0) return [];

	const allowed = new Set(visibleIds);
	const filterBy = `id:[${visibleIds.join(",")}]`;
	const client = getTypesenseSearchClient();
	const ranked: number[] = [];
	let page = 1;
	let found = Infinity;

	try {
		while (ranked.length < found) {
			const response = await client.multiSearch.perform({
				searches: [
					{
						collection: RECIPE_COLLECTION,
						q: trimmed,
						query_by: "title,ingredients",
						query_by_weights: "3,1",
						num_typos: 2,
						prefix: true,
						filter_by: filterBy,
						per_page: TYPESENSE_MAX_PER_PAGE,
						page,
						max_candidates: 10000,
						include_fields: "id",
						highlight_fields: "none",
						highlight_full_fields: "none",
					},
				],
			});

			const result = response.results[0] as MultiSearchResult | undefined;
			if (!result || result.error) {
				throw new SearchUnavailableError(result?.error ?? "empty search result");
			}

			found = result.found ?? 0;
			const hits = result.hits ?? [];
			for (const hit of hits) {
				const id = Number(hit.document.id);
				if (!Number.isNaN(id) && allowed.has(id)) {
					ranked.push(id);
				}
			}

			if (hits.length < TYPESENSE_MAX_PER_PAGE) break;
			page += 1;
		}
	} catch (err) {
		if (err instanceof SearchUnavailableError) throw err;
		throw new SearchUnavailableError(err);
	}

	return ranked;
}
