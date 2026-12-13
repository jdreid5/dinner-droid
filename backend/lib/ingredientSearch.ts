/**
 * Authenticated ingredient picker search.
 *
 * Results are the shared catalogue plus the caller's own private ingredients.
 * This module only reads. It does not create Ingredient or UserIngredient rows.
 */

import type { PrismaClient } from "../generated/prisma/client";

export const INGREDIENT_SEARCH_LIMIT = 20;
export const MAX_INGREDIENT_SEARCH_QUERY_LENGTH = 80;

export type IngredientSearchHit = {
	source: "catalogue" | "private";
	id: number;
	name: string;
};

type NamedRow = { id: number; name: string };

export function validateIngredientSearchQuery(
	raw: unknown,
): { ok: true; query: string } | { ok: false; error: string } {
	if (typeof raw !== "string") {
		return { ok: false, error: "q is required" };
	}
	const query = raw.trim();
	if (query.length === 0) {
		return { ok: false, error: "q is required" };
	}
	if (query.length > MAX_INGREDIENT_SEARCH_QUERY_LENGTH) {
		return {
			ok: false,
			error: `q must be at most ${MAX_INGREDIENT_SEARCH_QUERY_LENGTH} characters`,
		};
	}
	return { ok: true, query };
}

function matchRank(name: string, query: string): number {
	const lower = name.toLowerCase();
	const needle = query.toLowerCase();
	if (lower === needle) return 0;
	if (lower.startsWith(needle)) return 1;
	return 2;
}

export function rankIngredientSearchHits(
	query: string,
	catalogue: readonly NamedRow[],
	privateRows: readonly NamedRow[],
	limit = INGREDIENT_SEARCH_LIMIT,
): IngredientSearchHit[] {
	const hits: IngredientSearchHit[] = [
		...catalogue.map((row) => ({ source: "catalogue" as const, id: row.id, name: row.name })),
		...privateRows.map((row) => ({ source: "private" as const, id: row.id, name: row.name })),
	];
	hits.sort((a, b) => {
		const byRank = matchRank(a.name, query) - matchRank(b.name, query);
		if (byRank !== 0) return byRank;
		if (a.source !== b.source) return a.source === "catalogue" ? -1 : 1;
		const byName = a.name.localeCompare(b.name);
		if (byName !== 0) return byName;
		return a.id - b.id;
	});
	return hits.slice(0, limit);
}

type SearchDb = Pick<PrismaClient, "ingredient" | "userIngredient">;

export async function searchIngredientsForUser(
	db: SearchDb,
	userId: number,
	query: string,
	limit = INGREDIENT_SEARCH_LIMIT,
): Promise<IngredientSearchHit[]> {
	const [cataloguePrefix, privatePrefix] = await Promise.all([
		db.ingredient.findMany({
			where: { name: { startsWith: query } },
			select: { id: true, name: true },
			orderBy: [{ name: "asc" }, { id: "asc" }],
			take: limit,
		}),
		db.userIngredient.findMany({
			where: { ownerId: userId, name: { startsWith: query } },
			select: { id: true, name: true },
			orderBy: [{ name: "asc" }, { id: "asc" }],
			take: limit,
		}),
	]);

	const prefixHits = rankIngredientSearchHits(query, cataloguePrefix, privatePrefix, limit);
	if (prefixHits.length >= limit) return prefixHits;

	const catalogueIds = cataloguePrefix.map((row) => row.id);
	const privateIds = privatePrefix.map((row) => row.id);
	const remaining = limit - prefixHits.length;
	const [catalogueRest, privateRest] = await Promise.all([
		db.ingredient.findMany({
			where: {
				name: { contains: query },
				...(catalogueIds.length > 0 ? { id: { notIn: catalogueIds } } : {}),
			},
			select: { id: true, name: true },
			orderBy: [{ name: "asc" }, { id: "asc" }],
			take: remaining,
		}),
		db.userIngredient.findMany({
			where: {
				ownerId: userId,
				name: { contains: query },
				...(privateIds.length > 0 ? { id: { notIn: privateIds } } : {}),
			},
			select: { id: true, name: true },
			orderBy: [{ name: "asc" }, { id: "asc" }],
			take: remaining,
		}),
	]);

	return rankIngredientSearchHits(
		query,
		[...cataloguePrefix, ...catalogueRest],
		[...privatePrefix, ...privateRest],
		limit,
	);
}
