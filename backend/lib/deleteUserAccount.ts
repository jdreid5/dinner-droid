import { Prisma, type PrismaClient } from "../generated/prisma/client";
import { collectRecipePhotoFiles, deleteRecipeRows } from "./deleteRecipeRows";
import { type UserPhotoFileRef } from "./deleteUserPhotos";

export const ACCOUNT_DELETION_CONFIRMATION = "DELETE";
export const ACCOUNT_DELETION_CONFIRMATION_ERROR =
	"Account deletion requires confirm set to DELETE";

export type AccountDeletionHooks = {
	/** Runs inside the deletion transaction, after owned rows are removed and before commit. */
	beforeCommit?: () => Promise<void> | void;
};

export type AccountDeletionResult = {
	userId: number;
	recipeIds: number[];
	photoFiles: UserPhotoFileRef[];
};

export function parseAccountDeletionConfirmation(
	body: unknown,
): { ok: true } | { ok: false; error: string } {
	if (!body || typeof body !== "object" || Array.isArray(body)) {
		return { ok: false, error: ACCOUNT_DELETION_CONFIRMATION_ERROR };
	}
	if ((body as Record<string, unknown>).confirm !== ACCOUNT_DELETION_CONFIRMATION) {
		return { ok: false, error: ACCOUNT_DELETION_CONFIRMATION_ERROR };
	}
	return { ok: true };
}

/**
 * Deletes everything the user owns, in one transaction.
 *
 * Recipe.owner and Plan.owner are ON DELETE SET NULL. The user row is therefore
 * removed only after that user's recipes and plans are gone. Deleting the user
 * first would turn their recipes into built-in recipes (ownerId null).
 *
 * Child rows are deleted explicitly. Owned recipes go through `deleteRecipeRows`,
 * which also removes other users' plan items and favourites pointing at them.
 * Schema onDelete actions are left unchanged and are not relied on. Built-in
 * recipes (ownerId null), shared catalogue rows (Ingredient, Tag, Retailer,
 * RetailerProduct), and other users' accounts, plans, recipes, and private
 * ingredients are not deleted. The caller's UserIngredient rows are deleted
 * in this transaction, including any that no recipe still references.
 *
 * PlanItem.recipe is ON DELETE RESTRICT, so those links have to go before the
 * recipe does. The other user's plan record stays.
 *
 * Shopping lists are computed from plan items and are not stored as their own
 * table. Removing the user's plans and plan items removes that server-side
 * data. Plan extras are stored rows and are deleted with the user's plans.
 * UserProductChoice rows are the saved supermarket selections.
 */
export async function deleteUserAccount(
	prisma: PrismaClient,
	userId: number,
	hooks: AccountDeletionHooks = {},
): Promise<AccountDeletionResult> {
	return prisma.$transaction(async (tx) => {
		const result = await deleteOwnedAccountRows(tx, userId);
		if (hooks.beforeCommit) {
			await hooks.beforeCommit();
		}
		return result;
	});
}

async function deleteOwnedAccountRows(
	tx: Prisma.TransactionClient,
	userId: number,
): Promise<AccountDeletionResult> {
	const ownedRecipes = await tx.recipe.findMany({
		where: { ownerId: userId },
		orderBy: { id: "asc" },
		select: {
			id: true,
			imageUrl: true,
			imageKey: true,
			steps: {
				orderBy: { n: "asc" },
				select: { imageUrl: true },
			},
		},
	});

	const photoFiles = collectRecipePhotoFiles(userId, ownedRecipes);
	const recipeIds = ownedRecipes.map((recipe) => recipe.id);

	// The user's own plan items and favourites may point at recipes they do not
	// own. Remove those before the owned-recipe graph, which covers every
	// remaining link to the recipes being deleted.
	await tx.planItem.deleteMany({ where: { plan: { ownerId: userId } } });
	await tx.planExtraItem.deleteMany({ where: { plan: { ownerId: userId } } });
	await tx.favourite.deleteMany({ where: { userId } });
	await deleteRecipeRows(tx, recipeIds);
	await tx.userIngredient.deleteMany({ where: { ownerId: userId } });
	await tx.plan.deleteMany({ where: { ownerId: userId } });
	await tx.userProductChoice.deleteMany({ where: { userId } });
	await tx.session.deleteMany({ where: { userId } });
	await tx.passwordResetToken.deleteMany({ where: { userId } });
	await tx.emailVerificationToken.deleteMany({ where: { userId } });
	await tx.user.delete({ where: { id: userId } });

	return { userId, recipeIds, photoFiles };
}
