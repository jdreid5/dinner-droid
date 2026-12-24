import type { PrismaClient } from "../generated/prisma/client";
import {
	visibleRecipeWhere,
	type RecipeViewer,
} from "./recipeVisibility";
import {
	EMPTY_BROWSE_RESULT,
	paginateBrowseRecipes,
	parseBrowseQuery,
	recipeMissingOnlyFilteredValues,
	recipePassesValueFilters,
	sortBrowseRecipes,
	toBrowseCard,
	type BrowseQuery,
	type BrowseRecipeRow,
	type BrowseRecipesResult,
} from "./browseQuery";
import { searchVisibleRecipeIds } from "../search/searchVisibleRecipeIds";

export type SearchVisibleRecipeIdsFn = typeof searchVisibleRecipeIds;

export async function loadVisibleBrowseRecipes(
	prisma: PrismaClient,
	viewer: RecipeViewer,
	allowlist: ReadonlySet<string>,
	favouritesOnly: boolean,
): Promise<BrowseRecipeRow[]> {
	return prisma.recipe.findMany({
		where: {
			AND: [
				visibleRecipeWhere(viewer, allowlist),
				...(favouritesOnly ? [{ favourites: { some: { userId: viewer.id } } }] : []),
			],
		},
		select: {
			id: true,
			title: true,
			imageUrl: true,
			cookMinutes: true,
			calories: true,
			protein: true,
			createdAt: true,
		},
	});
}

export async function browseRecipes(
	prisma: PrismaClient,
	viewer: RecipeViewer | null,
	allowlist: ReadonlySet<string>,
	rawQuery: Parameters<typeof parseBrowseQuery>[0],
	searchIds: SearchVisibleRecipeIdsFn = searchVisibleRecipeIds,
): Promise<BrowseRecipesResult> {
	if (!viewer) return EMPTY_BROWSE_RESULT;

	const query = parseBrowseQuery(rawQuery);
	const visible = await loadVisibleBrowseRecipes(prisma, viewer, allowlist, query.fav);

	let candidates = visible;
	let relevanceOrder: number[] | null = null;

	if (query.q) {
		const rankedIds = await searchIds(
			query.q,
			visible.map((recipe) => recipe.id),
		);
		const byId = new Map(visible.map((recipe) => [recipe.id, recipe]));
		candidates = rankedIds
			.map((id) => byId.get(id))
			.filter((recipe): recipe is BrowseRecipeRow => recipe !== undefined);
		relevanceOrder = candidates.map((recipe) => recipe.id);
	}

	const matching = candidates.filter((recipe) => recipePassesValueFilters(recipe, query));
	const missingCount = candidates.filter((recipe) =>
		recipeMissingOnlyFilteredValues(recipe, query),
	).length;

	const sorted = sortBrowseRecipes(matching, query.sort, relevanceOrder);
	const paged = paginateBrowseRecipes(sorted, query.page);

	return {
		items: paged.items.map(toBrowseCard),
		total: paged.total,
		missingCount,
		page: paged.page,
		pageSize: EMPTY_BROWSE_RESULT.pageSize,
	};
}

export type { BrowseQuery, BrowseRecipesResult };
