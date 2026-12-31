import { describe, expect, it } from "vitest";
import {
	createRecipePhotoKey,
	isRecipePhotoPath,
	parseRecipePhotoKey,
	RECIPE_PHOTO_PATH_PREFIX,
	recipePhotoKeyFromUrl,
	recipePhotoOwnedBy,
	recipePhotoOwnerId,
	recipePhotoUrl,
} from "./recipePhotoKeys";

const VALID_UUID = "550e8400-e29b-41d4-a716-446655440000";
const VALID_KEY = `users/42/${VALID_UUID}.webp`;

describe("recipePhotoKeys", () => {
	it("creates valid keys owned by the given user", () => {
		const key = createRecipePhotoKey(7);
		expect(parseRecipePhotoKey(key)).toBe(key);
		expect(recipePhotoOwnerId(key)).toBe(7);
		expect(recipePhotoOwnedBy(key, 7)).toBe(true);
		expect(recipePhotoOwnedBy(key, 8)).toBe(false);
	});

	it("parses and trims valid keys and rejects invalid ones", () => {
		expect(parseRecipePhotoKey(VALID_KEY)).toBe(VALID_KEY);
		expect(parseRecipePhotoKey(`  ${VALID_KEY}  `)).toBe(VALID_KEY);

		expect(parseRecipePhotoKey(null)).toBeNull();
		expect(parseRecipePhotoKey(undefined)).toBeNull();
		expect(parseRecipePhotoKey(123)).toBeNull();
		expect(parseRecipePhotoKey("")).toBeNull();
		expect(parseRecipePhotoKey(`users/0/${VALID_UUID}.webp`)).toBeNull();
		expect(parseRecipePhotoKey(`users/01/${VALID_UUID}.webp`)).toBeNull();
		expect(parseRecipePhotoKey(`users/-1/${VALID_UUID}.webp`)).toBeNull();
		expect(parseRecipePhotoKey(`users/42/${VALID_UUID}.jpg`)).toBeNull();
		expect(parseRecipePhotoKey(`users/42/${VALID_UUID.toUpperCase()}.webp`)).toBeNull();
		expect(parseRecipePhotoKey(`users/42/../42/${VALID_UUID}.webp`)).toBeNull();
		expect(parseRecipePhotoKey("users/42/not-a-uuid.webp")).toBeNull();
	});

	it("returns null ownerId for invalid keys or unsafe integer user IDs", () => {
		expect(recipePhotoOwnerId(VALID_KEY)).toBe(42);
		expect(recipePhotoOwnerId("users/42/not-a-uuid.webp")).toBeNull();
		expect(recipePhotoOwnerId(`users/9007199254740993/${VALID_UUID}.webp`)).toBeNull();
		expect(recipePhotoOwnedBy("invalid", 42)).toBe(false);
	});

	it("builds and parses internal photo URLs", () => {
		const url = recipePhotoUrl(VALID_KEY);
		expect(url).toBe(`${RECIPE_PHOTO_PATH_PREFIX}${VALID_KEY}`);
		expect(recipePhotoKeyFromUrl(url)).toBe(VALID_KEY);
		expect(recipePhotoKeyFromUrl(`  ${url}  `)).toBe(VALID_KEY);
		expect(isRecipePhotoPath(url)).toBe(true);

		expect(recipePhotoKeyFromUrl(null)).toBeNull();
		expect(recipePhotoKeyFromUrl(undefined)).toBeNull();
		expect(recipePhotoKeyFromUrl("")).toBeNull();
		expect(recipePhotoKeyFromUrl("https://example.com/photo.webp")).toBeNull();
		expect(recipePhotoKeyFromUrl(`${RECIPE_PHOTO_PATH_PREFIX}users/42/bad.webp`)).toBeNull();
		expect(isRecipePhotoPath("https://example.com/photo.webp")).toBe(false);
		expect(isRecipePhotoPath(`${RECIPE_PHOTO_PATH_PREFIX}../escape.webp`)).toBe(false);
	});
});
