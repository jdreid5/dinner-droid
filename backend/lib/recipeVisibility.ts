import type { PrismaClient } from "../generated/prisma/client";

export const BUILTIN_RECIPE_ALLOWLIST_WARNING =
	"BUILTIN_RECIPE_ALLOWLIST is missing or empty; built-in recipes are hidden from every account.";

export type RecipeViewer = {
	id: number;
	email: string;
};

export type RecipeVisibilityWhere =
	| { AND: [{ ownerId: null }, { NOT: { ownerId: null } }] }
	| { ownerId: number }
	| { OR: [{ ownerId: null }, { ownerId: number }] };

export function parseBuiltinRecipeAllowlist(raw: string | undefined): Set<string> {
	if (typeof raw !== "string") return new Set();
	const emails = raw
		.split(",")
		.map((part) => part.trim().toLowerCase())
		.filter((part) => part.length > 0);
	return new Set(emails);
}

export function readBuiltinRecipeAllowlist(env: NodeJS.ProcessEnv): Set<string> {
	return parseBuiltinRecipeAllowlist(env.BUILTIN_RECIPE_ALLOWLIST);
}

export function warnIfBuiltinRecipeAllowlistClosed(allowlist: ReadonlySet<string>): void {
	if (allowlist.size === 0) {
		console.warn(BUILTIN_RECIPE_ALLOWLIST_WARNING);
	}
}

function normalizeEmail(email: string): string {
	return email.trim().toLowerCase();
}

export function canViewBuiltinRecipes(
	viewer: RecipeViewer | null,
	allowlist: ReadonlySet<string>,
): boolean {
	if (!viewer || allowlist.size === 0) return false;
	return allowlist.has(normalizeEmail(viewer.email));
}

export function isRecipeOwner(
	viewer: RecipeViewer | null,
	recipe: { ownerId: number | null },
): boolean {
	return viewer !== null && recipe.ownerId !== null && viewer.id === recipe.ownerId;
}

/**
 * Built-in recipes (ownerId null) are visible only to an allowlisted signed-in
 * account. A recipe with an owner is visible only to that owner.
 * Signed-out callers see neither. An empty allowlist fails closed.
 */
export function canViewRecipe(
	viewer: RecipeViewer | null,
	recipe: { ownerId: number | null },
	allowlist: ReadonlySet<string>,
): boolean {
	if (recipe.ownerId !== null) {
		return isRecipeOwner(viewer, recipe);
	}
	return canViewBuiltinRecipes(viewer, allowlist);
}

export function visibleRecipeWhere(
	viewer: RecipeViewer | null,
	allowlist: ReadonlySet<string>,
): RecipeVisibilityWhere {
	// Signed-out callers match nothing. Avoid `IN ()`, which SQLite rejects.
	if (!viewer) {
		return { AND: [{ ownerId: null }, { NOT: { ownerId: null } }] };
	}
	if (canViewBuiltinRecipes(viewer, allowlist)) {
		return { OR: [{ ownerId: null }, { ownerId: viewer.id }] };
	}
	return { ownerId: viewer.id };
}

type RandomRecipeRow = {
	id: number;
	title: string;
	imageUrl: string | null;
	cookMinutes: number | null;
};

/**
 * Raw-SQL equivalent of visibleRecipeWhere for the random recipe list.
 * Signed-out queries still apply LIMIT so callers can clamp it, and match no rows.
 */
export async function findRandomVisibleRecipes(
	prisma: PrismaClient,
	limit: number,
	viewer: RecipeViewer | null,
	allowlist: ReadonlySet<string>,
): Promise<RandomRecipeRow[]> {
	if (!viewer) {
		return prisma.$queryRaw<RandomRecipeRow[]>`
			SELECT id, title, imageUrl, cookMinutes
			FROM Recipe
			WHERE 0
			ORDER BY RANDOM()
			LIMIT ${limit}`;
	}

	if (canViewBuiltinRecipes(viewer, allowlist)) {
		return prisma.$queryRaw<RandomRecipeRow[]>`
			SELECT id, title, imageUrl, cookMinutes
			FROM Recipe
			WHERE ownerId IS NULL OR ownerId = ${viewer.id}
			ORDER BY RANDOM()
			LIMIT ${limit}`;
	}

	return prisma.$queryRaw<RandomRecipeRow[]>`
		SELECT id, title, imageUrl, cookMinutes
		FROM Recipe
		WHERE ownerId = ${viewer.id}
		ORDER BY RANDOM()
		LIMIT ${limit}`;
}
