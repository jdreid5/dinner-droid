import { afterEach, describe, expect, it, vi } from "vitest";
import { deleteOwnedPhotoPrefix, deleteUserPhotoFiles } from "./deleteUserPhotos";
import { createRecipePhotoKey, recipePhotoUrl } from "./recipePhotoKeys";
import {
	createMemoryPhotoStorage,
	createUnconfiguredPhotoStorage,
	type PhotoStorage,
} from "./recipePhotoStorage";

describe("deleteUserPhotoFiles", () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	it("skips when storage is unconfigured or the file list is empty", async () => {
		const unconfigured = createUnconfiguredPhotoStorage();
		const unconfiguredDelete = vi.spyOn(unconfigured, "delete");
		await deleteUserPhotoFiles(
			[{ userId: 1, recipeId: 10, imageUrl: recipePhotoUrl(createRecipePhotoKey(1)), source: "recipe" }],
			unconfigured,
		);
		expect(unconfiguredDelete).not.toHaveBeenCalled();

		const memory = createMemoryPhotoStorage();
		const memoryDelete = vi.spyOn(memory, "delete");
		await deleteUserPhotoFiles([], memory);
		expect(memoryDelete).not.toHaveBeenCalled();
	});

	it("deletes unique keys owned by the user and ignores external or foreign photos", async () => {
		const keyFromColumn = createRecipePhotoKey(1);
		const keyFromUrl = createRecipePhotoKey(1);
		const foreignKey = createRecipePhotoKey(2);

		const storage = createMemoryPhotoStorage([
			[keyFromColumn, Buffer.from("a")],
			[keyFromUrl, Buffer.from("b")],
			[foreignKey, Buffer.from("c")],
		]);
		const deleteSpy = vi.spyOn(storage, "delete");

		await deleteUserPhotoFiles(
			[
				{ userId: 1, recipeId: 10, imageUrl: "", imageKey: ` ${keyFromColumn} `, source: "recipe" },
				{ userId: 1, recipeId: 11, imageUrl: recipePhotoUrl(keyFromColumn), source: "step" },
				{ userId: 1, recipeId: 12, imageUrl: recipePhotoUrl(keyFromUrl), source: "recipe" },
				{ userId: 1, recipeId: 13, imageUrl: recipePhotoUrl(foreignKey), imageKey: foreignKey, source: "recipe" },
				{ userId: 1, recipeId: 14, imageUrl: "https://example.com/photo.jpg", source: "recipe" },
			],
			storage,
		);

		expect(deleteSpy).toHaveBeenCalledTimes(2);
		await expect(storage.exists(keyFromColumn)).resolves.toBe(false);
		await expect(storage.exists(keyFromUrl)).resolves.toBe(false);
		await expect(storage.exists(foreignKey)).resolves.toBe(true);
	});

	it("logs storage delete failures and continues deleting remaining files", async () => {
		const failingKey = createRecipePhotoKey(1);
		const succeedingKey = createRecipePhotoKey(1);
		const storage = createMemoryPhotoStorage([
			[failingKey, Buffer.from("a")],
			[succeedingKey, Buffer.from("b")],
		]);
		const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
		const originalDelete = storage.delete.bind(storage);
		vi.spyOn(storage, "delete").mockImplementation(async (key) => {
			if (key === failingKey) throw new Error("network timeout");
			return originalDelete(key);
		});

		await expect(
			deleteUserPhotoFiles(
				[
					{ userId: 1, recipeId: 10, imageUrl: recipePhotoUrl(failingKey), source: "recipe" },
					{ userId: 1, recipeId: 11, imageUrl: recipePhotoUrl(succeedingKey), source: "step" },
				],
				storage,
			),
		).resolves.toBeUndefined();

		expect(errorSpy).toHaveBeenCalledWith(`[photo storage delete ${failingKey}]`, expect.any(Error));
		await expect(storage.exists(succeedingKey)).resolves.toBe(false);
	});
});

describe("deleteOwnedPhotoPrefix", () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	it("skips when storage is unconfigured or userId is invalid", async () => {
		const unconfigured = createUnconfiguredPhotoStorage();
		const unconfiguredList = vi.spyOn(unconfigured, "list");
		await deleteOwnedPhotoPrefix(1, unconfigured);
		expect(unconfiguredList).not.toHaveBeenCalled();

		const memory = createMemoryPhotoStorage();
		const memoryList = vi.spyOn(memory, "list");
		await deleteOwnedPhotoPrefix(0, memory);
		await deleteOwnedPhotoPrefix(-3, memory);
		await deleteOwnedPhotoPrefix(1.5, memory);
		expect(memoryList).not.toHaveBeenCalled();
	});

	it("deletes only valid keys owned by the user under their prefix", async () => {
		const ownedKey = createRecipePhotoKey(5);
		const foreignKey = createRecipePhotoKey(6);
		const deleted: string[] = [];
		const storage: PhotoStorage = {
			isConfigured: () => true,
			put: async () => undefined,
			get: async () => null,
			exists: async () => false,
			list: async () => [ownedKey, foreignKey, "users/5/not-a-uuid.webp"],
			delete: async (key) => {
				deleted.push(key);
			},
		};

		await deleteOwnedPhotoPrefix(5, storage);
		expect(deleted).toEqual([ownedKey]);
	});

	it("logs and returns safely when list fails", async () => {
		const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
		const deleteSpy = vi.fn();
		const storage: PhotoStorage = {
			isConfigured: () => true,
			put: async () => undefined,
			get: async () => null,
			exists: async () => false,
			list: async () => {
				throw new Error("list failed");
			},
			delete: deleteSpy,
		};

		await expect(deleteOwnedPhotoPrefix(5, storage)).resolves.toBeUndefined();
		expect(errorSpy).toHaveBeenCalledWith("[photo storage list users/5/]", expect.any(Error));
		expect(deleteSpy).not.toHaveBeenCalled();
	});

	it("logs delete failures and continues removing remaining keys under the prefix", async () => {
		const failingKey = createRecipePhotoKey(5);
		const succeedingKey = createRecipePhotoKey(5);
		const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
		const deleted: string[] = [];
		const storage: PhotoStorage = {
			isConfigured: () => true,
			put: async () => undefined,
			get: async () => null,
			exists: async () => false,
			list: async () => [failingKey, succeedingKey],
			delete: async (key) => {
				if (key === failingKey) throw new Error("delete failed");
				deleted.push(key);
			},
		};

		await expect(deleteOwnedPhotoPrefix(5, storage)).resolves.toBeUndefined();
		expect(errorSpy).toHaveBeenCalledWith(`[photo storage delete ${failingKey}]`, expect.any(Error));
		expect(deleted).toEqual([succeedingKey]);
	});
});
