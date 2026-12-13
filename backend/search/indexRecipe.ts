import type { PrismaClient } from "../generated/prisma/client";
import { ensureRecipeCollection, RECIPE_COLLECTION } from "./recipeCollection";
import { toRecipeDocument } from "./recipeDocument";
import { getTypesenseAdminClient } from "./typesenseClient";

export async function indexRecipe(prisma: PrismaClient, recipeId: number): Promise<void> {
	const recipe = await prisma.recipe.findUnique({
		where: { id: recipeId },
		include: {
			items: { include: { ingredient: true } },
			userItems: { include: { userIngredient: true } },
		},
	});

	if (!recipe) return;

	await ensureRecipeCollection();

	const client = getTypesenseAdminClient();
	await client
		.collections(RECIPE_COLLECTION)
		.documents()
		.upsert(toRecipeDocument(recipe));
}

export async function indexRecipeSafe(
	prisma: PrismaClient,
	recipeId: number,
): Promise<void> {
	try {
		await indexRecipe(prisma, recipeId);
	} catch (err) {
		console.error(`Failed to index recipe ${recipeId} in Typesense:`, err);
	}
}

/** Removes recipe documents after the owning account has been deleted. A missing document is ignored. */
export async function removeRecipesFromSearchIndex(recipeIds: number[]): Promise<void> {
	if (recipeIds.length === 0) return;

	const client = getTypesenseAdminClient();
	await Promise.all(
		recipeIds.map(async (recipeId) => {
			try {
				await client.collections(RECIPE_COLLECTION).documents(String(recipeId)).delete();
			} catch (err: unknown) {
				const httpStatus =
					typeof err === "object" && err !== null && "httpStatus" in err
						? (err as { httpStatus?: unknown }).httpStatus
						: undefined;
				if (httpStatus === 404) return;
				throw err;
			}
		}),
	);
}
