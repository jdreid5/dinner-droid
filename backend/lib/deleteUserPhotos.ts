/**
 * A photo file that belonged to a recipe or step owned by a deleted user.
 * Collected before the account-deletion transaction commits so the URLs are
 * still available, then passed here only after that transaction commits.
 */
export type UserPhotoFileRef = {
	userId: number;
	recipeId: number;
	imageUrl: string;
	source: "recipe" | "step";
};

/**
 * Deletes stored photo files for a user after their account-deletion
 * transaction has committed.
 *
 * Dinner Droid does not store uploaded photo files. Recipe and step images
 * are external URLs only, so this hook is intentionally a no-op until object
 * storage exists. Callers must invoke it only after the database transaction
 * commits, and must not use a failure here to restore the deleted account.
 */
export async function deleteUserPhotoFiles(_files: UserPhotoFileRef[]): Promise<void> {
	return;
}
