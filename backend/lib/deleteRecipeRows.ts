import { Prisma } from "../generated/prisma/client";
import { type UserPhotoFileRef } from "./deleteUserPhotos";

type RecipePhotoSource = {
	id: number;
	imageUrl: string | null;
	imageKey?: string | null;
	steps: ReadonlyArray<{ imageUrl: string | null }>;
};

/**
 * Photo URLs for recipes that are about to be removed. Callers pass the rows
 * loaded before those recipes are deleted, and invoke the file hook only after
 * the surrounding transaction commits.
 */
export function collectRecipePhotoFiles(
	userId: number,
	recipes: readonly RecipePhotoSource[],
): UserPhotoFileRef[] {
	const photoFiles: UserPhotoFileRef[] = [];
	for (const recipe of recipes) {
		if (recipe.imageUrl || recipe.imageKey) {
			photoFiles.push({
				userId,
				recipeId: recipe.id,
				imageUrl: recipe.imageUrl ?? "",
				source: "recipe",
				imageKey: recipe.imageKey ?? null,
			});
		}
		for (const step of recipe.steps) {
			if (step.imageUrl) {
				photoFiles.push({
					userId,
					recipeId: recipe.id,
					imageUrl: step.imageUrl,
					source: "step",
				});
			}
		}
	}
	return photoFiles;
}

/**
 * Deletes one or more recipes and the rows that point at them.
 *
 * PlanItem.recipe is ON DELETE RESTRICT, so plan items are removed first,
 * including items on other users' plans. Favourites, tag links, order history,
 * ingredient links, and steps are removed explicitly. Catalogue Ingredient and
 * Tag rows are left in place. Private ingredients that are still used by
 * another recipe are left in place; ones that this delete unlinks, and that
 * no remaining recipe references, are removed. Schema onDelete actions are
 * not changed and are not relied on.
 */
export async function deleteUnreferencedUserIngredients(
	tx: Prisma.TransactionClient,
	userIngredientIds: readonly number[],
): Promise<void> {
	const ids = [...new Set(userIngredientIds)];
	if (ids.length === 0) return;
	const stillUsed = await tx.recipeUserIngredient.findMany({
		where: { userIngredientId: { in: ids } },
		select: { userIngredientId: true },
	});
	const used = new Set(stillUsed.map((row) => row.userIngredientId));
	const orphans = ids.filter((id) => !used.has(id));
	if (orphans.length === 0) return;
	await tx.userIngredient.deleteMany({ where: { id: { in: orphans } } });
}

export async function deleteRecipeRows(
	tx: Prisma.TransactionClient,
	recipeIds: readonly number[],
): Promise<void> {
	if (recipeIds.length === 0) return;
	const ids = [...recipeIds];

	await tx.planItem.deleteMany({ where: { recipeId: { in: ids } } });
	await tx.favourite.deleteMany({ where: { recipeId: { in: ids } } });
	await tx.recipeTag.deleteMany({ where: { recipeId: { in: ids } } });
	await tx.orderHistory.deleteMany({ where: { recipeId: { in: ids } } });
	await tx.recipeIngredient.deleteMany({ where: { recipeId: { in: ids } } });
	const privateLinks = await tx.recipeUserIngredient.findMany({
		where: { recipeId: { in: ids } },
		select: { userIngredientId: true },
	});
	await tx.recipeUserIngredient.deleteMany({ where: { recipeId: { in: ids } } });
	await deleteUnreferencedUserIngredients(
		tx,
		privateLinks.map((link) => link.userIngredientId),
	);
	await tx.step.deleteMany({ where: { recipeId: { in: ids } } });
	await tx.recipe.deleteMany({ where: { id: { in: ids } } });
}
