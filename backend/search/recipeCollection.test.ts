import { beforeEach, describe, expect, it, vi } from "vitest";
import {
	ensureRecipeCollection,
	RECIPE_COLLECTION,
	recipesCollectionSchema,
} from "./recipeCollection";
import { getTypesenseAdminClient } from "./typesenseClient";

vi.mock("./typesenseClient", () => ({
	getTypesenseAdminClient: vi.fn(),
}));

function installAdminClient(retrieve: ReturnType<typeof vi.fn>, create: ReturnType<typeof vi.fn>) {
	const collections = vi.fn((name?: string) => {
		if (name === undefined) return { create };
		return { retrieve };
	});
	vi.mocked(getTypesenseAdminClient).mockReturnValue({
		collections,
	} as unknown as ReturnType<typeof getTypesenseAdminClient>);
	return { collections };
}

describe("ensureRecipeCollection", () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	it("leaves an existing collection in place", async () => {
		const retrieve = vi.fn().mockResolvedValue({ name: RECIPE_COLLECTION });
		const create = vi.fn();
		const { collections } = installAdminClient(retrieve, create);

		await ensureRecipeCollection();

		expect(collections).toHaveBeenCalledTimes(1);
		expect(collections).toHaveBeenCalledWith(RECIPE_COLLECTION);
		expect(retrieve).toHaveBeenCalledOnce();
		expect(create).not.toHaveBeenCalled();
	});

	it("creates the recipe collection when Typesense returns 404", async () => {
		const retrieve = vi.fn().mockRejectedValue({ httpStatus: 404 });
		const create = vi.fn().mockResolvedValue({ name: RECIPE_COLLECTION });
		const { collections } = installAdminClient(retrieve, create);

		await ensureRecipeCollection();

		expect(collections).toHaveBeenNthCalledWith(1, RECIPE_COLLECTION);
		expect(collections).toHaveBeenNthCalledWith(2);
		expect(create).toHaveBeenCalledWith(recipesCollectionSchema);
	});

	it("rethrows errors other than a missing collection", async () => {
		const err = { httpStatus: 500, message: "unavailable" };
		const retrieve = vi.fn().mockRejectedValue(err);
		const create = vi.fn();
		installAdminClient(retrieve, create);

		await expect(ensureRecipeCollection()).rejects.toBe(err);
		expect(create).not.toHaveBeenCalled();
	});

	it("rethrows errors that do not include an HTTP status", async () => {
		const err = new Error("network");
		const retrieve = vi.fn().mockRejectedValue(err);
		const create = vi.fn();
		installAdminClient(retrieve, create);

		await expect(ensureRecipeCollection()).rejects.toBe(err);
		expect(create).not.toHaveBeenCalled();
	});

	it("propagates a failure to create the missing collection", async () => {
		const retrieve = vi.fn().mockRejectedValue({ httpStatus: 404 });
		const create = vi.fn().mockRejectedValue(new Error("create failed"));
		installAdminClient(retrieve, create);

		await expect(ensureRecipeCollection()).rejects.toThrow("create failed");
	});
});
