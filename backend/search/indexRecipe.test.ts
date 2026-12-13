import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "../generated/prisma/client";
import { indexRecipe, indexRecipeSafe, removeRecipesFromSearchIndex } from "./indexRecipe";
import { ensureRecipeCollection, RECIPE_COLLECTION } from "./recipeCollection";
import { getTypesenseAdminClient } from "./typesenseClient";

vi.mock("./typesenseClient", () => ({
	getTypesenseAdminClient: vi.fn(),
}));

vi.mock("./recipeCollection", async () => {
	const actual = await vi.importActual<typeof import("./recipeCollection")>("./recipeCollection");
	return {
		...actual,
		ensureRecipeCollection: vi.fn().mockResolvedValue(undefined),
	};
});

const storedRecipe = {
	id: 4,
	title: "Shakshuka",
	items: [{ ingredient: { name: "eggs" } }, { ingredient: { name: "tomatoes" } }],
};

function installAdminClient(upsert: ReturnType<typeof vi.fn>) {
	const documents = vi.fn().mockReturnValue({ upsert });
	const collections = vi.fn().mockReturnValue({ documents });
	vi.mocked(getTypesenseAdminClient).mockReturnValue({
		collections,
	} as unknown as ReturnType<typeof getTypesenseAdminClient>);
	return { collections, upsert };
}

function createPrisma(recipe: unknown) {
	const findUnique = vi.fn().mockResolvedValue(recipe);
	const prisma = { recipe: { findUnique } } as unknown as PrismaClient;
	return { prisma, findUnique };
}

describe("indexRecipe", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.mocked(ensureRecipeCollection).mockResolvedValue(undefined);
	});

	afterEach(() => {
		vi.restoreAllMocks();
	});

	it("does nothing when the recipe is missing", async () => {
		const { prisma, findUnique } = createPrisma(null);
		const upsert = vi.fn();
		installAdminClient(upsert);

		await indexRecipe(prisma, 4);

		expect(findUnique).toHaveBeenCalledWith({
			where: { id: 4 },
			include: {
				items: { include: { ingredient: true } },
				userItems: { include: { userIngredient: true } },
			},
		});
		expect(ensureRecipeCollection).not.toHaveBeenCalled();
		expect(getTypesenseAdminClient).not.toHaveBeenCalled();
		expect(upsert).not.toHaveBeenCalled();
	});

	it("indexes a user-owned recipe with the same document shape as a built-in recipe", async () => {
		const { prisma } = createPrisma({ ...storedRecipe, ownerId: 9 });
		const upsert = vi.fn().mockResolvedValue({});
		installAdminClient(upsert);

		await indexRecipe(prisma, 4);

		expect(upsert).toHaveBeenCalledWith({
			id: "4",
			title: "Shakshuka",
			ingredients: ["eggs", "tomatoes"],
		});
	});

	it("upserts the search document after ensuring the collection", async () => {
		const { prisma } = createPrisma(storedRecipe);
		const upsert = vi.fn().mockResolvedValue({});
		const { collections } = installAdminClient(upsert);

		await indexRecipe(prisma, 4);

		expect(ensureRecipeCollection).toHaveBeenCalledOnce();
		expect(collections).toHaveBeenCalledWith(RECIPE_COLLECTION);
		expect(upsert).toHaveBeenCalledWith({
			id: "4",
			title: "Shakshuka",
			ingredients: ["eggs", "tomatoes"],
		});
	});

	it("propagates indexing failures", async () => {
		const { prisma } = createPrisma(storedRecipe);
		const upsert = vi.fn().mockRejectedValue(new Error("typesense down"));
		installAdminClient(upsert);

		await expect(indexRecipe(prisma, 4)).rejects.toThrow("typesense down");
	});
});

describe("indexRecipeSafe", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.mocked(ensureRecipeCollection).mockResolvedValue(undefined);
	});

	afterEach(() => {
		vi.restoreAllMocks();
	});

	it("logs and swallows indexing failures", async () => {
		const error = new Error("typesense down");
		const { prisma } = createPrisma(storedRecipe);
		const upsert = vi.fn().mockRejectedValue(error);
		installAdminClient(upsert);
		const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

		await expect(indexRecipeSafe(prisma, 4)).resolves.toBeUndefined();

		expect(errorSpy).toHaveBeenCalledWith("Failed to index recipe 4 in Typesense:", error);
	});

	it("does not log when indexing succeeds", async () => {
		const { prisma } = createPrisma(storedRecipe);
		const upsert = vi.fn().mockResolvedValue({});
		installAdminClient(upsert);
		const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

		await expect(indexRecipeSafe(prisma, 4)).resolves.toBeUndefined();

		expect(upsert).toHaveBeenCalledOnce();
		expect(errorSpy).not.toHaveBeenCalled();
	});
});

describe("removeRecipesFromSearchIndex", () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	afterEach(() => {
		vi.restoreAllMocks();
	});

	function installDeleteClient(del: ReturnType<typeof vi.fn>) {
		const documents = vi.fn().mockReturnValue({ delete: del });
		const collections = vi.fn().mockReturnValue({ documents });
		vi.mocked(getTypesenseAdminClient).mockReturnValue({
			collections,
		} as unknown as ReturnType<typeof getTypesenseAdminClient>);
		return { collections, documents };
	}

	it("does nothing when there are no recipe ids", async () => {
		const del = vi.fn();
		installDeleteClient(del);

		await removeRecipesFromSearchIndex([]);

		expect(getTypesenseAdminClient).not.toHaveBeenCalled();
		expect(del).not.toHaveBeenCalled();
	});

	it("deletes each recipe document by id", async () => {
		const del = vi.fn().mockResolvedValue({ id: "1" });
		const { collections, documents } = installDeleteClient(del);

		await removeRecipesFromSearchIndex([8, 3]);

		expect(collections).toHaveBeenCalledWith(RECIPE_COLLECTION);
		expect(documents).toHaveBeenCalledWith("8");
		expect(documents).toHaveBeenCalledWith("3");
		expect(del).toHaveBeenCalledTimes(2);
	});

	it("ignores a missing document and still rejects other failures", async () => {
		const del = vi
			.fn()
			.mockRejectedValueOnce({ httpStatus: 404 })
			.mockRejectedValueOnce(new Error("typesense down"));
		installDeleteClient(del);

		await expect(removeRecipesFromSearchIndex([1, 2])).rejects.toThrow("typesense down");
		expect(del).toHaveBeenCalledTimes(2);
	});
});
