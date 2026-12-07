import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "../generated/prisma/client";
import { RECIPE_COLLECTION } from "./recipeCollection";
import { searchRecipes, type RecipeCard } from "./searchRecipes";
import { getTypesenseSearchClient } from "./typesenseClient";

vi.mock("./typesenseClient", () => ({
	getTypesenseSearchClient: vi.fn(),
}));

type RecipeRow = RecipeCard;

function installSearchClient(search: ReturnType<typeof vi.fn>) {
	const documents = vi.fn().mockReturnValue({ search });
	const collections = vi.fn().mockReturnValue({ documents });
	vi.mocked(getTypesenseSearchClient).mockReturnValue({
		collections,
	} as unknown as ReturnType<typeof getTypesenseSearchClient>);
	return { collections, documents, search };
}

function createPrisma(rows: RecipeRow[]) {
	const findMany = vi.fn().mockResolvedValue(rows);
	const prisma = { recipe: { findMany } } as unknown as PrismaClient;
	return { prisma, findMany };
}

describe("searchRecipes", () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	it("returns no recipes for a blank query without searching", async () => {
		const search = vi.fn();
		installSearchClient(search);
		const { prisma, findMany } = createPrisma([]);

		await expect(searchRecipes(prisma, "   ")).resolves.toEqual([]);
		await expect(searchRecipes(prisma, "")).resolves.toEqual([]);

		expect(getTypesenseSearchClient).not.toHaveBeenCalled();
		expect(search).not.toHaveBeenCalled();
		expect(findMany).not.toHaveBeenCalled();
	});

	it("weights title matches above ingredients and trims the query", async () => {
		const search = vi.fn().mockResolvedValue({ hits: [] });
		const { collections } = installSearchClient(search);
		const { prisma, findMany } = createPrisma([]);

		await expect(searchRecipes(prisma, "  chicken curry  ")).resolves.toEqual([]);

		expect(collections).toHaveBeenCalledWith(RECIPE_COLLECTION);
		expect(search).toHaveBeenCalledWith({
			q: "chicken curry",
			query_by: "title,ingredients",
			query_by_weights: "3,1",
			num_typos: 2,
			prefix: true,
			per_page: 100,
		});
		expect(findMany).not.toHaveBeenCalled();
	});

	it("passes a custom limit through as per_page", async () => {
		const search = vi.fn().mockResolvedValue({});
		installSearchClient(search);
		const { prisma } = createPrisma([]);

		await searchRecipes(prisma, "pasta", { limit: 5 });

		expect(search).toHaveBeenCalledWith(expect.objectContaining({ q: "pasta", per_page: 5 }));
	});

	it("returns database cards in Typesense rank order and drops invalid or missing ids", async () => {
		const carbonara: RecipeRow = {
			id: 2,
			title: "Carbonara",
			imageUrl: null,
			cookMinutes: 20,
		};
		const dal: RecipeRow = {
			id: 7,
			title: "Dal",
			imageUrl: "/dal.jpg",
			cookMinutes: 40,
		};
		const search = vi.fn().mockResolvedValue({
			hits: [
				{ document: { id: "7", title: "Dal", ingredients: ["lentils"] } },
				{ document: { id: "nope", title: "Bad", ingredients: [] } },
				{ document: { id: "2", title: "Carbonara", ingredients: ["pasta"] } },
				{ document: { id: "99", title: "Missing", ingredients: [] } },
			],
		});
		installSearchClient(search);
		const { prisma, findMany } = createPrisma([carbonara, dal]);

		await expect(searchRecipes(prisma, "dinner")).resolves.toEqual([dal, carbonara]);

		expect(findMany).toHaveBeenCalledWith({
			where: { id: { in: [7, 2, 99] } },
			select: { id: true, title: true, imageUrl: true, cookMinutes: true },
		});
	});

	it("applies a visibility filter when loading cards from the database", async () => {
		const carbonara: RecipeRow = {
			id: 2,
			title: "Carbonara",
			imageUrl: null,
			cookMinutes: 20,
		};
		const search = vi.fn().mockResolvedValue({
			hits: [
				{ document: { id: "7", title: "Hidden", ingredients: [] } },
				{ document: { id: "2", title: "Carbonara", ingredients: ["pasta"] } },
			],
		});
		installSearchClient(search);
		const { prisma, findMany } = createPrisma([carbonara]);
		const where = { ownerId: 4 };

		await expect(searchRecipes(prisma, "dinner", { where })).resolves.toEqual([carbonara]);

		expect(findMany).toHaveBeenCalledWith({
			where: { AND: [{ id: { in: [7, 2] } }, where] },
			select: { id: true, title: true, imageUrl: true, cookMinutes: true },
		});
	});

	it("does not query the database when every hit id is invalid", async () => {
		const search = vi.fn().mockResolvedValue({
			hits: [{ document: { id: "abc", title: "Mystery", ingredients: [] } }],
		});
		installSearchClient(search);
		const { prisma, findMany } = createPrisma([]);

		await expect(searchRecipes(prisma, "mystery")).resolves.toEqual([]);
		expect(findMany).not.toHaveBeenCalled();
	});

	it("propagates Typesense failures", async () => {
		const search = vi.fn().mockRejectedValue(new Error("search down"));
		installSearchClient(search);
		const { prisma, findMany } = createPrisma([]);

		await expect(searchRecipes(prisma, "soup")).rejects.toThrow("search down");
		expect(findMany).not.toHaveBeenCalled();
	});
});
