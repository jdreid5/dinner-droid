import { randomUUID } from "crypto";

export const RECIPE_PHOTO_PATH_PREFIX = "/api/recipe-photos/";
export const RECIPE_PHOTO_CONTENT_TYPE = "image/webp";
export const RECIPE_PHOTO_MAX_EDGE_PX = 1600;
export const RECIPE_PHOTO_MAX_BYTES = 10 * 1024 * 1024;

const PHOTO_KEY_REGEX =
	/^users\/([1-9]\d*)\/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.webp$/;

export function createRecipePhotoKey(userId: number): string {
	return `users/${userId}/${randomUUID()}.webp`;
}

export function parseRecipePhotoKey(raw: unknown): string | null {
	if (typeof raw !== "string") return null;
	const key = raw.trim();
	return PHOTO_KEY_REGEX.test(key) ? key : null;
}

export function recipePhotoOwnerId(imageKey: string): number | null {
	const match = PHOTO_KEY_REGEX.exec(imageKey);
	if (!match?.[1]) return null;
	const ownerId = Number(match[1]);
	return Number.isSafeInteger(ownerId) && ownerId > 0 ? ownerId : null;
}

export function recipePhotoOwnedBy(imageKey: string, userId: number): boolean {
	return recipePhotoOwnerId(imageKey) === userId;
}

export function recipePhotoUrl(imageKey: string): string {
	return `${RECIPE_PHOTO_PATH_PREFIX}${imageKey}`;
}

export function recipePhotoKeyFromUrl(raw: string | null | undefined): string | null {
	if (!raw) return null;
	const trimmed = raw.trim();
	if (!trimmed.startsWith(RECIPE_PHOTO_PATH_PREFIX)) return null;
	return parseRecipePhotoKey(trimmed.slice(RECIPE_PHOTO_PATH_PREFIX.length));
}

export function isRecipePhotoPath(raw: string): boolean {
	return recipePhotoKeyFromUrl(raw) !== null;
}
