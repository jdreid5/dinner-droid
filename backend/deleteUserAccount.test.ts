import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { execFileSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import request from "supertest";
import type { PrismaClient } from "./generated/prisma/client";
import { createPrismaClient } from "./lib/prisma";
import { createApp, GENERIC_SERVER_ERROR, type AccountDeletionOptions } from "./app";
import { COOKIE_NAME, hashPassword } from "./auth";
import {
	ACCOUNT_DELETION_CONFIRMATION,
	ACCOUNT_DELETION_CONFIRMATION_ERROR,
	parseAccountDeletionConfirmation,
} from "./lib/deleteUserAccount";
import { deleteUserPhotoFiles, type UserPhotoFileRef } from "./lib/deleteUserPhotos";

const BACKEND_DIR = path.resolve(__dirname);
const PASSWORD = "correct-password-123";
const KEEPER_EMAIL = "keep-me@example.com";
const TEST_ENV = {
	NODE_ENV: "test",
	BUILTIN_RECIPE_ALLOWLIST: KEEPER_EMAIL,
};

describe("account deletion confirmation", () => {
	it("accepts only the exact DELETE confirmation", () => {
		expect(parseAccountDeletionConfirmation({ confirm: ACCOUNT_DELETION_CONFIRMATION })).toEqual({
			ok: true,
		});
		for (const body of [
			undefined,
			null,
			"DELETE",
			["DELETE"],
			{},
			{ confirm: "delete" },
			{ confirm: "DELETE " },
			{ confirm: " DELETE" },
			{ confirm: true },
			{ confirm: null },
			{ confirm: ["DELETE"] },
		]) {
			expect(parseAccountDeletionConfirmation(body)).toEqual({
				ok: false,
				error: ACCOUNT_DELETION_CONFIRMATION_ERROR,
			});
		}
	});

	it("skips photo-file deletion when object storage is not configured", async () => {
		const files: UserPhotoFileRef[] = [
			{
				userId: 1,
				recipeId: 2,
				imageUrl: "https://cdn.example.com/recipe.jpg",
				source: "recipe",
			},
		];
		await expect(deleteUserPhotoFiles(files)).resolves.toBeUndefined();
	});
});

describe("DELETE /api/account (SQLite)", () => {
	let tempDir: string;
	let prisma: PrismaClient;
	let passwordHash: string;

	let saltId: number;
	let carrotId: number;
	let sharedTagId: number;
	let tescoId: number;
	let sharedProductId: number;
	let builtinId: number;
	let otherUserId: number;
	let otherRecipeId: number;
	let otherPlanId: number;
	let nullOwnerPlanId: number;
	let keeperCookie: string;

	let labelSeq = 0;

	type Snapshot = {
		users: { id: number; email: string }[];
		sessions: { id: string; userId: number }[];
		passwordResetTokens: { id: string; userId: number }[];
		emailVerificationTokens: { id: string; userId: number; email: string }[];
		recipes: { id: number; ownerId: number | null; title: string; imageUrl: string | null }[];
		steps: { id: number; recipeId: number; n: number; body: string; imageUrl: string | null }[];
		ingredients: { id: number; name: string }[];
		recipeIngredients: { recipeId: number; ingredientId: number }[];
		orderHistory: { id: number; recipeId: number }[];
		plans: { id: number; ownerId: number | null; notes: string | null }[];
		planItems: { planId: number; recipeId: number; portions: number | null }[];
		tags: { id: number; slug: string }[];
		recipeTags: { recipeId: number; tagId: number }[];
		favourites: { userId: number; recipeId: number }[];
		retailers: { id: number; slug: string }[];
		retailerProducts: { id: number; retailerId: number; productId: string }[];
		userProductChoices: {
			userId: number;
			ingredientId: number;
			retailerId: number;
			retailerProductId: number | null;
			label: string | null;
		}[];
	};

	type Subject = {
		label: string;
		userId: number;
		email: string;
		cookie: string;
		recipeIds: number[];
		planIds: number[];
		exclusiveIngredientId: number;
		exclusiveTagId: number;
		exclusiveProductId: number;
	};

	function appFor(hooks: AccountDeletionOptions = {}) {
		return createApp({
			prisma,
			trustProxy: false,
			env: TEST_ENV,
			authRateLimit: { loginMax: 1000, signupMax: 1000 },
			accountDeletion: {
				removeRecipesFromSearch: async () => {},
				...hooks,
			},
		});
	}

	function extractCookie(res: request.Response): string {
		const header = (res.headers["set-cookie"] as unknown as string[] | undefined)?.[0] ?? "";
		const pair = header.split(";")[0] ?? "";
		expect(pair).toContain(`${COOKIE_NAME}=`);
		return pair;
	}

	function setCookieHeader(res: request.Response): string {
		const raw = res.headers["set-cookie"];
		if (!raw) return "";
		return Array.isArray(raw) ? raw.join("\n") : String(raw);
	}

	async function snapshot(): Promise<Snapshot> {
		const [
			users,
			sessions,
			passwordResetTokens,
			emailVerificationTokens,
			recipes,
			steps,
			ingredients,
			recipeIngredients,
			orderHistory,
			plans,
			planItems,
			tags,
			recipeTags,
			favourites,
			retailers,
			retailerProducts,
			userProductChoices,
		] = await Promise.all([
			prisma.user.findMany({ orderBy: { id: "asc" }, select: { id: true, email: true } }),
			prisma.session.findMany({ orderBy: { id: "asc" }, select: { id: true, userId: true } }),
			prisma.passwordResetToken.findMany({
				orderBy: { id: "asc" },
				select: { id: true, userId: true },
			}),
			prisma.emailVerificationToken.findMany({
				orderBy: { id: "asc" },
				select: { id: true, userId: true, email: true },
			}),
			prisma.recipe.findMany({
				orderBy: { id: "asc" },
				select: { id: true, ownerId: true, title: true, imageUrl: true },
			}),
			prisma.step.findMany({
				orderBy: { id: "asc" },
				select: { id: true, recipeId: true, n: true, body: true, imageUrl: true },
			}),
			prisma.ingredient.findMany({ orderBy: { id: "asc" }, select: { id: true, name: true } }),
			prisma.recipeIngredient.findMany({
				orderBy: [{ recipeId: "asc" }, { ingredientId: "asc" }],
				select: { recipeId: true, ingredientId: true },
			}),
			prisma.orderHistory.findMany({
				orderBy: { id: "asc" },
				select: { id: true, recipeId: true },
			}),
			prisma.plan.findMany({
				orderBy: { id: "asc" },
				select: { id: true, ownerId: true, notes: true },
			}),
			prisma.planItem.findMany({
				orderBy: [{ planId: "asc" }, { recipeId: "asc" }],
				select: { planId: true, recipeId: true, portions: true },
			}),
			prisma.tag.findMany({ orderBy: { id: "asc" }, select: { id: true, slug: true } }),
			prisma.recipeTag.findMany({
				orderBy: [{ recipeId: "asc" }, { tagId: "asc" }],
				select: { recipeId: true, tagId: true },
			}),
			prisma.favourite.findMany({
				orderBy: [{ userId: "asc" }, { recipeId: "asc" }],
				select: { userId: true, recipeId: true },
			}),
			prisma.retailer.findMany({ orderBy: { id: "asc" }, select: { id: true, slug: true } }),
			prisma.retailerProduct.findMany({
				orderBy: { id: "asc" },
				select: { id: true, retailerId: true, productId: true },
			}),
			prisma.userProductChoice.findMany({
				orderBy: [{ userId: "asc" }, { ingredientId: "asc" }, { retailerId: "asc" }],
				select: {
					userId: true,
					ingredientId: true,
					retailerId: true,
					retailerProductId: true,
					label: true,
				},
			}),
		]);

		return {
			users,
			sessions,
			passwordResetTokens,
			emailVerificationTokens,
			recipes,
			steps,
			ingredients,
			recipeIngredients,
			orderHistory,
			plans,
			planItems,
			tags,
			recipeTags,
			favourites,
			retailers,
			retailerProducts,
			userProductChoices,
		};
	}

	function expectSubjectErased(before: Snapshot, after: Snapshot, subject: Subject) {
		const recipeIds = new Set(subject.recipeIds);
		const planIds = new Set(subject.planIds);
		expect(after.users).toEqual(before.users.filter((row) => row.id !== subject.userId));
		expect(after.sessions).toEqual(before.sessions.filter((row) => row.userId !== subject.userId));
		expect(after.passwordResetTokens).toEqual(
			before.passwordResetTokens.filter((row) => row.userId !== subject.userId),
		);
		expect(after.emailVerificationTokens).toEqual(
			before.emailVerificationTokens.filter((row) => row.userId !== subject.userId),
		);
		expect(after.recipes).toEqual(before.recipes.filter((row) => row.ownerId !== subject.userId));
		expect(after.steps).toEqual(before.steps.filter((row) => !recipeIds.has(row.recipeId)));
		expect(after.ingredients).toEqual(before.ingredients);
		expect(after.recipeIngredients).toEqual(
			before.recipeIngredients.filter((row) => !recipeIds.has(row.recipeId)),
		);
		expect(after.orderHistory).toEqual(
			before.orderHistory.filter((row) => !recipeIds.has(row.recipeId)),
		);
		expect(after.plans).toEqual(before.plans.filter((row) => row.ownerId !== subject.userId));
		expect(after.planItems).toEqual(
			before.planItems.filter((row) => !planIds.has(row.planId) && !recipeIds.has(row.recipeId)),
		);
		expect(after.tags).toEqual(before.tags);
		expect(after.recipeTags).toEqual(
			before.recipeTags.filter((row) => !recipeIds.has(row.recipeId)),
		);
		expect(after.favourites).toEqual(
			before.favourites.filter(
				(row) => row.userId !== subject.userId && !recipeIds.has(row.recipeId),
			),
		);
		expect(after.retailers).toEqual(before.retailers);
		expect(after.retailerProducts).toEqual(before.retailerProducts);
		expect(after.userProductChoices).toEqual(
			before.userProductChoices.filter((row) => row.userId !== subject.userId),
		);
	}

	function expectSubjectWasFullySeeded(before: Snapshot, subject: Subject) {
		const recipeIds = new Set(subject.recipeIds);
		expect(before.users.some((row) => row.id === subject.userId)).toBe(true);
		expect(before.sessions.filter((row) => row.userId === subject.userId).length).toBeGreaterThanOrEqual(
			2,
		);
		expect(before.passwordResetTokens.filter((row) => row.userId === subject.userId)).toHaveLength(1);
		expect(before.emailVerificationTokens.filter((row) => row.userId === subject.userId)).toHaveLength(
			1,
		);
		expect(before.recipes.filter((row) => row.ownerId === subject.userId)).toHaveLength(
			subject.recipeIds.length,
		);
		expect(before.steps.filter((row) => recipeIds.has(row.recipeId)).length).toBeGreaterThanOrEqual(3);
		expect(
			before.recipeIngredients.filter((row) => recipeIds.has(row.recipeId)).length,
		).toBeGreaterThanOrEqual(2);
		expect(before.orderHistory.filter((row) => recipeIds.has(row.recipeId)).length).toBeGreaterThanOrEqual(
			2,
		);
		expect(before.recipeTags.filter((row) => recipeIds.has(row.recipeId)).length).toBeGreaterThanOrEqual(
			2,
		);
		expect(before.plans.filter((row) => row.ownerId === subject.userId)).toHaveLength(2);
		expect(
			before.planItems.filter((row) => subject.planIds.includes(row.planId)).length,
		).toBeGreaterThanOrEqual(3);
		expect(
			before.planItems.some((row) => row.planId === otherPlanId && recipeIds.has(row.recipeId)),
		).toBe(true);
		expect(
			before.planItems.some((row) => row.planId === nullOwnerPlanId && recipeIds.has(row.recipeId)),
		).toBe(true);
		expect(before.favourites.filter((row) => row.userId === subject.userId).length).toBeGreaterThanOrEqual(
			2,
		);
		expect(
			before.favourites.some((row) => row.userId === otherUserId && recipeIds.has(row.recipeId)),
		).toBe(true);
		expect(before.userProductChoices.filter((row) => row.userId === subject.userId)).toHaveLength(1);
		expect(before.ingredients.some((row) => row.id === subject.exclusiveIngredientId)).toBe(true);
		expect(before.tags.some((row) => row.id === subject.exclusiveTagId)).toBe(true);
		expect(before.retailerProducts.some((row) => row.id === subject.exclusiveProductId)).toBe(true);
	}

	function expectKeeperPresent(snap: Snapshot) {
		expect(snap.users.some((row) => row.id === otherUserId && row.email === KEEPER_EMAIL)).toBe(true);
		expect(snap.recipes.some((row) => row.id === builtinId && row.ownerId === null)).toBe(true);
		expect(snap.recipes.some((row) => row.id === otherRecipeId && row.ownerId === otherUserId)).toBe(
			true,
		);
		expect(snap.plans.some((row) => row.id === otherPlanId && row.ownerId === otherUserId)).toBe(true);
		expect(snap.plans.some((row) => row.id === nullOwnerPlanId && row.ownerId === null)).toBe(true);
		expect(
			snap.planItems.some((row) => row.planId === otherPlanId && row.recipeId === otherRecipeId),
		).toBe(true);
		expect(snap.planItems.some((row) => row.planId === otherPlanId && row.recipeId === builtinId)).toBe(
			true,
		);
		expect(
			snap.planItems.some((row) => row.planId === nullOwnerPlanId && row.recipeId === builtinId),
		).toBe(true);
		expect(snap.favourites.some((row) => row.userId === otherUserId && row.recipeId === builtinId)).toBe(
			true,
		);
		expect(
			snap.favourites.some((row) => row.userId === otherUserId && row.recipeId === otherRecipeId),
		).toBe(true);
		expect(snap.userProductChoices.some((row) => row.userId === otherUserId)).toBe(true);
		expect(snap.sessions.some((row) => row.userId === otherUserId)).toBe(true);
		expect(snap.passwordResetTokens.some((row) => row.userId === otherUserId)).toBe(true);
		expect(snap.emailVerificationTokens.some((row) => row.userId === otherUserId)).toBe(true);
		expect(snap.steps.some((row) => row.recipeId === builtinId)).toBe(true);
		expect(snap.steps.some((row) => row.recipeId === otherRecipeId)).toBe(true);
		expect(snap.ingredients.some((row) => row.id === saltId)).toBe(true);
		expect(snap.ingredients.some((row) => row.id === carrotId)).toBe(true);
		expect(snap.tags.some((row) => row.id === sharedTagId)).toBe(true);
		expect(snap.retailers.some((row) => row.slug === "tesco")).toBe(true);
		expect(snap.retailerProducts.some((row) => row.id === sharedProductId)).toBe(true);
		expect(snap.orderHistory.some((row) => row.recipeId === builtinId)).toBe(true);
		expect(snap.orderHistory.some((row) => row.recipeId === otherRecipeId)).toBe(true);
		expect(snap.recipeTags.some((row) => row.recipeId === builtinId && row.tagId === sharedTagId)).toBe(
			true,
		);
		expect(
			snap.recipeIngredients.some(
				(row) => row.recipeId === builtinId && row.ingredientId === saltId,
			),
		).toBe(true);
		expect(
			snap.recipeIngredients.some(
				(row) => row.recipeId === otherRecipeId && row.ingredientId === carrotId,
			),
		).toBe(true);
	}

	async function seedSubject(): Promise<Subject> {
		labelSeq += 1;
		const label = `subject-${labelSeq}`;
		const email = `${label}@example.com`;
		const user = await prisma.user.create({
			data: { email, name: null, passwordHash },
		});

		const spice = await prisma.ingredient.create({
			data: { name: `spice-${label}`, isPantry: false },
		});
		const tag = await prisma.tag.create({
			data: { slug: `tag-${label}`, label: label },
		});

		const first = await prisma.recipe.create({
			data: {
				ownerId: user.id,
				title: `Owned ${label}`,
				imageUrl: `https://cdn.example.com/${label}/recipe.jpg`,
				servings: 2,
				steps: {
					create: [
						{ n: 1, body: "Chop", imageUrl: `https://cdn.example.com/${label}/step.jpg` },
						{ n: 2, body: "Cook", imageUrl: null },
					],
				},
				items: {
					create: [
						{ ingredientId: spice.id, qty: 1, unit: "tsp" },
						{ ingredientId: saltId, qty: 1, unit: "tsp" },
					],
				},
				tags: { create: [{ tagId: tag.id }, { tagId: sharedTagId }] },
			},
		});
		const second = await prisma.recipe.create({
			data: {
				ownerId: user.id,
				title: `Second ${label}`,
				imageUrl: null,
				servings: 4,
				steps: {
					create: [
						{
							n: 1,
							body: "Simmer",
							imageUrl: `https://cdn.example.com/${label}/other-step.jpg`,
						},
					],
				},
				items: { create: [{ ingredientId: saltId, qty: 2, unit: "tsp" }] },
				tags: { create: [{ tagId: tag.id }] },
			},
		});

		await prisma.orderHistory.createMany({
			data: [
				{ recipeId: first.id, orderedOn: new Date("2026-01-01T00:00:00.000Z") },
				{ recipeId: second.id, orderedOn: new Date("2026-02-01T00:00:00.000Z") },
			],
		});

		await prisma.favourite.createMany({
			data: [
				{ userId: user.id, recipeId: first.id },
				{ userId: user.id, recipeId: builtinId },
				{ userId: otherUserId, recipeId: first.id },
			],
		});

		const filledPlan = await prisma.plan.create({
			data: {
				ownerId: user.id,
				startsOn: new Date("2026-06-01T00:00:00.000Z"),
				notes: `plan-${label}`,
				items: {
					create: [
						{ recipeId: first.id, dayIndex: 0, portions: 2 },
						{ recipeId: builtinId, dayIndex: 1, portions: null },
						{ recipeId: otherRecipeId, dayIndex: 2, portions: 4 },
					],
				},
			},
		});
		const emptyPlan = await prisma.plan.create({
			data: {
				ownerId: user.id,
				startsOn: new Date("2026-06-08T00:00:00.000Z"),
				notes: `empty-${label}`,
			},
		});

		await prisma.planItem.create({
			data: { planId: otherPlanId, recipeId: first.id, dayIndex: 2, portions: 3 },
		});
		await prisma.planItem.create({
			data: { planId: nullOwnerPlanId, recipeId: first.id, dayIndex: 1, portions: null },
		});

		const product = await prisma.retailerProduct.create({
			data: {
				retailerId: tescoId,
				productId: `sku-${label}`,
				name: `Product ${label}`,
				productUrl: `https://www.tesco.com/shop/en-GB/products/sku-${label}`,
			},
		});
		await prisma.userProductChoice.create({
			data: {
				userId: user.id,
				ingredientId: spice.id,
				retailerId: tescoId,
				retailerProductId: product.id,
				label: `choice-${label}`,
			},
		});

		await prisma.session.create({
			data: {
				userId: user.id,
				tokenHash: `extra-session-${label}`,
				expiresAt: new Date(Date.now() + 60 * 60 * 1000),
			},
		});
		await prisma.passwordResetToken.create({
			data: {
				userId: user.id,
				tokenHash: `reset-${label}`,
				expiresAt: new Date(Date.now() + 60 * 60 * 1000),
			},
		});
		await prisma.emailVerificationToken.create({
			data: {
				userId: user.id,
				email,
				tokenHash: `verify-${label}`,
				expiresAt: new Date(Date.now() + 60 * 60 * 1000),
			},
		});

		const login = await request(appFor())
			.post("/api/auth/login")
			.send({ email, password: PASSWORD });
		expect(login.status).toBe(200);

		return {
			label,
			userId: user.id,
			email,
			cookie: extractCookie(login),
			recipeIds: [first.id, second.id].sort((a, b) => a - b),
			planIds: [filledPlan.id, emptyPlan.id].sort((a, b) => a - b),
			exclusiveIngredientId: spice.id,
			exclusiveTagId: tag.id,
			exclusiveProductId: product.id,
		};
	}

	beforeAll(async () => {
		tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "dinner-droid-account-delete-"));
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

		const salt = await prisma.ingredient.create({ data: { name: "salt", isPantry: true } });
		const carrot = await prisma.ingredient.create({ data: { name: "carrot", isPantry: false } });
		saltId = salt.id;
		carrotId = carrot.id;

		const sharedTag = await prisma.tag.create({ data: { slug: "quick", label: "Quick" } });
		sharedTagId = sharedTag.id;

		const tesco = await prisma.retailer.findUniqueOrThrow({ where: { slug: "tesco" } });
		tescoId = tesco.id;
		const sharedProduct = await prisma.retailerProduct.create({
			data: {
				retailerId: tescoId,
				productId: "shared-salt",
				name: "Shared salt",
				productUrl: "https://www.tesco.com/shop/en-GB/products/shared-salt",
			},
		});
		sharedProductId = sharedProduct.id;

		const builtin = await prisma.recipe.create({
			data: {
				ownerId: null,
				title: "Built-in stew",
				imageUrl: "https://cdn.example.com/builtin/recipe.jpg",
				servings: 2,
				steps: {
					create: [
						{
							n: 1,
							body: "Built-in step",
							imageUrl: "https://cdn.example.com/builtin/step.jpg",
						},
					],
				},
				items: { create: [{ ingredientId: saltId, qty: 1, unit: "tsp" }] },
				tags: { create: [{ tagId: sharedTagId }] },
			},
		});
		builtinId = builtin.id;
		await prisma.orderHistory.create({
			data: { recipeId: builtinId, orderedOn: new Date("2026-03-01T00:00:00.000Z") },
		});

		const keeper = await prisma.user.create({
			data: { email: KEEPER_EMAIL, name: null, passwordHash },
		});
		otherUserId = keeper.id;
		const keptRecipe = await prisma.recipe.create({
			data: {
				ownerId: otherUserId,
				title: "Kept recipe",
				imageUrl: "https://cdn.example.com/kept/recipe.jpg",
				servings: 2,
				steps: {
					create: [
						{ n: 1, body: "Keep this step", imageUrl: "https://cdn.example.com/kept/step.jpg" },
					],
				},
				items: { create: [{ ingredientId: carrotId, qty: 2, unit: "pc" }] },
				tags: { create: [{ tagId: sharedTagId }] },
			},
		});
		otherRecipeId = keptRecipe.id;
		await prisma.orderHistory.create({
			data: { recipeId: otherRecipeId, orderedOn: new Date("2026-04-01T00:00:00.000Z") },
		});
		await prisma.favourite.createMany({
			data: [
				{ userId: otherUserId, recipeId: builtinId },
				{ userId: otherUserId, recipeId: otherRecipeId },
			],
		});
		const keptPlan = await prisma.plan.create({
			data: {
				ownerId: otherUserId,
				startsOn: new Date("2026-05-01T00:00:00.000Z"),
				notes: "keeper plan",
				items: {
					create: [
						{ recipeId: otherRecipeId, dayIndex: 0, portions: 2 },
						{ recipeId: builtinId, dayIndex: 1, portions: null },
					],
				},
			},
		});
		otherPlanId = keptPlan.id;
		const unownedPlan = await prisma.plan.create({
			data: {
				ownerId: null,
				startsOn: new Date("2026-05-08T00:00:00.000Z"),
				notes: "unowned plan",
				items: { create: [{ recipeId: builtinId, dayIndex: 0, portions: null }] },
			},
		});
		nullOwnerPlanId = unownedPlan.id;
		await prisma.userProductChoice.create({
			data: {
				userId: otherUserId,
				ingredientId: saltId,
				retailerId: tescoId,
				retailerProductId: sharedProductId,
				label: "keeper choice",
			},
		});
		await prisma.session.create({
			data: {
				userId: otherUserId,
				tokenHash: "keeper-extra-session",
				expiresAt: new Date(Date.now() + 60 * 60 * 1000),
			},
		});
		await prisma.passwordResetToken.create({
			data: {
				userId: otherUserId,
				tokenHash: "keeper-reset",
				expiresAt: new Date(Date.now() + 60 * 60 * 1000),
			},
		});
		await prisma.emailVerificationToken.create({
			data: {
				userId: otherUserId,
				email: KEEPER_EMAIL,
				tokenHash: "keeper-verify",
				expiresAt: new Date(Date.now() + 60 * 60 * 1000),
			},
		});

		const login = await request(appFor())
			.post("/api/auth/login")
			.send({ email: KEEPER_EMAIL, password: PASSWORD });
		expect(login.status).toBe(200);
		keeperCookie = extractCookie(login);
	});

	afterAll(async () => {
		if (prisma) await prisma.$disconnect();
		if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
	});

	it("returns 401 when the request has no session, and deletes nothing", async () => {
		const before = await snapshot();
		const res = await request(appFor())
			.delete("/api/account")
			.send({ confirm: "DELETE" });
		expect(res.status).toBe(401);
		expect(res.body).toEqual({ error: "Authentication required" });
		expect(await snapshot()).toEqual(before);
		expectKeeperPresent(before);
	});

	it("returns 401 for an unusable session cookie, and deletes nothing", async () => {
		const before = await snapshot();
		const res = await request(appFor())
			.delete("/api/account")
			.set("Cookie", `${COOKIE_NAME}=not-a-real-session`)
			.send({ confirm: "DELETE" });
		expect(res.status).toBe(401);
		expect(res.body.error).toBe("Session expired or invalid");
		expect(await snapshot()).toEqual(before);
	});

	it("returns 400 for every missing or inexact confirmation, and deletes nothing", async () => {
		const subject = await seedSubject();
		const app = appFor();
		const before = await snapshot();
		expectSubjectWasFullySeeded(before, subject);

		const bodies: unknown[] = [
			undefined,
			{},
			{ confirm: "delete" },
			{ confirm: "DELETE " },
			{ confirm: true },
			{ confirm: null },
			{ confirm: ["DELETE"] },
		];
		for (const body of bodies) {
			const req = request(app).delete("/api/account").set("Cookie", subject.cookie);
			const res = body === undefined ? await req : await req.send(body as object);
			expect(res.status).toBe(400);
			expect(res.body).toEqual({ error: ACCOUNT_DELETION_CONFIRMATION_ERROR });
		}

		const malformed = await request(app)
			.delete("/api/account")
			.set("Cookie", subject.cookie)
			.set("Content-Type", "application/json")
			.send("{");
		expect(malformed.status).toBe(400);
		expect(malformed.body).toEqual({ error: "Invalid JSON payload" });
		expect(await snapshot()).toEqual(before);

		const me = await request(app).get("/api/auth/me").set("Cookie", subject.cookie);
		expect(me.status).toBe(200);
		expect(me.body.user.email).toBe(subject.email);
	});

	it("rolls the transaction back when a later step fails, leaving every row in place", async () => {
		const subject = await seedSubject();
		const photoHook = vi.fn(async () => undefined);
		const searchHook = vi.fn(async () => undefined);
		const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
		const before = await snapshot();
		expectSubjectWasFullySeeded(before, subject);

		try {
			const res = await request(
				appFor({
					beforeCommit: () => {
						throw new Error("forced rollback");
					},
					deleteUserPhotoFiles: photoHook,
					removeRecipesFromSearch: searchHook,
				}),
			)
				.delete("/api/account")
				.set("Cookie", subject.cookie)
				.send({ confirm: "DELETE" });

			expect(res.status).toBe(500);
			expect(res.body).toEqual({ error: GENERIC_SERVER_ERROR });
			expect(JSON.stringify(res.body)).not.toContain("forced rollback");
			expect(setCookieHeader(res)).toBe("");
			expect(photoHook).not.toHaveBeenCalled();
			expect(searchHook).not.toHaveBeenCalled();
			expect(await snapshot()).toEqual(before);
			expectKeeperPresent(before);

			const me = await request(appFor()).get("/api/auth/me").set("Cookie", subject.cookie);
			expect(me.status).toBe(200);
		} finally {
			errorSpy.mockRestore();
		}
	});

	it("deletes every row the user owns, then clears the session, and leaves everyone else intact", async () => {
		const subject = await seedSubject();
		const events: string[] = [];
		const photoHook = vi.fn(async (files: UserPhotoFileRef[]) => {
			events.push("photo");
			expect(await prisma.user.findUnique({ where: { id: subject.userId } })).toBeNull();
			expect(await prisma.recipe.findMany({ where: { ownerId: subject.userId } })).toEqual([]);
			expect(await prisma.user.findUnique({ where: { id: otherUserId } })).not.toBeNull();
			expect(files.map((file) => file.imageUrl).sort()).toEqual(
				[
					`https://cdn.example.com/${subject.label}/recipe.jpg`,
					`https://cdn.example.com/${subject.label}/step.jpg`,
					`https://cdn.example.com/${subject.label}/other-step.jpg`,
				].sort(),
			);
			expect(files.every((file) => file.userId === subject.userId)).toBe(true);
			expect(files.map((file) => file.recipeId).every((id) => subject.recipeIds.includes(id))).toBe(
				true,
			);
			expect(files.some((file) => file.source === "recipe")).toBe(true);
			expect(files.some((file) => file.source === "step")).toBe(true);
			expect(files.some((file) => file.imageUrl.includes("/builtin/"))).toBe(false);
			expect(files.some((file) => file.imageUrl.includes("/kept/"))).toBe(false);
			await deleteUserPhotoFiles(files);
		});
		const searchHook = vi.fn(async (recipeIds: number[]) => {
			events.push("search");
			expect(recipeIds).toEqual(subject.recipeIds);
		});

		const before = await snapshot();
		expectSubjectWasFullySeeded(before, subject);
		const app = appFor({
			deleteUserPhotoFiles: photoHook,
			removeRecipesFromSearch: searchHook,
		});

		const res = await request(app)
			.delete("/api/account")
			.set("Cookie", subject.cookie)
			.send({ confirm: "DELETE" });

		expect(res.status).toBe(200);
		expect(res.body).toEqual({ ok: true });
		expect(setCookieHeader(res)).toContain(COOKIE_NAME);
		expect(events).toEqual(["photo", "search"]);
		expect(photoHook).toHaveBeenCalledTimes(1);
		expect(searchHook).toHaveBeenCalledTimes(1);

		const after = await snapshot();
		expectSubjectErased(before, after, subject);
		expectKeeperPresent(after);
		expect(after.ingredients.some((row) => row.id === subject.exclusiveIngredientId)).toBe(true);
		expect(after.tags.some((row) => row.id === subject.exclusiveTagId)).toBe(true);
		expect(after.retailerProducts.some((row) => row.id === subject.exclusiveProductId)).toBe(true);
		expect(after.recipes.some((row) => row.ownerId === null && row.id === builtinId)).toBe(true);
		expect(after.recipes.some((row) => row.id === subject.recipeIds[0])).toBe(false);

		const signedOut = await request(app).get("/api/auth/me").set("Cookie", subject.cookie);
		expect(signedOut.status).toBe(401);

		const retry = await request(app)
			.delete("/api/account")
			.set("Cookie", subject.cookie)
			.send({ confirm: "DELETE" });
		expect(retry.status).toBe(401);

		const keeper = await request(app).get("/api/auth/me").set("Cookie", keeperCookie);
		expect(keeper.status).toBe(200);
		expect(keeper.body.user).toMatchObject({ id: otherUserId, email: KEEPER_EMAIL });

		const builtin = await request(app).get(`/api/recipes/${builtinId}`).set("Cookie", keeperCookie);
		expect(builtin.status).toBe(200);
		expect(builtin.body.title).toBe("Built-in stew");

		const kept = await request(app).get(`/api/recipes/${otherRecipeId}`).set("Cookie", keeperCookie);
		expect(kept.status).toBe(200);
		expect(kept.body.title).toBe("Kept recipe");

		const removed = await request(app)
			.get(`/api/recipes/${subject.recipeIds[0]}`)
			.set("Cookie", keeperCookie);
		expect(removed.status).toBe(404);

		const plan = await request(app).get(`/api/plans/${otherPlanId}`).set("Cookie", keeperCookie);
		expect(plan.status).toBe(200);
		expect(plan.body.items.map((item: { recipeId: number }) => item.recipeId)).toEqual([
			otherRecipeId,
			builtinId,
		]);

		const shopping = await request(app)
			.get(`/api/plans/${otherPlanId}/shopping-list?portions=2`)
			.set("Cookie", keeperCookie);
		expect(shopping.status).toBe(200);
		expect(shopping.body.items.map((item: { name: string }) => item.name).sort()).toEqual([
			"carrot",
			"salt",
		]);

		const favourites = await request(app).get("/api/favourites").set("Cookie", keeperCookie);
		expect(favourites.status).toBe(200);
		expect(favourites.body.map((row: { title: string }) => row.title).sort()).toEqual([
			"Built-in stew",
			"Kept recipe",
		]);

		const reused = await prisma.user.create({
			data: { email: subject.email, name: null, passwordHash },
		});
		expect(reused.id).not.toBe(subject.userId);
		await prisma.user.delete({ where: { id: reused.id } });
	});

	it("still returns 200 when photo or search cleanup fails after the account is gone", async () => {
		const subject = await seedSubject();
		const searchHook = vi.fn(async () => {
			throw new Error("search unavailable");
		});
		const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
		const before = await snapshot();

		try {
			const res = await request(
				appFor({
					deleteUserPhotoFiles: async () => {
						throw new Error("photo storage unavailable");
					},
					removeRecipesFromSearch: searchHook,
				}),
			)
				.delete("/api/account")
				.set("Cookie", subject.cookie)
				.send({ confirm: "DELETE" });

			expect(res.status).toBe(200);
			expect(res.body).toEqual({ ok: true });
			expect(searchHook).toHaveBeenCalledWith(subject.recipeIds);
			expect(errorSpy).toHaveBeenCalledWith(
				"[DELETE /api/account] Failed to delete photo files",
				expect.any(Error),
			);
			expect(errorSpy).toHaveBeenCalledWith(
				"[DELETE /api/account] Failed to remove recipes from search",
				expect.any(Error),
			);
			const after = await snapshot();
			expectSubjectErased(before, after, subject);
			expectKeeperPresent(after);
		} finally {
			errorSpy.mockRestore();
		}
	});
});
