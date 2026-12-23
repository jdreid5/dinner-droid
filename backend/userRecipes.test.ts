import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { execFileSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import request from "supertest";
import type { PrismaClient } from "./generated/prisma/client";
import { createApp, GENERIC_SERVER_ERROR } from "./app";
import { COOKIE_NAME, hashPassword } from "./auth";
import { createPrismaClient } from "./lib/prisma";
import type { UserPhotoFileRef } from "./lib/deleteUserPhotos";
import {
	isRecipeDeleteConfirmed,
	planConfirmationName,
	RECIPE_IN_PLANS_ERROR,
	RECIPE_NOT_FOUND_ERROR,
	RECIPE_OWNER_ONLY_ERROR,
	resolveIngredientLines,
	UNMATCHED_INGREDIENTS_ERROR,
	USER_RECIPE_CAP,
	USER_RECIPE_CAP_ERROR,
	USER_RECIPE_LIMITS,
	validateUserRecipeBody,
} from "./lib/userRecipeWrite";

const BACKEND_DIR = path.resolve(__dirname);
const PASSWORD = "correct-password-123";
const ALLOW_EMAIL = "allow-recipes@example.com";
const TEST_ENV = {
	NODE_ENV: "test",
	BUILTIN_RECIPE_ALLOWLIST: ALLOW_EMAIL,
};

function validBody(overrides: Record<string, unknown> = {}) {
	return {
		title: "Weeknight pasta",
		servings: 2,
		cookMinutes: 25,
		imageUrl: "https://cdn.example.com/pasta.jpg",
		steps: [
			{ n: 1, body: "Boil the pasta." },
			{ n: 2, body: "Toss with the sauce." },
		],
		ingredients: ["200g spaghetti", "1 onion", "1 tsp salt"],
		tags: ["quick", "pasta"],
		...overrides,
	};
}

describe("validateUserRecipeBody", () => {
	it("accepts a complete recipe and ignores ownership fields", () => {
		const result = validateUserRecipeBody({
			...validBody(),
			ownerId: null,
			id: 4,
			notes: "ignored",
		});
		expect(result).toEqual({
			ok: true,
			data: {
				title: "Weeknight pasta",
				servings: 2,
				cookMinutes: 25,
				imageUrl: "https://cdn.example.com/pasta.jpg",
				imageKey: null,
				sourceUrl: null,
				steps: [
					{ n: 1, body: "Boil the pasta." },
					{ n: 2, body: "Toss with the sauce." },
				],
				ingredientLines: [
					{ line: "200g spaghetti", choice: { kind: "match" } },
					{ line: "1 onion", choice: { kind: "match" } },
					{ line: "1 tsp salt", choice: { kind: "match" } },
				],
				tags: ["quick", "pasta"],
				nutrition: {
					calories: null,
					protein: null,
					carbohydrate: null,
					fat: null,
					fibre: null,
					salt: null,
				},
			},
		});
	});

	it("trims the title, allows a missing image, and dedupes tags", () => {
		const result = validateUserRecipeBody(
			validBody({
				title: "  Soup  ",
				imageUrl: null,
				tags: ["Quick", " quick ", "soup"],
			}),
		);
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.data.title).toBe("Soup");
		expect(result.data.imageUrl).toBeNull();
		expect(result.data.tags).toEqual(["quick", "soup"]);
	});

	it("rejects a missing or empty title and a title over the limit", () => {
		expect(validateUserRecipeBody(validBody({ title: "  " })).ok).toBe(false);
		expect(validateUserRecipeBody(validBody({ title: 1 })).ok).toBe(false);
		const tooLong = validateUserRecipeBody(
			validBody({ title: "a".repeat(USER_RECIPE_LIMITS.maxTitleLength + 1) }),
		);
		expect(tooLong).toMatchObject({ ok: false });
		const exact = validateUserRecipeBody(
			validBody({ title: "a".repeat(USER_RECIPE_LIMITS.maxTitleLength) }),
		);
		expect(exact.ok).toBe(true);
	});

	it("requires servings from 1 to 100 and cookMinutes from 0 to 10080", () => {
		for (const servings of [undefined, null, 0, -1, 1.5, 101, "2"]) {
			expect(validateUserRecipeBody(validBody({ servings })).ok).toBe(false);
		}
		expect(validateUserRecipeBody(validBody({ servings: 1 })).ok).toBe(true);
		expect(validateUserRecipeBody(validBody({ servings: 100 })).ok).toBe(true);
		for (const cookMinutes of [undefined, null, -1, 1.2, 10081, "20"]) {
			expect(validateUserRecipeBody(validBody({ cookMinutes })).ok).toBe(false);
		}
		expect(validateUserRecipeBody(validBody({ cookMinutes: 0 })).ok).toBe(true);
		expect(validateUserRecipeBody(validBody({ cookMinutes: 10080 })).ok).toBe(true);
	});

	it("accepts only http and https image URLs", () => {
		for (const imageUrl of [
			"javascript:alert(1)",
			"data:text/html,hi",
			"file:///tmp/x.jpg",
			"ftp://cdn.example.com/a.jpg",
			"https://user:pass@cdn.example.com/a.jpg",
			"https://cdn.example.com/a.jpg\n",
			"not a url",
			"",
			"   ",
			`https://cdn.example.com/${"a".repeat(USER_RECIPE_LIMITS.maxUrlLength)}`,
		]) {
			expect(validateUserRecipeBody(validBody({ imageUrl })).ok).toBe(false);
		}
		expect(
			validateUserRecipeBody(validBody({ imageUrl: "http://cdn.example.com/a.jpg" })).ok,
		).toBe(true);
		expect(validateUserRecipeBody(validBody({ imageUrl: undefined })).ok).toBe(true);
	});

	it("accepts a missing or blank sourceUrl as null and keeps a valid http(s) URL", () => {
		for (const sourceUrl of [undefined, null, "", "   "]) {
			const result = validateUserRecipeBody(validBody({ sourceUrl }));
			expect(result.ok).toBe(true);
			if (result.ok) expect(result.data.sourceUrl).toBeNull();
		}
		const https = validateUserRecipeBody(
			validBody({ sourceUrl: "  https://recipes.example/pasta  " }),
		);
		expect(https.ok).toBe(true);
		if (https.ok) expect(https.data.sourceUrl).toBe("https://recipes.example/pasta");
		expect(
			validateUserRecipeBody(validBody({ sourceUrl: "http://recipes.example/pasta" })).ok,
		).toBe(true);
	});

	it("rejects unsafe, credentialed, blocked, or oversized source URLs", () => {
		for (const sourceUrl of [
			"javascript:alert(1)",
			"data:text/html,hi",
			"file:///tmp/recipe.html",
			"ftp://recipes.example/pasta",
			"https://user:pass@recipes.example/pasta",
			"https://recipes.example/pasta\n",
			"not a url",
			"https://localhost/recipe",
			"http://127.0.0.1/recipe",
			"https://192.168.0.10/recipe",
			1,
			`https://recipes.example/${"a".repeat(USER_RECIPE_LIMITS.maxUrlLength)}`,
		]) {
			const result = validateUserRecipeBody(validBody({ sourceUrl }));
			expect(result.ok).toBe(false);
			if (!result.ok) expect(result.error).toMatch(/sourceUrl/);
		}
	});

	it("requires one to fifty steps with unique numbers and non-empty bodies", () => {
		expect(validateUserRecipeBody(validBody({ steps: [] }))).toMatchObject({
			ok: false,
			error: "steps must contain at least 1 item",
		});
		expect(validateUserRecipeBody(validBody({ steps: "boil" })).ok).toBe(false);
		expect(
			validateUserRecipeBody(
				validBody({
					steps: [{ n: 1, body: "A" }, { n: 1, body: "B" }],
				}),
			).ok,
		).toBe(false);
		expect(validateUserRecipeBody(validBody({ steps: [{ n: 0, body: "A" }] })).ok).toBe(false);
		expect(validateUserRecipeBody(validBody({ steps: [{ n: 1, body: "  " }] })).ok).toBe(false);
		expect(
			validateUserRecipeBody(
				validBody({
					steps: Array.from({ length: USER_RECIPE_LIMITS.maxSteps + 1 }, (_, i) => ({
						n: i + 1,
						body: "Step",
					})),
				}),
			).ok,
		).toBe(false);
		expect(
			validateUserRecipeBody(
				validBody({
					steps: [{ n: 1, body: "x".repeat(USER_RECIPE_LIMITS.maxStepBodyLength + 1) }],
				}),
			).ok,
		).toBe(false);
	});

	it("requires ingredient lines within the parse limits", () => {
		expect(validateUserRecipeBody(validBody({ ingredients: [] })).ok).toBe(false);
		expect(validateUserRecipeBody(validBody({ ingredients: "salt" })).ok).toBe(false);
		expect(validateUserRecipeBody(validBody({ ingredients: ["salt", 1] })).ok).toBe(false);
		expect(
			validateUserRecipeBody(
				validBody({ ingredients: ["a".repeat(301)] }),
			),
		).toMatchObject({ ok: false });
		expect(
			validateUserRecipeBody(
				validBody({ ingredients: Array.from({ length: 101 }, () => "salt") }),
			).ok,
		).toBe(false);
		expect(validateUserRecipeBody(validBody({ ingredients: ["a".repeat(300)] })).ok).toBe(true);
	});

	it("requires a tag array and rejects empty or oversized tags", () => {
		expect(validateUserRecipeBody(validBody({ tags: undefined })).ok).toBe(false);
		expect(validateUserRecipeBody(validBody({ tags: [""] })).ok).toBe(false);
		expect(validateUserRecipeBody(validBody({ tags: ["  "] })).ok).toBe(false);
		expect(validateUserRecipeBody(validBody({ tags: [1] })).ok).toBe(false);
		expect(
			validateUserRecipeBody(
				validBody({ tags: Array.from({ length: 31 }, (_, i) => `tag-${i}`) }),
			).ok,
		).toBe(false);
		expect(
			validateUserRecipeBody(validBody({ tags: ["a".repeat(51)] })).ok,
		).toBe(false);
		expect(validateUserRecipeBody(validBody({ tags: [] })).ok).toBe(true);
	});

	it("rejects a non-object body", () => {
		expect(validateUserRecipeBody(null).ok).toBe(false);
		expect(validateUserRecipeBody([]).ok).toBe(false);
		expect(validateUserRecipeBody("recipe").ok).toBe(false);
	});
});

describe("resolveIngredientLines", () => {
	const catalogue = [
		{ id: 1, name: "spaghetti" },
		{ id: 2, name: "onion" },
		{ id: 3, name: "salt" },
		{ id: 4, name: "courgette" },
	];

	it("maps exact, plural, and synonym lines onto catalogue ids", () => {
		const result = resolveIngredientLines(
			["200g spaghetti", "2 onions", "1 zucchini"],
			catalogue,
		);
		expect(result).toEqual({
			ok: true,
			ingredients: [
				{
					ingredientId: 1,
					qty: 200,
					unit: "g",
					altText: "200g spaghetti",
				},
				{
					ingredientId: 2,
					qty: 2,
					unit: null,
					altText: "2 onions",
				},
				{
					ingredientId: 4,
					qty: 1,
					unit: null,
					altText: "1 zucchini",
				},
			],
		});
	});

	it("adds quantities when the same ingredient uses the same unit", () => {
		const result = resolveIngredientLines(["200g spaghetti", "50g spaghetti"], catalogue);
		expect(result).toEqual({
			ok: true,
			ingredients: [
				{
					ingredientId: 1,
					qty: 250,
					unit: "g",
					altText: "200g spaghetti; 50g spaghetti",
				},
			],
		});
	});

	it("adds count-based lines whose unit is null", () => {
		const result = resolveIngredientLines(["2 onions", "1 onion"], catalogue);
		expect(result).toEqual({
			ok: true,
			ingredients: [
				{
					ingredientId: 2,
					qty: 3,
					unit: null,
					altText: "2 onions; 1 onion",
				},
			],
		});
	});

	it("drops qty and unit when duplicate lines cannot be added", () => {
		const result = resolveIngredientLines(["200g spaghetti", "1 spaghetti"], catalogue);
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.ingredients).toEqual([
			{
				ingredientId: 1,
				qty: null,
				unit: null,
				altText: "200g spaghetti; 1 spaghetti",
			},
		]);
	});

	it("keeps a quantity range in altText instead of inventing a float", () => {
		const result = resolveIngredientLines(["1/2-1 tsp salt"], catalogue);
		expect(result).toEqual({
			ok: true,
			ingredients: [
				{
					ingredientId: 3,
					qty: null,
					unit: null,
					altText: "1/2-1 tsp salt",
				},
			],
		});
	});

	it("accepts a confident fuzzy match", () => {
		const result = resolveIngredientLines(["200g spagetti"], catalogue);
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.ingredients[0]).toMatchObject({ ingredientId: 1, qty: 200, unit: "g" });
	});

	it("returns every unmatched line and does not invent catalogue ids", () => {
		const result = resolveIngredientLines(
			["200g spaghetti", "", "2 dragonfruit", "For the sauce:"],
			catalogue,
		);
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.error).toBe(UNMATCHED_INGREDIENTS_ERROR);
		expect(result.unmatched?.map((line) => line.index)).toEqual([1, 2, 3]);
		expect(result.unmatched?.[1]).toMatchObject({ line: "2 dragonfruit" });
		expect(JSON.stringify(result)).not.toContain('"ingredientId"');
	});

	it("treats an ambiguous catalogue hit as unmatched", () => {
		const result = resolveIngredientLines(["salt"], [
			{ id: 10, name: "Salt" },
			{ id: 11, name: "salt" },
		]);
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.unmatched).toEqual([{ index: 0, line: "salt", name: "salt" }]);
	});

	it("rejects a quantity above the limit", () => {
		const result = resolveIngredientLines(["100001 g salt"], catalogue);
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.error).toContain("ingredients[0]");
		expect(result.unmatched).toBeUndefined();
	});
});

describe("recipe delete confirmation", () => {
	it("accepts only a boolean true body or the confirm=true query", () => {
		expect(isRecipeDeleteConfirmed({ confirm: true }, undefined)).toBe(true);
		expect(isRecipeDeleteConfirmed({}, "true")).toBe(true);
		expect(isRecipeDeleteConfirmed(undefined, "true")).toBe(true);
		for (const body of [undefined, null, [], { confirm: "true" }, { confirm: 1 }, { confirm: false }]) {
			expect(isRecipeDeleteConfirmed(body, undefined)).toBe(false);
		}
		expect(isRecipeDeleteConfirmed({ confirm: false }, "TRUE")).toBe(false);
		expect(isRecipeDeleteConfirmed({ confirm: false }, ["true"])).toBe(false);
	});

	it("uses plan notes as the name, otherwise the start date", () => {
		expect(
			planConfirmationName({
				notes: "  Tuesday  ",
				startsOn: new Date("2026-06-01T00:00:00.000Z"),
			}),
		).toBe("Tuesday");
		expect(
			planConfirmationName({
				notes: "   ",
				startsOn: new Date("2026-06-08T00:00:00.000Z"),
			}),
		).toBe("Plan starting 2026-06-08");
		expect(
			planConfirmationName({
				notes: null,
				startsOn: new Date("2026-06-08T00:00:00.000Z"),
			}),
		).toBe("Plan starting 2026-06-08");
	});
});

describe("recipe create, edit, and delete (SQLite)", () => {
	let tempDir: string;
	let prisma: PrismaClient;
	let passwordHash: string;
	let ownerId: number;
	let otherId: number;
	let allowId: number;
	let ownerCookie: string;
	let otherCookie: string;
	let allowCookie: string;
	let saltId: number;
	let spaghettiId: number;
	let onionId: number;
	let courgetteId: number;
	let builtinId: number;
	let otherRecipeId: number;
	let quickTagId: number;

	const indexed: number[] = [];
	const removedFromSearch: number[][] = [];
	const photoCalls: UserPhotoFileRef[][] = [];

	function appFor(
		overrides: {
			beforeCommit?: () => Promise<void> | void;
			indexRecipe?: (prisma: PrismaClient, recipeId: number) => Promise<void>;
			deleteUserPhotoFiles?: (files: UserPhotoFileRef[]) => Promise<void>;
			removeRecipesFromSearch?: (recipeIds: number[]) => Promise<void>;
			recipeWriteMax?: number;
			trustProxy?: number | false;
		} = {},
	) {
		return createApp({
			prisma,
			trustProxy: overrides.trustProxy ?? false,
			env: TEST_ENV,
			authRateLimit: { loginMax: 1000, signupMax: 1000 },
			recipeWriteRateLimit: { max: overrides.recipeWriteMax ?? 1000, windowMs: 60_000 },
			recipeWrites: {
				indexRecipe: overrides.indexRecipe ?? (async (_client, recipeId) => {
					indexed.push(recipeId);
				}),
				removeRecipesFromSearch: overrides.removeRecipesFromSearch ?? (async (ids) => {
					removedFromSearch.push(ids);
				}),
				deleteUserPhotoFiles: overrides.deleteUserPhotoFiles ?? (async (files) => {
					photoCalls.push(files);
				}),
				...(overrides.beforeCommit ? { beforeCommit: overrides.beforeCommit } : {}),
			},
		});
	}

	function extractCookie(res: request.Response): string {
		const header = (res.headers["set-cookie"] as unknown as string[] | undefined)?.[0] ?? "";
		const pair = header.split(";")[0] ?? "";
		expect(pair).toContain(`${COOKIE_NAME}=`);
		return pair;
	}

	async function login(email: string): Promise<string> {
		const res = await request(appFor()).post("/api/auth/login").send({ email, password: PASSWORD });
		expect(res.status).toBe(200);
		return extractCookie(res);
	}

	async function ingredientNames(): Promise<string[]> {
		const rows = await prisma.ingredient.findMany({ orderBy: { id: "asc" }, select: { name: true } });
		return rows.map((row) => row.name);
	}

	beforeAll(async () => {
		tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "dinner-droid-user-recipes-"));
		const databaseUrl = `file:${path.join(tempDir, "test.db")}`;
		execFileSync("npx", ["prisma", "migrate", "deploy"], {
			cwd: BACKEND_DIR,
			env: { ...process.env, DATABASE_URL: databaseUrl },
			stdio: "pipe",
		});

		prisma = createPrismaClient(databaseUrl);
		await prisma.$connect();
		await prisma.$executeRawUnsafe("PRAGMA foreign_keys = ON;");
		passwordHash = await hashPassword(PASSWORD);

		const owner = await prisma.user.create({
			data: { email: "owner-recipes@example.com", passwordHash },
		});
		const other = await prisma.user.create({
			data: { email: "other-recipes@example.com", passwordHash },
		});
		const allow = await prisma.user.create({
			data: { email: ALLOW_EMAIL, passwordHash },
		});
		ownerId = owner.id;
		otherId = other.id;
		allowId = allow.id;

		const salt = await prisma.ingredient.create({ data: { name: "salt", isPantry: true } });
		const spaghetti = await prisma.ingredient.create({ data: { name: "spaghetti", isPantry: false } });
		const onion = await prisma.ingredient.create({ data: { name: "onion", isPantry: false } });
		const courgette = await prisma.ingredient.create({ data: { name: "courgette", isPantry: false } });
		saltId = salt.id;
		spaghettiId = spaghetti.id;
		onionId = onion.id;
		courgetteId = courgette.id;

		const quick = await prisma.tag.create({ data: { slug: "quick", label: "Quick" } });
		quickTagId = quick.id;

		const builtin = await prisma.recipe.create({
			data: {
				ownerId: null,
				title: "Built-in stew",
				servings: 4,
				cookMinutes: 40,
				steps: { create: [{ n: 1, body: "Simmer" }] },
				items: { create: [{ ingredientId: salt.id, qty: 1, unit: "tsp" }] },
				tags: { create: [{ tagId: quick.id }] },
			},
		});
		builtinId = builtin.id;

		const hidden = await prisma.recipe.create({
			data: {
				ownerId: other.id,
				title: "Someone else's supper",
				servings: 2,
				cookMinutes: 15,
				steps: { create: [{ n: 1, body: "Secret step" }] },
				items: { create: [{ ingredientId: onion.id, qty: 1, unit: null }] },
			},
		});
		otherRecipeId = hidden.id;
		await prisma.favourite.create({
			data: { userId: other.id, recipeId: builtin.id },
		});

		ownerCookie = await login(owner.email);
		otherCookie = await login(other.email);
		allowCookie = await login(allow.email);
	});

	beforeEach(() => {
		indexed.length = 0;
		removedFromSearch.length = 0;
		photoCalls.length = 0;
	});

	afterAll(async () => {
		if (prisma) await prisma.$disconnect();
		if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
	});

	it("returns 401 for every write when signed out", async () => {
		const strict = appFor({ recipeWriteMax: 1 });
		const before = await prisma.recipe.count();
		for (const call of [
			request(strict).post("/api/recipes").send(validBody()),
			request(strict).put(`/api/recipes/${builtinId}`).send(validBody()),
			request(strict).patch(`/api/recipes/${builtinId}`).send(validBody()),
			request(strict).delete(`/api/recipes/${builtinId}`),
			request(strict).post("/api/recipes").send(validBody()),
		]) {
			const res = await call;
			expect(res.status).toBe(401);
			expect(res.body).toEqual({ error: "Authentication required" });
		}
		expect(await prisma.recipe.count()).toBe(before);
		expect(indexed).toEqual([]);
	});

	it("returns 401 for a garbage session cookie", async () => {
		const res = await request(appFor())
			.post("/api/recipes")
			.set("Cookie", `${COOKIE_NAME}=not-a-session`)
			.send(validBody());
		expect(res.status).toBe(401);
		expect(res.body).toEqual({ error: "Session expired or invalid" });
	});

	it("creates a private recipe owned by the signed-in user", async () => {
		const namesBefore = await ingredientNames();
		const createSpy = vi.spyOn(prisma.ingredient, "create");
		const updateSpy = vi.spyOn(prisma.ingredient, "update");
		const upsertSpy = vi.spyOn(prisma.ingredient, "upsert");

		try {
			const res = await request(appFor())
				.post("/api/recipes")
				.set("Cookie", ownerCookie)
				.send({
					...validBody({
						ingredients: ["200g spaghetti", "2 onions", "1 zucchini", "1 tsp salt"],
						tags: ["Quick", "pasta"],
					}),
					ownerId: otherId,
				});

			expect(res.status).toBe(201);
			expect(res.body).not.toHaveProperty("ownerId");
			expect(res.body.isOwner).toBe(true);
			expect(res.body.title).toBe("Weeknight pasta");
			expect(res.body.servings).toBe(2);
			expect(res.body.cookMinutes).toBe(25);
			expect(res.body.imageUrl).toBe("https://cdn.example.com/pasta.jpg");
			expect(res.body.steps).toEqual([
				{ n: 1, body: "Boil the pasta." },
				{ n: 2, body: "Toss with the sauce." },
			]);
			expect(res.body.tags).toEqual(["quick", "pasta"]);
			expect(res.body.ingredients).toHaveLength(4);
			expect(res.body.ingredients).toEqual(
				expect.arrayContaining([
					{
						name: "spaghetti",
						qty: 200,
						unit: "g",
						altText: "200g spaghetti",
						isPantry: false,
						catalogueIngredientId: spaghettiId,
					},
					{
						name: "onion",
						qty: 2,
						unit: null,
						altText: "2 onions",
						isPantry: false,
						catalogueIngredientId: onionId,
					},
					{
						name: "courgette",
						qty: 1,
						unit: null,
						altText: "1 zucchini",
						isPantry: false,
						catalogueIngredientId: courgetteId,
					},
					{
						name: "salt",
						qty: 1,
						unit: "tsp",
						altText: "1 tsp salt",
						isPantry: true,
						catalogueIngredientId: saltId,
					},
				]),
			);

			const recipeId = res.body.id as number;
			expect(indexed).toEqual([recipeId]);

			const row = await prisma.recipe.findUniqueOrThrow({ where: { id: recipeId } });
			expect(row.ownerId).toBe(ownerId);
			expect(row.notes).toBeNull();
			expect(row.sourceUrl).toBeNull();

			const quick = await prisma.tag.findUniqueOrThrow({ where: { id: quickTagId } });
			expect(quick.label).toBe("Quick");
			const pasta = await prisma.tag.findUniqueOrThrow({ where: { slug: "pasta" } });
			expect(pasta.label).toBe("pasta");

			expect(await ingredientNames()).toEqual(namesBefore);
			expect(createSpy).not.toHaveBeenCalled();
			expect(updateSpy).not.toHaveBeenCalled();
			expect(upsertSpy).not.toHaveBeenCalled();

			const asOwner = await request(appFor())
				.get(`/api/recipes/${recipeId}`)
				.set("Cookie", ownerCookie);
			expect(asOwner.status).toBe(200);
			expect(asOwner.body.isOwner).toBe(true);
			expect(asOwner.body.sourceUrl).toBeNull();

			const asOther = await request(appFor())
				.get(`/api/recipes/${recipeId}`)
				.set("Cookie", otherCookie);
			expect(asOther.status).toBe(404);
			expect(asOther.body).toEqual({ error: RECIPE_NOT_FOUND_ERROR });

			const asAllow = await request(appFor())
				.get(`/api/recipes/${recipeId}`)
				.set("Cookie", allowCookie);
			expect(asAllow.status).toBe(404);
		} finally {
			createSpy.mockRestore();
			updateSpy.mockRestore();
			upsertSpy.mockRestore();
		}
	});

	it("rejects unmatched lines without creating a recipe or a catalogue ingredient", async () => {
		const beforeRecipes = await prisma.recipe.count({ where: { ownerId } });
		const namesBefore = await ingredientNames();
		const res = await request(appFor())
			.post("/api/recipes")
			.set("Cookie", ownerCookie)
			.send(
				validBody({
					ingredients: ["200g spaghetti", "2 dragonfruit", ""],
				}),
			);

		expect(res.status).toBe(400);
		expect(res.body.error).toBe(UNMATCHED_INGREDIENTS_ERROR);
		expect(res.body.unmatched).toEqual([
			expect.objectContaining({ index: 1, line: "2 dragonfruit" }),
			expect.objectContaining({ index: 2, line: "" }),
		]);
		expect(await prisma.recipe.count({ where: { ownerId } })).toBe(beforeRecipes);
		expect(await ingredientNames()).toEqual(namesBefore);
		expect(indexed).toEqual([]);
	});

	it("does not write a recipe when validation fails", async () => {
		const before = await prisma.recipe.count();
		const res = await request(appFor())
			.post("/api/recipes")
			.set("Cookie", ownerCookie)
			.send(validBody({ title: "  ", imageUrl: "javascript:alert(1)" }));
		expect(res.status).toBe(400);
		expect(res.body.error).toContain("title");
		expect(await prisma.recipe.count()).toBe(before);
		expect(indexed).toEqual([]);
	});

	it("stores a quantity range in altText", async () => {
		const res = await request(appFor())
			.post("/api/recipes")
			.set("Cookie", ownerCookie)
			.send(validBody({ ingredients: ["200g spaghetti", "1/2-1 tsp salt"], tags: [] }));
		expect(res.status).toBe(201);
		const salt = (res.body.ingredients as { name: string; qty: number | null; unit: string | null; altText: string }[])
			.find((item) => item.name === "salt");
		expect(salt).toEqual({
			name: "salt",
			qty: null,
			unit: null,
			altText: "1/2-1 tsp salt",
			isPantry: true,
			catalogueIngredientId: saltId,
		});
	});

	it("merges two lines that match the same catalogue ingredient and unit", async () => {
		const res = await request(appFor())
			.post("/api/recipes")
			.set("Cookie", ownerCookie)
			.send(validBody({ ingredients: ["200g spaghetti", "50g spaghetti"], tags: [] }));
		expect(res.status).toBe(201);
		expect(res.body.ingredients).toEqual([
			{
				name: "spaghetti",
				qty: 250,
				unit: "g",
				altText: "200g spaghetti; 50g spaghetti",
				isPantry: false,
				catalogueIngredientId: spaghettiId,
			},
		]);
	});

	it("rolls back create when the transaction fails and does not index", async () => {
		const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
		const before = await prisma.recipe.count();
		const tagBefore = await prisma.tag.count();
		try {
			const res = await request(
				appFor({
					beforeCommit: () => {
						throw new Error("forced rollback");
					},
				}),
			)
				.post("/api/recipes")
				.set("Cookie", ownerCookie)
				.send(validBody({ tags: ["rollback-only"] }));

			expect(res.status).toBe(500);
			expect(res.body).toEqual({ ok: false, error: GENERIC_SERVER_ERROR });
			expect(JSON.stringify(res.body)).not.toContain("forced rollback");
			expect(await prisma.recipe.count()).toBe(before);
			expect(await prisma.tag.findUnique({ where: { slug: "rollback-only" } })).toBeNull();
			expect(await prisma.tag.count()).toBe(tagBefore);
			expect(indexed).toEqual([]);
			expect(photoCalls).toEqual([]);
		} finally {
			errorSpy.mockRestore();
		}
	});

	it("still returns 201 when search indexing fails after commit", async () => {
		const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
		try {
			const res = await request(
				appFor({
					indexRecipe: async () => {
						throw new Error("typesense down");
					},
				}),
			)
				.post("/api/recipes")
				.set("Cookie", ownerCookie)
				.send(validBody({ title: "Indexed later", tags: [] }));

			expect(res.status).toBe(201);
			expect(res.body.title).toBe("Indexed later");
			const row = await prisma.recipe.findUnique({ where: { id: res.body.id } });
			expect(row?.ownerId).toBe(ownerId);
			expect(errorSpy).toHaveBeenCalledWith(
				`[recipe index ${res.body.id}]`,
				expect.any(Error),
			);
		} finally {
			errorSpy.mockRestore();
		}
	});

	it("saves, returns, updates, and clears sourceUrl on owned recipes", async () => {
		const created = await request(appFor())
			.post("/api/recipes")
			.set("Cookie", ownerCookie)
			.send(validBody({ sourceUrl: "https://recipes.example/weeknight-pasta" }));
		expect(created.status).toBe(201);
		expect(created.body.sourceUrl).toBe("https://recipes.example/weeknight-pasta");
		const recipeId = created.body.id as number;

		const stored = await prisma.recipe.findUniqueOrThrow({ where: { id: recipeId } });
		expect(stored.sourceUrl).toBe("https://recipes.example/weeknight-pasta");

		const detail = await request(appFor())
			.get(`/api/recipes/${recipeId}`)
			.set("Cookie", ownerCookie);
		expect(detail.status).toBe(200);
		expect(detail.body.sourceUrl).toBe("https://recipes.example/weeknight-pasta");

		const updated = await request(appFor())
			.put(`/api/recipes/${recipeId}`)
			.set("Cookie", ownerCookie)
			.send(validBody({ title: "Updated pasta", sourceUrl: "https://other.example/pasta" }));
		expect(updated.status).toBe(200);
		expect(updated.body.sourceUrl).toBe("https://other.example/pasta");

		const patched = await request(appFor())
			.patch(`/api/recipes/${recipeId}`)
			.set("Cookie", ownerCookie)
			.send(validBody({ title: "Cleared pasta", sourceUrl: "   " }));
		expect(patched.status).toBe(200);
		expect(patched.body.sourceUrl).toBeNull();
		expect((await prisma.recipe.findUniqueOrThrow({ where: { id: recipeId } })).sourceUrl).toBeNull();

		const afterClear = await request(appFor())
			.get(`/api/recipes/${recipeId}`)
			.set("Cookie", ownerCookie);
		expect(afterClear.status).toBe(200);
		expect(afterClear.body.sourceUrl).toBeNull();
	});

	it("rejects invalid sourceUrl values on create and update", async () => {
		const created = await request(appFor())
			.post("/api/recipes")
			.set("Cookie", ownerCookie)
			.send(validBody({ title: "Keep source", sourceUrl: "https://recipes.example/keep" }));
		expect(created.status).toBe(201);
		const recipeId = created.body.id as number;

		for (const sourceUrl of [
			"javascript:alert(1)",
			"data:text/html,hi",
			"https://user:secret@recipes.example/pasta",
			`https://recipes.example/${"a".repeat(USER_RECIPE_LIMITS.maxUrlLength)}`,
		]) {
			const createRes = await request(appFor())
				.post("/api/recipes")
				.set("Cookie", ownerCookie)
				.send(validBody({ title: "Bad source", sourceUrl }));
			expect(createRes.status).toBe(400);
			expect(createRes.body.error).toMatch(/sourceUrl/);

			const updateRes = await request(appFor())
				.put(`/api/recipes/${recipeId}`)
				.set("Cookie", ownerCookie)
				.send(validBody({ title: "Keep source", sourceUrl }));
			expect(updateRes.status).toBe(400);
			expect(updateRes.body.error).toMatch(/sourceUrl/);
		}

		expect((await prisma.recipe.findUniqueOrThrow({ where: { id: recipeId } })).sourceUrl).toBe(
			"https://recipes.example/keep",
		);
	});

	it("replaces an owned recipe with PUT and PATCH and reindexes it", async () => {
		const created = await request(appFor())
			.post("/api/recipes")
			.set("Cookie", ownerCookie)
			.send(validBody({ title: "Before edit", tags: ["quick"] }));
		expect(created.status).toBe(201);
		const recipeId = created.body.id as number;
		indexed.length = 0;

		const put = await request(appFor())
			.put(`/api/recipes/${recipeId}`)
			.set("Cookie", ownerCookie)
			.send(
				validBody({
					title: "After put",
					servings: 4,
					cookMinutes: 10,
					imageUrl: "https://cdn.example.com/after.jpg",
					steps: [{ n: 1, body: "Only this step." }],
					ingredients: ["1 onion"],
					tags: ["side"],
					ownerId: null,
				}),
			);
		expect(put.status).toBe(200);
		expect(put.body.title).toBe("After put");
		expect(put.body.servings).toBe(4);
		expect(put.body.steps).toEqual([{ n: 1, body: "Only this step." }]);
		expect(put.body.ingredients.map((item: { name: string }) => item.name)).toEqual(["onion"]);
		expect(put.body.tags).toEqual(["side"]);
		expect(put.body.isOwner).toBe(true);
		expect(put.body).not.toHaveProperty("ownerId");
		expect(indexed).toEqual([recipeId]);

		const row = await prisma.recipe.findUniqueOrThrow({ where: { id: recipeId } });
		expect(row.ownerId).toBe(ownerId);
		expect(row.imageUrl).toBe("https://cdn.example.com/after.jpg");
		expect(await prisma.step.count({ where: { recipeId, body: "Boil the pasta." } })).toBe(0);
		expect(await prisma.recipeIngredient.count({ where: { recipeId, ingredientId: spaghettiId } })).toBe(0);
		expect(await prisma.ingredient.findUnique({ where: { id: spaghettiId } })).not.toBeNull();
		const quick = await prisma.tag.findUniqueOrThrow({ where: { id: quickTagId } });
		expect(quick.label).toBe("Quick");

		indexed.length = 0;
		const patch = await request(appFor())
			.patch(`/api/recipes/${recipeId}`)
			.set("Cookie", ownerCookie)
			.send(validBody({ title: "After patch", ingredients: ["1 tsp salt"], tags: [] }));
		expect(patch.status).toBe(200);
		expect(patch.body.title).toBe("After patch");
		expect(patch.body.tags).toEqual([]);
		expect(indexed).toEqual([recipeId]);
		expect((await prisma.recipe.findUniqueOrThrow({ where: { id: recipeId } })).ownerId).toBe(ownerId);
	});

	it("cleans up a replaced image URL after the edit commits", async () => {
		const created = await prisma.recipe.create({
			data: {
				ownerId,
				title: "Photo edit",
				servings: 2,
				cookMinutes: 5,
				imageUrl: "https://cdn.example.com/old-recipe.jpg",
				steps: {
					create: [
						{ n: 1, body: "Old", imageUrl: "https://cdn.example.com/old-step.jpg" },
					],
				},
				items: { create: [{ ingredientId: saltId, qty: 1, unit: "tsp" }] },
			},
		});

		const res = await request(appFor())
			.patch(`/api/recipes/${created.id}`)
			.set("Cookie", ownerCookie)
			.send(
				validBody({
					title: "Photo edit",
					imageUrl: "https://cdn.example.com/new-recipe.jpg",
					tags: [],
				}),
			);
		expect(res.status).toBe(200);
		expect(photoCalls).toEqual([
			[
				{
					userId: ownerId,
					recipeId: created.id,
					imageUrl: "https://cdn.example.com/old-recipe.jpg",
					source: "recipe",
					imageKey: null,
				},
				{
					userId: ownerId,
					recipeId: created.id,
					imageUrl: "https://cdn.example.com/old-step.jpg",
					source: "step",
				},
			],
		]);

		photoCalls.length = 0;
		const sameImage = await request(appFor())
			.patch(`/api/recipes/${created.id}`)
			.set("Cookie", ownerCookie)
			.send(
				validBody({
					title: "Photo edit again",
					imageUrl: "https://cdn.example.com/new-recipe.jpg",
					tags: [],
				}),
			);
		expect(sameImage.status).toBe(200);
		expect(photoCalls).toEqual([]);
	});

	it("rolls back an edit and does not index or delete photos", async () => {
		const created = await prisma.recipe.create({
			data: {
				ownerId,
				title: "Stay put",
				imageUrl: "https://cdn.example.com/stay.jpg",
				servings: 2,
				cookMinutes: 5,
				steps: { create: [{ n: 1, body: "Original step" }] },
				items: { create: [{ ingredientId: onionId, qty: 1, unit: null }] },
			},
		});
		const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
		try {
			const res = await request(
				appFor({
					beforeCommit: () => {
						throw new Error("forced rollback");
					},
				}),
			)
				.put(`/api/recipes/${created.id}`)
				.set("Cookie", ownerCookie)
				.send(validBody({ title: "Changed", tags: [] }));

			expect(res.status).toBe(500);
			expect(res.body).toEqual({ ok: false, error: GENERIC_SERVER_ERROR });
			expect(JSON.stringify(res.body)).not.toContain("forced rollback");
			const row = await prisma.recipe.findUniqueOrThrow({
				where: { id: created.id },
				include: { steps: true },
			});
			expect(row.title).toBe("Stay put");
			expect(row.steps.map((step) => step.body)).toEqual(["Original step"]);
			expect(indexed).toEqual([]);
			expect(photoCalls).toEqual([]);
		} finally {
			errorSpy.mockRestore();
		}
	});

	it("does not let another user or an allowlisted user edit a recipe they do not own", async () => {
		const owned = await prisma.recipe.create({
			data: {
				ownerId,
				title: "Owner only",
				servings: 1,
				cookMinutes: 1,
				steps: { create: [{ n: 1, body: "Mine" }] },
				items: { create: [{ ingredientId: saltId, qty: 1, unit: "tsp" }] },
			},
		});
		const missing = await request(appFor())
			.put("/api/recipes/999999999")
			.set("Cookie", otherCookie)
			.send(validBody());
		const hidden = await request(appFor())
			.put(`/api/recipes/${owned.id}`)
			.set("Cookie", otherCookie)
			.send(validBody());
		expect(missing.status).toBe(404);
		expect(hidden.status).toBe(404);
		expect(hidden.body).toEqual(missing.body);
		expect(hidden.body).toEqual({ error: RECIPE_NOT_FOUND_ERROR });
		expect(JSON.stringify(hidden.body)).not.toContain("Owner only");

		const hiddenInvalid = await request(appFor())
			.patch(`/api/recipes/${owned.id}`)
			.set("Cookie", otherCookie)
			.send({ title: "" });
		expect(hiddenInvalid.status).toBe(404);
		expect(hiddenInvalid.body).toEqual({ error: RECIPE_NOT_FOUND_ERROR });

		const builtinHidden = await request(appFor())
			.put(`/api/recipes/${builtinId}`)
			.set("Cookie", ownerCookie)
			.send(validBody());
		expect(builtinHidden.status).toBe(404);

		const builtinVisible = await request(appFor())
			.patch(`/api/recipes/${builtinId}`)
			.set("Cookie", allowCookie)
			.send(validBody({ title: "Hijacked stew" }));
		expect(builtinVisible.status).toBe(403);
		expect(builtinVisible.body).toEqual({ error: RECIPE_OWNER_ONLY_ERROR });

		expect((await prisma.recipe.findUniqueOrThrow({ where: { id: builtinId } })).title).toBe(
			"Built-in stew",
		);
		expect((await prisma.recipe.findUniqueOrThrow({ where: { id: owned.id } })).title).toBe(
			"Owner only",
		);
		expect((await prisma.recipe.findUniqueOrThrow({ where: { id: otherRecipeId } })).title).toBe(
			"Someone else's supper",
		);
		expect(indexed).toEqual([]);
	});

	it("rejects an invalid recipe id", async () => {
		for (const id of ["nope", "0", "-3", "1.5"]) {
			const put = await request(appFor())
				.put(`/api/recipes/${id}`)
				.set("Cookie", ownerCookie)
				.send(validBody());
			const del = await request(appFor())
				.delete(`/api/recipes/${id}`)
				.set("Cookie", ownerCookie);
			expect(put.status).toBe(400);
			expect(del.status).toBe(400);
			expect(put.body).toEqual({ error: "Invalid recipe ID" });
		}
	});

	async function seedDeletableRecipe() {
		const recipe = await prisma.recipe.create({
			data: {
				ownerId,
				title: "Delete me",
				imageUrl: "https://cdn.example.com/delete-recipe.jpg",
				servings: 2,
				cookMinutes: 20,
				steps: {
					create: [
						{ n: 1, body: "Chop", imageUrl: "https://cdn.example.com/delete-step.jpg" },
						{ n: 2, body: "Cook", imageUrl: null },
					],
				},
				items: {
					create: [
						{ ingredientId: onionId, qty: 1, unit: null },
						{ ingredientId: saltId, qty: 1, unit: "tsp" },
					],
				},
				tags: { create: [{ tagId: quickTagId }] },
			},
		});
		await prisma.orderHistory.create({
			data: { recipeId: recipe.id, orderedOn: new Date("2026-03-01T00:00:00.000Z") },
		});
		await prisma.favourite.createMany({
			data: [
				{ userId: ownerId, recipeId: recipe.id },
				{ userId: otherId, recipeId: recipe.id },
			],
		});
		const namedPlan = await prisma.plan.create({
			data: {
				ownerId,
				startsOn: new Date("2026-06-01T00:00:00.000Z"),
				notes: "Tuesday supper",
				items: {
					create: [
						{ recipeId: recipe.id, dayIndex: 0, portions: 2 },
						{ recipeId: builtinId, dayIndex: 1, portions: null },
					],
				},
			},
		});
		const unnamedPlan = await prisma.plan.create({
			data: {
				ownerId,
				startsOn: new Date("2026-06-08T00:00:00.000Z"),
				notes: null,
				items: { create: [{ recipeId: recipe.id, dayIndex: 0 }] },
			},
		});
		const otherPlan = await prisma.plan.create({
			data: {
				ownerId: otherId,
				startsOn: new Date("2026-07-01T00:00:00.000Z"),
				notes: "secret-other-plan",
				items: { create: [{ recipeId: recipe.id, dayIndex: 3, portions: 4 }] },
			},
		});
		const keptRecipe = await prisma.recipe.create({
			data: {
				ownerId,
				title: "Keep me",
				servings: 1,
				cookMinutes: 1,
				steps: { create: [{ n: 1, body: "Leave this" }] },
				items: { create: [{ ingredientId: spaghettiId, qty: 100, unit: "g" }] },
			},
		});
		return { recipe, namedPlan, unnamedPlan, otherPlan, keptRecipe };
	}

	it("lists the owner's plans and deletes nothing until deletion is confirmed", async () => {
		const { recipe, namedPlan, unnamedPlan, otherPlan } = await seedDeletableRecipe();
		const res = await request(appFor())
			.delete(`/api/recipes/${recipe.id}`)
			.set("Cookie", ownerCookie)
			.send({});

		expect(res.status).toBe(409);
		expect(res.body.error).toBe(RECIPE_IN_PLANS_ERROR);
		expect(res.body.plans).toEqual([
			{ id: namedPlan.id, name: "Tuesday supper" },
			{ id: unnamedPlan.id, name: "Plan starting 2026-06-08" },
		]);
		expect(JSON.stringify(res.body)).not.toContain("secret-other-plan");
		expect(JSON.stringify(res.body)).not.toContain(String(otherPlan.id));
		expect(await prisma.recipe.findUnique({ where: { id: recipe.id } })).not.toBeNull();
		expect(
			await prisma.planItem.count({ where: { recipeId: recipe.id, planId: namedPlan.id } }),
		).toBe(1);
		expect(indexed).toEqual([]);
		expect(removedFromSearch).toEqual([]);
		expect(photoCalls).toEqual([]);

		const stringConfirm = await request(appFor())
			.delete(`/api/recipes/${recipe.id}`)
			.set("Cookie", ownerCookie)
			.send({ confirm: "true" });
		expect(stringConfirm.status).toBe(409);
		expect(await prisma.recipe.findUnique({ where: { id: recipe.id } })).not.toBeNull();
	});

	it("confirms with a JSON body, removes plan items, and cleans up after commit", async () => {
		const { recipe, namedPlan, unnamedPlan, otherPlan, keptRecipe } = await seedDeletableRecipe();
		const namesBefore = await ingredientNames();
		const res = await request(appFor())
			.delete(`/api/recipes/${recipe.id}`)
			.set("Cookie", ownerCookie)
			.send({ confirm: true });

		expect(res.status).toBe(200);
		expect(res.body).toEqual({ ok: true });
		expect(await prisma.recipe.findUnique({ where: { id: recipe.id } })).toBeNull();
		expect(await prisma.step.count({ where: { recipeId: recipe.id } })).toBe(0);
		expect(await prisma.recipeIngredient.count({ where: { recipeId: recipe.id } })).toBe(0);
		expect(await prisma.recipeTag.count({ where: { recipeId: recipe.id } })).toBe(0);
		expect(await prisma.orderHistory.count({ where: { recipeId: recipe.id } })).toBe(0);
		expect(await prisma.favourite.count({ where: { recipeId: recipe.id } })).toBe(0);
		expect(await prisma.planItem.count({ where: { recipeId: recipe.id } })).toBe(0);
		expect(await prisma.plan.findUnique({ where: { id: namedPlan.id } })).not.toBeNull();
		expect(await prisma.plan.findUnique({ where: { id: unnamedPlan.id } })).not.toBeNull();
		expect(await prisma.plan.findUnique({ where: { id: otherPlan.id } })).not.toBeNull();
		expect(
			await prisma.planItem.count({ where: { planId: namedPlan.id, recipeId: builtinId } }),
		).toBe(1);
		expect(await prisma.favourite.count({ where: { userId: otherId, recipeId: builtinId } })).toBe(1);
		expect(await prisma.recipe.findUnique({ where: { id: keptRecipe.id } })).not.toBeNull();
		expect(await prisma.recipe.findUnique({ where: { id: builtinId } })).not.toBeNull();
		expect(await prisma.tag.findUnique({ where: { id: quickTagId } })).not.toBeNull();
		expect(await ingredientNames()).toEqual(namesBefore);
		expect(photoCalls).toEqual([
			[
				{
					userId: ownerId,
					recipeId: recipe.id,
					imageUrl: "https://cdn.example.com/delete-recipe.jpg",
					source: "recipe",
					imageKey: null,
				},
				{
					userId: ownerId,
					recipeId: recipe.id,
					imageUrl: "https://cdn.example.com/delete-step.jpg",
					source: "step",
				},
			],
		]);
		expect(removedFromSearch).toEqual([[recipe.id]]);
	});

	it("confirms deletion with the confirm query when the recipe is not in a plan", async () => {
		const recipe = await prisma.recipe.create({
			data: {
				ownerId,
				title: "No plan",
				servings: 1,
				cookMinutes: 1,
				steps: { create: [{ n: 1, body: "Eat" }] },
				items: { create: [{ ingredientId: saltId, qty: 1, unit: "tsp" }] },
			},
		});
		const res = await request(appFor())
			.delete(`/api/recipes/${recipe.id}?confirm=true`)
			.set("Cookie", ownerCookie);
		expect(res.status).toBe(200);
		expect(res.body).toEqual({ ok: true });
		expect(await prisma.recipe.findUnique({ where: { id: recipe.id } })).toBeNull();
		expect(photoCalls).toEqual([[]]);
		expect(removedFromSearch).toEqual([[recipe.id]]);
	});

	it("deletes a recipe that is only on someone else's plan without asking", async () => {
		const recipe = await prisma.recipe.create({
			data: {
				ownerId,
				title: "On their plan",
				servings: 1,
				cookMinutes: 1,
				steps: { create: [{ n: 1, body: "Share" }] },
				items: { create: [{ ingredientId: onionId, qty: 1, unit: null }] },
			},
		});
		const plan = await prisma.plan.create({
			data: {
				ownerId: otherId,
				startsOn: new Date("2026-08-01T00:00:00.000Z"),
				notes: "secret-other-plan",
				items: { create: [{ recipeId: recipe.id, dayIndex: 0 }] },
			},
		});
		const res = await request(appFor()).delete(`/api/recipes/${recipe.id}`).set("Cookie", ownerCookie);
		expect(res.status).toBe(200);
		expect(JSON.stringify(res.body)).not.toContain("secret-other-plan");
		expect(await prisma.recipe.findUnique({ where: { id: recipe.id } })).toBeNull();
		expect(await prisma.planItem.count({ where: { planId: plan.id } })).toBe(0);
		expect(await prisma.plan.findUnique({ where: { id: plan.id } })).not.toBeNull();
	});

	it("rolls back deletion when the transaction fails", async () => {
		const { recipe, namedPlan } = await seedDeletableRecipe();
		const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
		try {
			const res = await request(
				appFor({
					beforeCommit: () => {
						throw new Error("forced rollback");
					},
				}),
			)
				.delete(`/api/recipes/${recipe.id}`)
				.set("Cookie", ownerCookie)
				.send({ confirm: true });

			expect(res.status).toBe(500);
			expect(res.body).toEqual({ ok: false, error: GENERIC_SERVER_ERROR });
			expect(JSON.stringify(res.body)).not.toContain("forced rollback");
			expect(await prisma.recipe.findUnique({ where: { id: recipe.id } })).not.toBeNull();
			expect(await prisma.step.count({ where: { recipeId: recipe.id } })).toBe(2);
			expect(
				await prisma.planItem.count({ where: { planId: namedPlan.id, recipeId: recipe.id } }),
			).toBe(1);
			expect(photoCalls).toEqual([]);
			expect(removedFromSearch).toEqual([]);
		} finally {
			errorSpy.mockRestore();
		}
	});

	it("still returns 200 when photo and search cleanup fail after commit", async () => {
		const events: string[] = [];
		const recipe = await prisma.recipe.create({
			data: {
				ownerId,
				title: "Cleanup fails",
				imageUrl: "https://cdn.example.com/cleanup.jpg",
				servings: 1,
				cookMinutes: 1,
				steps: { create: [{ n: 1, body: "Go" }] },
				items: { create: [{ ingredientId: saltId, qty: 1, unit: "tsp" }] },
			},
		});
		const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
		try {
			const res = await request(
				appFor({
					deleteUserPhotoFiles: async () => {
						events.push("photo");
						throw new Error("photo storage unavailable");
					},
					removeRecipesFromSearch: async () => {
						events.push("search");
						throw new Error("search unavailable");
					},
				}),
			)
				.delete(`/api/recipes/${recipe.id}`)
				.set("Cookie", ownerCookie);

			expect(res.status).toBe(200);
			expect(res.body).toEqual({ ok: true });
			expect(events).toEqual(["photo", "search"]);
			expect(await prisma.recipe.findUnique({ where: { id: recipe.id } })).toBeNull();
			expect(errorSpy).toHaveBeenCalledWith(
				`[recipe photos ${recipe.id}]`,
				expect.any(Error),
			);
			expect(errorSpy).toHaveBeenCalledWith(
				`[recipe search remove ${recipe.id}]`,
				expect.any(Error),
			);
		} finally {
			errorSpy.mockRestore();
		}
	});

	it("refuses to delete a built-in recipe or another user's recipe", async () => {
		const builtin = await request(appFor())
			.delete(`/api/recipes/${builtinId}?confirm=true`)
			.set("Cookie", allowCookie);
		expect(builtin.status).toBe(403);
		expect(builtin.body).toEqual({ error: RECIPE_OWNER_ONLY_ERROR });

		const hiddenBuiltin = await request(appFor())
			.delete(`/api/recipes/${builtinId}`)
			.set("Cookie", ownerCookie);
		expect(hiddenBuiltin.status).toBe(404);
		expect(hiddenBuiltin.body).toEqual({ error: RECIPE_NOT_FOUND_ERROR });

		const missing = await request(appFor())
			.delete("/api/recipes/999999999")
			.set("Cookie", ownerCookie);
		const hidden = await request(appFor())
			.delete(`/api/recipes/${otherRecipeId}?confirm=true`)
			.set("Cookie", ownerCookie);
		expect(hidden.status).toBe(404);
		expect(hidden.body).toEqual(missing.body);
		expect(await prisma.recipe.findUnique({ where: { id: builtinId } })).not.toBeNull();
		expect(await prisma.recipe.findUnique({ where: { id: otherRecipeId } })).not.toBeNull();
		expect(removedFromSearch).toEqual([]);
		expect(photoCalls).toEqual([]);
	});

	it("stops at 200 recipes for that user and still lets another user create", async () => {
		expect(USER_RECIPE_CAP).toBe(200);
		const capped = await prisma.user.create({
			data: { email: "capped-recipes@example.com", passwordHash },
		});
		const free = await prisma.user.create({
			data: { email: "free-recipes@example.com", passwordHash },
		});
		await prisma.recipe.createMany({
			data: Array.from({ length: USER_RECIPE_CAP }, (_, i) => ({
				ownerId: capped.id,
				title: `Capped ${i}`,
			})),
		});
		const cappedCookie = await login(capped.email);
		const freeCookie = await login(free.email);

		const blocked = await request(appFor())
			.post("/api/recipes")
			.set("Cookie", cappedCookie)
			.send(validBody({ title: "One too many" }));
		expect(blocked.status).toBe(409);
		expect(blocked.body).toEqual({ error: USER_RECIPE_CAP_ERROR });
		expect(await prisma.recipe.count({ where: { ownerId: capped.id } })).toBe(USER_RECIPE_CAP);
		expect(indexed).toEqual([]);

		const allowed = await request(appFor())
			.post("/api/recipes")
			.set("Cookie", freeCookie)
			.send(validBody({ title: "Still room", tags: [] }));
		expect(allowed.status).toBe(201);
		expect(
			(await prisma.recipe.findUniqueOrThrow({ where: { id: allowed.body.id } })).ownerId,
		).toBe(free.id);
	});

	it("accepts the 200th recipe and rejects the 201st", async () => {
		const user = await prisma.user.create({
			data: { email: "boundary-recipes@example.com", passwordHash },
		});
		await prisma.recipe.createMany({
			data: Array.from({ length: USER_RECIPE_CAP - 1 }, (_, i) => ({
				ownerId: user.id,
				title: `Boundary ${i}`,
			})),
		});
		const cookie = await login(user.email);
		const ok = await request(appFor())
			.post("/api/recipes")
			.set("Cookie", cookie)
			.send(validBody({ title: "Number 200", tags: [] }));
		expect(ok.status).toBe(201);
		expect(await prisma.recipe.count({ where: { ownerId: user.id } })).toBe(USER_RECIPE_CAP);

		const blocked = await request(appFor())
			.post("/api/recipes")
			.set("Cookie", cookie)
			.send(validBody({ title: "Number 201", tags: [] }));
		expect(blocked.status).toBe(409);
		expect(blocked.body).toEqual({ error: USER_RECIPE_CAP_ERROR });
		expect(await prisma.recipe.count({ where: { ownerId: user.id } })).toBe(USER_RECIPE_CAP);
	});

	it("rate-limits recipe writes per user", async () => {
		const first = await prisma.user.create({
			data: { email: "rate-a@example.com", passwordHash },
		});
		const second = await prisma.user.create({
			data: { email: "rate-b@example.com", passwordHash },
		});
		const cookieA = await login(first.email);
		const cookieB = await login(second.email);
		const app = appFor({ recipeWriteMax: 2 });

		const r1 = await request(app).post("/api/recipes").set("Cookie", cookieA).send(validBody({ title: "Rate 1", tags: [] }));
		const r2 = await request(app).post("/api/recipes").set("Cookie", cookieA).send(validBody({ title: "Rate 2", tags: [] }));
		const r3 = await request(app).post("/api/recipes").set("Cookie", cookieA).send(validBody({ title: "Rate 3", tags: [] }));
		const other = await request(app)
			.post("/api/recipes")
			.set("Cookie", cookieB)
			.send(validBody({ title: "Other rate", tags: [] }));

		expect(r1.status).toBe(201);
		expect(r2.status).toBe(201);
		expect(r3.status).toBe(429);
		expect(r3.body).toEqual({ error: "Too many recipe changes. Please try again later." });
		expect(r3.headers["ratelimit"]).toBeDefined();
		expect(other.status).toBe(201);

		const sharedUser = appFor({ recipeWriteMax: 2, trustProxy: 1 });
		const ip1 = await request(sharedUser)
			.post("/api/recipes")
			.set("Cookie", cookieB)
			.set("X-Forwarded-For", "203.0.113.10")
			.send(validBody({ title: "IP one", tags: [] }));
		const ip2 = await request(sharedUser)
			.post("/api/recipes")
			.set("Cookie", cookieB)
			.set("X-Forwarded-For", "203.0.113.10")
			.send(validBody({ title: "IP two", tags: [] }));
		const ip3 = await request(sharedUser)
			.post("/api/recipes")
			.set("Cookie", cookieB)
			.set("X-Forwarded-For", "203.0.113.20")
			.send(validBody({ title: "IP three", tags: [] }));
		expect(ip1.status).toBe(201);
		expect(ip2.status).toBe(201);
		expect(ip3.status).toBe(429);
	});

	it("keeps allowlisted visibility of built-in recipes and owner visibility of user recipes", async () => {
		expect(allowId).toBeGreaterThan(0);
		expect(courgetteId).toBeGreaterThan(0);
		const builtin = await request(appFor()).get(`/api/recipes/${builtinId}`).set("Cookie", allowCookie);
		expect(builtin.status).toBe(200);
		expect(builtin.body.isOwner).toBe(false);
		const hidden = await request(appFor()).get(`/api/recipes/${builtinId}`).set("Cookie", ownerCookie);
		expect(hidden.status).toBe(404);
	});
});
