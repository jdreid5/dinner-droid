import {
	parseRecipePhotoKey,
	recipePhotoKeyFromUrl,
	recipePhotoOwnedBy,
} from "./recipePhotoKeys";
import { getPhotoStorage, type PhotoStorage } from "./recipePhotoStorage";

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
	imageKey?: string | null;
};

function ownedObjectKey(file: UserPhotoFileRef): string | null {
	const fromColumn = file.imageKey?.trim() || null;
	const fromUrl = recipePhotoKeyFromUrl(file.imageUrl);
	const key = fromColumn || fromUrl;
	if (!key) return null;
	return recipePhotoOwnedBy(key, file.userId) ? key : null;
}

/**
 * Deletes stored Tigris objects for a user after the surrounding database
 * transaction has committed. External linked URLs are ignored. Missing
 * objects and storage errors are logged and never thrown to the caller.
 */
export async function deleteUserPhotoFiles(
	files: UserPhotoFileRef[],
	storage: PhotoStorage = getPhotoStorage(),
): Promise<void> {
	if (!storage.isConfigured() || files.length === 0) return;

	const keys = new Set<string>();
	for (const file of files) {
		const key = ownedObjectKey(file);
		if (key) keys.add(key);
	}

	for (const key of keys) {
		try {
			await storage.delete(key);
		} catch (err: unknown) {
			console.error(`[photo storage delete ${key}]`, err);
		}
	}
}

/**
 * Removes leftover uploads under this user's object prefix, including photos
 * that were uploaded but never attached to a saved recipe.
 */
export async function deleteOwnedPhotoPrefix(
	userId: number,
	storage: PhotoStorage = getPhotoStorage(),
): Promise<void> {
	if (!storage.isConfigured() || !Number.isSafeInteger(userId) || userId <= 0) return;

	let keys: string[] = [];
	try {
		keys = await storage.list(`users/${userId}/`);
	} catch (err: unknown) {
		console.error(`[photo storage list users/${userId}/]`, err);
		return;
	}

	for (const rawKey of keys) {
		const key = parseRecipePhotoKey(rawKey);
		if (!key || !recipePhotoOwnedBy(key, userId)) continue;
		try {
			await storage.delete(key);
		} catch (err: unknown) {
			console.error(`[photo storage delete ${key}]`, err);
		}
	}
}
