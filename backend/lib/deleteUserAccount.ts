import { Prisma, type PrismaClient } from "../generated/prisma/client";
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
 * Child rows are deleted explicitly. Schema onDelete actions are left unchanged
 * and are not relied on. Built-in recipes (ownerId null), shared catalogue rows
 * (Ingredient, Tag, Retailer, RetailerProduct), and other users' accounts,
 * plans, and recipes are not deleted.
 *
 * Favourite and plan-item rows that point at a recipe owned by this user are
 * removed, including rows whose user or plan belongs to someone else. Those
 * recipes cannot remain: PlanItem.recipe is ON DELETE RESTRICT, so the link
 * has to go before the recipe does. The other user's plan record stays.
 *
 * Shopping lists are computed from plan items and are not stored as their own
 * table. Removing the user's plans and plan items removes that server-side
 * data. UserProductChoice rows are the saved supermarket selections.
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
			steps: {
				orderBy: { n: "asc" },
				select: { imageUrl: true },
			},
		},
	});

	const photoFiles: UserPhotoFileRef[] = [];
	for (const recipe of ownedRecipes) {
		if (recipe.imageUrl) {
			photoFiles.push({
				userId,
				recipeId: recipe.id,
				imageUrl: recipe.imageUrl,
				source: "recipe",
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

	const recipeIds = ownedRecipes.map((recipe) => recipe.id);

	await tx.planItem.deleteMany({
		where: {
			OR: [{ plan: { ownerId: userId } }, { recipe: { ownerId: userId } }],
		},
	});
	await tx.favourite.deleteMany({
		where: {
			OR: [{ userId }, { recipe: { ownerId: userId } }],
		},
	});
	await tx.recipeTag.deleteMany({ where: { recipe: { ownerId: userId } } });
	await tx.orderHistory.deleteMany({ where: { recipe: { ownerId: userId } } });
	await tx.recipeIngredient.deleteMany({ where: { recipe: { ownerId: userId } } });
	await tx.step.deleteMany({ where: { recipe: { ownerId: userId } } });
	await tx.recipe.deleteMany({ where: { ownerId: userId } });
	await tx.plan.deleteMany({ where: { ownerId: userId } });
	await tx.userProductChoice.deleteMany({ where: { userId } });
	await tx.session.deleteMany({ where: { userId } });
	await tx.passwordResetToken.deleteMany({ where: { userId } });
	await tx.emailVerificationToken.deleteMany({ where: { userId } });
	await tx.user.delete({ where: { id: userId } });

	return { userId, recipeIds, photoFiles };
}
