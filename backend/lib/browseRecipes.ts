import type { PrismaClient } from "../generated/prisma/client";
import {
	findRandomVisibleRecipes,
	visibleRecipeWhere,
	type RecipeViewer,
} from "./recipeVisibility";
import {
	BROWSE_RANDOM_SIZE,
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
	if (query.sort === "random") {
		const [picked, total] = await Promise.all([
			findRandomVisibleRecipes(prisma, BROWSE_RANDOM_SIZE, viewer, allowlist),
			prisma.recipe.count({ where: visibleRecipeWhere(viewer, allowlist) }),
		]);
		const ids = picked.map((recipe) => recipe.id);
		const rows =
			ids.length === 0
				? []
				: await prisma.recipe.findMany({
						where: {
							AND: [visibleRecipeWhere(viewer, allowlist), { id: { in: ids } }],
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
		const byId = new Map(rows.map((recipe) => [recipe.id, recipe]));
		return {
			items: ids
				.map((id) => byId.get(id))
				.filter((recipe): recipe is BrowseRecipeRow => recipe !== undefined)
				.map(toBrowseCard),
			total,
			missingCount: 0,
			page: 1,
			pageSize: BROWSE_RANDOM_SIZE,
		};
	}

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
