import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { execFileSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import request from "supertest";
import { aggregateShoppingList, createApp, type ShoppingListPlanItemInput } from "./app";
import { COOKIE_NAME, hashPassword } from "./auth";
import { createPrismaClient } from "./lib/prisma";
import type { PrismaClient } from "./generated/prisma/client";
import { UNMATCHED_INGREDIENTS_ERROR, validateUserRecipeBody } from "./lib/userRecipeWrite";

const BACKEND_DIR = path.resolve(__dirname);
const PASSWORD = "correct-password-123";
const TEST_ENV = { NODE_ENV: "test", BUILTIN_RECIPE_ALLOWLIST: "" };

function recipeBody(overrides: Record<string, unknown> = {}) {
	return {
		title: "Gochujang noodles",
		servings: 2,
		cookMinutes: 20,
		imageUrl: null,
		steps: [{ n: 1, body: "Toss everything together." }],
		ingredients: ["200g spaghetti"],
		tags: [],
		...overrides,
	};
}

describe("ingredient choice and nutrition validation", () => {
	it("accepts an explicit catalogue id, private id, or new private name", () => {
		const result = validateUserRecipeBody(
			recipeBody({
				ingredients: [
					{ line: "200g spaghetti", catalogueIngredientId: 4 },
					{ line: "1 tsp house spice", userIngredientId: 9 },
					{ line: "1 tbsp gochujang", createPrivateName: "  Gochujang  " },
					{ line: "1 onion" },
				],
				calories: 540,
				protein: 32.5,
				carbohydrate: "",
				fat: null,
			}),
		);
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.data.ingredientLines).toEqual([
			{ line: "200g spaghetti", choice: { kind: "catalogue", ingredientId: 4 } },
			{ line: "1 tsp house spice", choice: { kind: "private", userIngredientId: 9 } },
			{ line: "1 tbsp gochujang", choice: { kind: "createPrivate", name: "Gochujang" } },
			{ line: "1 onion", choice: { kind: "match" } },
		]);
		expect(result.data.nutrition).toEqual({
			calories: 540,
			protein: 32.5,
			carbohydrate: null,
			fat: null,
			fibre: null,
			salt: null,
		});
	});

	it("rejects more than one choice, bad ids, and nutrition outside the bounds", () => {
		expect(
			validateUserRecipeBody(
				recipeBody({
					ingredients: [{ line: "salt", catalogueIngredientId: 1, createPrivateName: "salt" }],
				}),
			).ok,
		).toBe(false);
		expect(
			validateUserRecipeBody(
				recipeBody({ ingredients: [{ line: "salt", catalogueIngredientId: 0 }] }),
			).ok,
		).toBe(false);
		expect(
			validateUserRecipeBody(recipeBody({ ingredients: [{ line: "salt", userIngredientId: 1.5 }] }))
				.ok,
		).toBe(false);
		expect(validateUserRecipeBody(recipeBody({ calories: -1 })).ok).toBe(false);
		expect(validateUserRecipeBody(recipeBody({ calories: 10.5 })).ok).toBe(false);
		expect(validateUserRecipeBody(recipeBody({ calories: 50001 })).ok).toBe(false);
		expect(validateUserRecipeBody(recipeBody({ salt: -0.1 })).ok).toBe(false);
		expect(validateUserRecipeBody(recipeBody({ protein: 10001 })).ok).toBe(false);
		expect(validateUserRecipeBody(recipeBody({ calories: 0, salt: 0 })).ok).toBe(true);
	});
});

describe("aggregateShoppingList private lines", () => {
	it("scales a private line with portions and keeps it off the catalogue id", () => {
		const items: ShoppingListPlanItemInput[] = [
			{
				portions: 4,
				recipe: {
					servings: 2,
					items: [
						{
							qty: 200,
							unit: "g",
							ingredient: { id: 1, name: "salt", isPantry: true },
						},
					],
					userItems: [
						{
							qty: 1,
							unit: "tbsp",
							userIngredient: { id: 8, name: "salt" },
						},
					],
				},
			},
		];

		expect(aggregateShoppingList(items, 2)).toEqual([
			{ ingredientId: 1, name: "salt", qty: 400, unit: "g", isPantry: true },
			{ userIngredientId: 8, name: "salt", qty: 2, unit: "tbsp", isPantry: false, private: true },
		]);
	});
});

describe("private ingredients and nutrition (SQLite)", () => {
	let tempDir: string;
	let prisma: PrismaClient;
	let ownerCookie: string;
	let otherCookie: string;
	let ownerId: number;
	let otherId: number;
	let spaghettiId: number;

	const indexed: number[] = [];

	function appFor(overrides: { searchMax?: number } = {}) {
		return createApp({
			prisma,
			trustProxy: false,
			env: TEST_ENV,
			ingredientSearchRateLimit:
				overrides.searchMax !== undefined
					? { windowMs: 60_000, max: overrides.searchMax }
					: undefined,
			recipeWrites: {
				indexRecipe: async (_prisma, recipeId) => {
					indexed.push(recipeId);
				},
				deleteUserPhotoFiles: async () => {},
				removeRecipesFromSearch: async () => {},
			},
			accountDeletion: {
				deleteUserPhotoFiles: async () => {},
				removeRecipesFromSearch: async () => {},
			},
		});
	}

	function extractCookie(res: request.Response): string {
		const header = (res.headers["set-cookie"] as unknown as string[] | undefined)?.[0] ?? "";
		const pair = header.split(";")[0] ?? "";
		expect(pair).toContain(`${COOKIE_NAME}=`);
		return pair;
	}

	beforeAll(async () => {
		tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "dinner-droid-private-ingredients-"));
		const databaseUrl = `file:${path.join(tempDir, "test.db")}`;
		execFileSync("npx", ["prisma", "migrate", "deploy"], {
			cwd: BACKEND_DIR,
			env: { ...process.env, DATABASE_URL: databaseUrl },
			stdio: "pipe",
		});
		prisma = createPrismaClient(databaseUrl);
		await prisma.$connect();
		await prisma.$executeRawUnsafe("PRAGMA foreign_keys = ON;");
		const passwordHash = await hashPassword(PASSWORD);
		const owner = await prisma.user.create({
			data: { email: "owner-private@example.com", passwordHash },
		});
		const other = await prisma.user.create({
			data: { email: "other-private@example.com", passwordHash },
		});
		ownerId = owner.id;
		otherId = other.id;
		const spaghetti = await prisma.ingredient.create({
			data: { name: "spaghetti", isPantry: false },
		});
		spaghettiId = spaghetti.id;
		await prisma.ingredient.create({ data: { name: "salt", isPantry: true } });

		const app = appFor();
		const ownerLogin = await request(app)
			.post("/api/auth/login")
			.send({ email: owner.email, password: PASSWORD });
		const otherLogin = await request(app)
			.post("/api/auth/login")
			.send({ email: other.email, password: PASSWORD });
		ownerCookie = extractCookie(ownerLogin);
		otherCookie = extractCookie(otherLogin);
	});

	afterAll(async () => {
		if (prisma) await prisma.$disconnect();
		if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
	});

	async function catalogueNames(): Promise<string[]> {
		const rows = await prisma.ingredient.findMany({ orderBy: { id: "asc" }, select: { name: true } });
		return rows.map((row) => row.name);
	}

	it("stores a private ingredient without creating a shared catalogue row", async () => {
		const namesBefore = await catalogueNames();
		const createSpy = vi.spyOn(prisma.ingredient, "create");
		try {
			const res = await request(appFor())
				.post("/api/recipes")
				.set("Cookie", ownerCookie)
				.send(
					recipeBody({
						ingredients: [
							"200g spaghetti",
							{ line: "1 tbsp gochujang", createPrivateName: "Gochujang" },
						],
						calories: 480,
						protein: 18,
						salt: 1.2,
					}),
				);

			expect(res.status).toBe(201);
			expect(createSpy).not.toHaveBeenCalled();
			expect(await catalogueNames()).toEqual(namesBefore);
			const privateLine = res.body.ingredients.find(
				(item: { name: string }) => item.name === "Gochujang",
			);
			expect(privateLine).toMatchObject({
				name: "Gochujang",
				qty: 1,
				unit: "tbsp",
				altText: "1 tbsp gochujang",
				isPantry: false,
				private: true,
			});
			expect(privateLine.userIngredientId).toEqual(expect.any(Number));
			expect(res.body.ingredients.find((item: { name: string }) => item.name === "spaghetti")).toEqual({
				name: "spaghetti",
				qty: 200,
				unit: "g",
				altText: "200g spaghetti",
				isPantry: false,
				catalogueIngredientId: spaghettiId,
			});
			expect(res.body.calories).toBe(480);
			expect(res.body.protein).toBe(18);
			expect(res.body.salt).toBe(1.2);
			expect(res.body.carbohydrate).toBeNull();
			expect(res.body.fat).toBeNull();
			expect(res.body.fibre).toBeNull();

			const row = await prisma.userIngredient.findUniqueOrThrow({
				where: { id: privateLine.userIngredientId },
			});
			expect(row.ownerId).toBe(ownerId);
			expect(row.normalisedName).toBe("gochujang");
			expect(await prisma.ingredient.count({ where: { name: "Gochujang" } })).toBe(0);
		} finally {
			createSpy.mockRestore();
		}
	});

	it("still returns 400 unmatched when a line has no choice and writes nothing", async () => {
		const recipesBefore = await prisma.recipe.count();
		const privateBefore = await prisma.userIngredient.count();
		const namesBefore = await catalogueNames();
		const res = await request(appFor())
			.post("/api/recipes")
			.set("Cookie", ownerCookie)
			.send(recipeBody({ ingredients: ["200g spaghetti", "2 dragonfruit"] }));

		expect(res.status).toBe(400);
		expect(res.body.error).toBe(UNMATCHED_INGREDIENTS_ERROR);
		expect(res.body.unmatched).toEqual([
			expect.objectContaining({ index: 1, line: "2 dragonfruit", name: "dragonfruit" }),
		]);
		expect(await prisma.recipe.count()).toBe(recipesBefore);
		expect(await prisma.userIngredient.count()).toBe(privateBefore);
		expect(await catalogueNames()).toEqual(namesBefore);
	});

	it("reuses one private ingredient per owner and keeps another user's copy separate", async () => {
		const first = await request(appFor())
			.post("/api/recipes")
			.set("Cookie", ownerCookie)
			.send(
				recipeBody({
					title: "First reuse",
					ingredients: [{ line: "1 tsp gochujang", createPrivateName: "gochujang" }],
				}),
			);
		expect(first.status).toBe(201);
		const firstId = first.body.ingredients[0].userIngredientId as number;

		const second = await request(appFor())
			.post("/api/recipes")
			.set("Cookie", ownerCookie)
			.send(
				recipeBody({
					title: "Second reuse",
					ingredients: [
						{ line: "2 tsp Gochujang", userIngredientId: firstId },
						{ line: "1 tsp gochujang", createPrivateName: "  GOCHUJANG " },
					],
				}),
			);
		expect(second.status).toBe(201);
		expect(second.body.ingredients).toEqual([
			expect.objectContaining({
				userIngredientId: firstId,
				qty: 3,
				unit: "tsp",
				private: true,
			}),
		]);
		expect(await prisma.userIngredient.count({ where: { ownerId, normalisedName: "gochujang" } })).toBe(1);

		const other = await request(appFor())
			.post("/api/recipes")
			.set("Cookie", otherCookie)
			.send(
				recipeBody({
					title: "Other copy",
					ingredients: [{ line: "1 tsp gochujang", createPrivateName: "Gochujang" }],
				}),
			);
		expect(other.status).toBe(201);
		const otherIdOnLine = other.body.ingredients[0].userIngredientId as number;
		expect(otherIdOnLine).not.toBe(firstId);
		expect(await prisma.userIngredient.count({ where: { normalisedName: "gochujang" } })).toBe(2);

		const stolen = await request(appFor())
			.post("/api/recipes")
			.set("Cookie", otherCookie)
			.send(
				recipeBody({
					title: "Stolen",
					ingredients: [{ line: "1 tsp gochujang", userIngredientId: firstId }],
				}),
			);
		expect(stolen.status).toBe(400);
		expect(stolen.body.error).toContain("private ingredient was not found");
		expect(await prisma.recipe.count({ where: { title: "Stolen" } })).toBe(0);
	});

	it("accepts a catalogue id that the line text would not match", async () => {
		const namesBefore = await catalogueNames();
		const res = await request(appFor())
			.post("/api/recipes")
			.set("Cookie", ownerCookie)
			.send(
				recipeBody({
					title: "Explicit catalogue",
					ingredients: [{ line: "2 dragonfruit", catalogueIngredientId: spaghettiId }],
				}),
			);
		expect(res.status).toBe(201);
		expect(res.body.ingredients).toEqual([
			{
				name: "spaghetti",
				qty: 2,
				unit: null,
				altText: "2 dragonfruit",
				isPantry: false,
				catalogueIngredientId: spaghettiId,
			},
		]);
		expect(await catalogueNames()).toEqual(namesBefore);
		expect(await prisma.userIngredient.count({ where: { name: "dragonfruit" } })).toBe(0);
	});

	it("rejects an unknown catalogue id and does not create a private stand-in", async () => {
		const before = await prisma.userIngredient.count();
		const res = await request(appFor())
			.post("/api/recipes")
			.set("Cookie", ownerCookie)
			.send(
				recipeBody({
					title: "Missing catalogue",
					ingredients: [{ line: "1 mystery", catalogueIngredientId: 999999 }],
				}),
			);
		expect(res.status).toBe(400);
		expect(res.body.error).toContain("catalogue ingredient was not found");
		expect(await prisma.userIngredient.count()).toBe(before);
		expect(await prisma.recipe.count({ where: { title: "Missing catalogue" } })).toBe(0);
	});

	it("hides private ingredients from another user's search and from the shared catalogue", async () => {
		const created = await request(appFor())
			.post("/api/recipes")
			.set("Cookie", ownerCookie)
			.send(
				recipeBody({
					title: "Secret crisp",
					ingredients: [{ line: "1 jar chilli crisp", createPrivateName: "Chilli crisp" }],
				}),
			);
		expect(created.status).toBe(201);

		const ownerSearch = await request(appFor())
			.get("/api/ingredients/search")
			.query({ q: "chilli" })
			.set("Cookie", ownerCookie);
		expect(ownerSearch.status).toBe(200);
		expect(ownerSearch.body.results).toEqual([
			expect.objectContaining({ source: "private", name: "Chilli crisp" }),
		]);
		expect(ownerSearch.body.results.every((hit: { source: string }) => hit.source !== "catalogue")).toBe(
			true,
		);

		const otherSearch = await request(appFor())
			.get("/api/ingredients/search")
			.query({ q: "chilli crisp" })
			.set("Cookie", otherCookie);
		expect(otherSearch.status).toBe(200);
		expect(otherSearch.body.results).toEqual([]);

		const signedOut = await request(appFor()).get("/api/ingredients/search").query({ q: "salt" });
		expect(signedOut.status).toBe(401);

		const catalogue = await request(appFor())
			.get("/api/ingredients/search")
			.query({ q: "salt" })
			.set("Cookie", otherCookie);
		expect(catalogue.status).toBe(200);
		expect(catalogue.body.results).toEqual([
			expect.objectContaining({ source: "catalogue", name: "salt" }),
		]);
		expect(catalogue.body.results.some((hit: { source: string }) => hit.source === "private")).toBe(false);
	});

	it("rate-limits ingredient search per user and caps the result list", async () => {
		await prisma.ingredient.createMany({
			data: Array.from({ length: 25 }, (_, index) => ({ name: `searchbean ${index}` })),
		});
		const limited = appFor({ searchMax: 2 });
		const first = await request(limited)
			.get("/api/ingredients/search")
			.query({ q: "searchbean" })
			.set("Cookie", ownerCookie);
		const second = await request(limited)
			.get("/api/ingredients/search")
			.query({ q: "searchbean" })
			.set("Cookie", ownerCookie);
		const third = await request(limited)
			.get("/api/ingredients/search")
			.query({ q: "searchbean" })
			.set("Cookie", ownerCookie);
		const other = await request(limited)
			.get("/api/ingredients/search")
			.query({ q: "searchbean" })
			.set("Cookie", otherCookie);

		expect(first.status).toBe(200);
		expect(first.body.results).toHaveLength(20);
		expect(second.status).toBe(200);
		expect(third.status).toBe(429);
		expect(other.status).toBe(200);
		expect(await prisma.ingredient.count({ where: { name: { startsWith: "searchbean" } } })).toBe(25);
	});

	it("puts private lines on the shopping list, scaled, with no catalogue product id", async () => {
		const recipe = await request(appFor())
			.post("/api/recipes")
			.set("Cookie", ownerCookie)
			.send(
				recipeBody({
					title: "Scaled private",
					servings: 2,
					ingredients: [
						"200g spaghetti",
						{ line: "1 tbsp gochujang", createPrivateName: "Gochujang" },
					],
				}),
			);
		expect(recipe.status).toBe(201);
		const plan = await request(appFor())
			.post("/api/plans")
			.set("Cookie", ownerCookie)
			.send({
				recipeIds: [recipe.body.id],
				startsOn: "2026-12-13",
				portions: [4],
			});
		expect(plan.status).toBe(200);

		const list = await request(appFor())
			.get(`/api/plans/${plan.body.id}/shopping-list`)
			.query({ portions: 9 })
			.set("Cookie", ownerCookie);
		expect(list.status).toBe(200);
		expect(list.body.items).toEqual(
			expect.arrayContaining([
				{ ingredientId: spaghettiId, name: "spaghetti", qty: 400, unit: "g", isPantry: false },
				expect.objectContaining({
					name: "Gochujang",
					qty: 2,
					unit: "tbsp",
					isPantry: false,
					private: true,
				}),
			]),
		);
		const privateItem = list.body.items.find((item: { private?: boolean }) => item.private);
		expect(privateItem).not.toHaveProperty("ingredientId");
	});

	it("excludes recipes without nutrition from plan totals", async () => {
		const withNutrition = await request(appFor())
			.post("/api/recipes")
			.set("Cookie", ownerCookie)
			.send(
				recipeBody({
					title: "Counted stew",
					ingredients: ["200g spaghetti"],
					calories: 400,
					protein: 10,
				}),
			);
		const withoutNutrition = await request(appFor())
			.post("/api/recipes")
			.set("Cookie", ownerCookie)
			.send(recipeBody({ title: "Unset stew", ingredients: ["200g spaghetti"] }));
		expect(withNutrition.status).toBe(201);
		expect(withoutNutrition.status).toBe(201);

		const plan = await request(appFor())
			.post("/api/plans")
			.set("Cookie", ownerCookie)
			.send({
				recipeIds: [withNutrition.body.id, withoutNutrition.body.id],
				startsOn: "2026-12-14",
				portions: [2, null],
			});
		expect(plan.status).toBe(200);
		expect(plan.body.items[0].nutrition).toMatchObject({ calories: 400, protein: 10 });
		expect(plan.body.items[1].nutrition).toEqual({
			calories: null,
			protein: null,
			carbohydrate: null,
			fat: null,
			fibre: null,
			salt: null,
		});

		const fetched = await request(appFor())
			.get(`/api/plans/${plan.body.id}`)
			.query({ portions: 3 })
			.set("Cookie", ownerCookie);
		expect(fetched.status).toBe(200);
		expect(fetched.body.nutritionSummary).toMatchObject({
			calories: 800,
			protein: 20,
			carbohydrate: null,
			includedRecipeCount: 1,
			excludedRecipeCount: 1,
		});
		expect(fetched.body.nutritionSummary.omittedFieldCounts.carbohydrate).toBe(1);
		expect(fetched.body.nutritionSummary.omittedFieldCounts.calories).toBe(0);
	});

	it("keeps a private ingredient that another recipe still uses, and drops one that it does not", async () => {
		const kept = await request(appFor())
			.post("/api/recipes")
			.set("Cookie", ownerCookie)
			.send(
				recipeBody({
					title: "Keeps spice",
					ingredients: [{ line: "1 tsp kept spice", createPrivateName: "Kept spice" }],
				}),
			);
		const also = await request(appFor())
			.post("/api/recipes")
			.set("Cookie", ownerCookie)
			.send(
				recipeBody({
					title: "Also keeps spice",
					ingredients: [
						{
							line: "2 tsp kept spice",
							userIngredientId: kept.body.ingredients[0].userIngredientId,
						},
					],
				}),
			);
		const only = await request(appFor())
			.post("/api/recipes")
			.set("Cookie", ownerCookie)
			.send(
				recipeBody({
					title: "Only spice",
					ingredients: [{ line: "1 leaf", createPrivateName: "Only leaf" }],
				}),
			);
		expect(kept.status).toBe(201);
		expect(also.status).toBe(201);
		expect(only.status).toBe(201);
		const keptIngredientId = kept.body.ingredients[0].userIngredientId as number;
		const onlyIngredientId = only.body.ingredients[0].userIngredientId as number;

		const removed = await request(appFor())
			.delete(`/api/recipes/${also.body.id}`)
			.set("Cookie", ownerCookie);
		expect(removed.status).toBe(200);
		expect(await prisma.userIngredient.findUnique({ where: { id: keptIngredientId } })).not.toBeNull();

		const removedOnly = await request(appFor())
			.delete(`/api/recipes/${only.body.id}`)
			.set("Cookie", ownerCookie);
		expect(removedOnly.status).toBe(200);
		expect(await prisma.userIngredient.findUnique({ where: { id: onlyIngredientId } })).toBeNull();
		expect(await prisma.recipeUserIngredient.count({ where: { userIngredientId: onlyIngredientId } })).toBe(
			0,
		);
	});

	it("replaces nutrition and drops an unused private ingredient on edit", async () => {
		const created = await request(appFor())
			.post("/api/recipes")
			.set("Cookie", ownerCookie)
			.send(
				recipeBody({
					title: "Editable",
					ingredients: [{ line: "1 tsp old spice", createPrivateName: "Old spice" }],
					calories: 100,
				}),
			);
		expect(created.status).toBe(201);
		const oldId = created.body.ingredients[0].userIngredientId as number;
		const updated = await request(appFor())
			.put(`/api/recipes/${created.body.id}`)
			.set("Cookie", ownerCookie)
			.send(
				recipeBody({
					title: "Editable",
					ingredients: ["200g spaghetti"],
					calories: "",
					protein: 12,
				}),
			);
		expect(updated.status).toBe(200);
		expect(updated.body.calories).toBeNull();
		expect(updated.body.protein).toBe(12);
		expect(updated.body.ingredients).toEqual([
			expect.objectContaining({ name: "spaghetti" }),
		]);
		expect(await prisma.userIngredient.findUnique({ where: { id: oldId } })).toBeNull();
	});

	it("deletes every private ingredient in the account transaction and leaves the other user", async () => {
		const doomed = await prisma.user.create({
			data: {
				email: "doomed-private@example.com",
				passwordHash: await hashPassword(PASSWORD),
			},
		});
		const login = await request(appFor())
			.post("/api/auth/login")
			.send({ email: doomed.email, password: PASSWORD });
		const cookie = extractCookie(login);
		const saved = await request(appFor())
			.post("/api/recipes")
			.set("Cookie", cookie)
			.send(
				recipeBody({
					title: "Doomed",
					ingredients: [{ line: "1 pod", createPrivateName: "Doomed pod" }],
				}),
			);
		expect(saved.status).toBe(201);
		const otherBefore = await prisma.userIngredient.count({ where: { ownerId: otherId } });

		const res = await request(appFor())
			.delete("/api/account")
			.set("Cookie", cookie)
			.send({ confirm: "DELETE" });
		expect(res.status).toBe(200);
		expect(await prisma.user.findUnique({ where: { id: doomed.id } })).toBeNull();
		expect(await prisma.userIngredient.count({ where: { ownerId: doomed.id } })).toBe(0);
		expect(await prisma.recipe.count({ where: { ownerId: doomed.id } })).toBe(0);
		expect(await prisma.userIngredient.count({ where: { ownerId: otherId } })).toBe(otherBefore);
		expect(await prisma.ingredient.count({ where: { name: "Doomed pod" } })).toBe(0);
	});
});
