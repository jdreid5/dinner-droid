import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { execFileSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import request from "supertest";
import type { PrismaClient } from "./generated/prisma/client";
import { createPrismaClient } from "./lib/prisma";
import {
	createApp,
	MAX_PLAN_RECIPES,
	PLAN_DUPLICATE_RECIPE_ERROR,
	PLAN_ITEM_NOT_FOUND_ERROR,
	PLAN_ITEM_RECIPE_ID_ERROR,
	PLAN_LAST_RECIPE_ERROR,
	PLAN_NOTES_ERROR,
	PLAN_RECIPE_LIMIT_ERROR,
	PLAN_STARTS_ON_ERROR,
	PLAN_UPDATE_EMPTY_ERROR,
	parsePlanStartsOn,
	validatePlanRecipeIdBody,
	validateUpdatePlanBody,
} from "./app";
import { COOKIE_NAME, hashPassword } from "./auth";
import { RECIPE_NOT_FOUND_ERROR } from "./lib/userRecipeWrite";

const EDIT_TEST_ENV = {
	BUILTIN_RECIPE_ALLOWLIST: "edit-owner@example.com,edit-allow@example.com",
};

const BACKEND_DIR = path.resolve(__dirname);
const PASSWORD = "correct-password-123";

describe("plan edit validators", () => {
	it("accepts a date-only startsOn and rejects invalid values", () => {
		expect(parsePlanStartsOn("2026-12-24")).toEqual({
			ok: true,
			startsOn: new Date("2026-12-24"),
		});
		for (const startsOn of ["not-a-date", "", "   ", "2026-02-30", null, true, {}, Number.NaN]) {
			expect(parsePlanStartsOn(startsOn)).toEqual({ ok: false, error: PLAN_STARTS_ON_ERROR });
		}
	});

	it("accepts startsOn and notes updates, including clearing notes", () => {
		expect(validateUpdatePlanBody({ startsOn: "2026-12-25", notes: "  " })).toEqual({
			ok: true,
			startsOn: new Date("2026-12-25"),
			notes: null,
		});
		expect(validateUpdatePlanBody({ notes: null })).toEqual({ ok: true, notes: null });
		expect(validateUpdatePlanBody({ notes: "Keep me" })).toEqual({ ok: true, notes: "Keep me" });
		expect(validateUpdatePlanBody({})).toEqual({ ok: false, error: PLAN_UPDATE_EMPTY_ERROR });
		expect(validateUpdatePlanBody({ startsOn: "nope" })).toEqual({
			ok: false,
			error: PLAN_STARTS_ON_ERROR,
		});
		expect(validateUpdatePlanBody({ notes: 4 })).toEqual({ ok: false, error: PLAN_NOTES_ERROR });
		expect(validateUpdatePlanBody([])).toEqual({ ok: false, error: "Invalid request body" });
	});

	it("requires a positive integer recipeId", () => {
		expect(validatePlanRecipeIdBody({ recipeId: 3 })).toEqual({ ok: true, recipeId: 3 });
		expect(validatePlanRecipeIdBody({ recipeId: "3" })).toEqual({ ok: true, recipeId: 3 });
		for (const body of [{}, { recipeId: 0 }, { recipeId: -1 }, { recipeId: 1.5 }, { recipeId: true }, []]) {
			expect(validatePlanRecipeIdBody(body).ok).toBe(false);
		}
		expect(validatePlanRecipeIdBody({})).toEqual({ ok: false, error: PLAN_ITEM_RECIPE_ID_ERROR });
	});
});

describe("plan edit API (SQLite integration)", () => {
	let tempDir: string;
	let prisma: PrismaClient;
	let ownerCookie: string;
	let otherCookie: string;
	let outsiderCookie: string;
	let stewId: number;
	let soupId: number;
	let saladId: number;
	let pieId: number;
	let privateId: number;
	let builtinHiddenId: number;
	let carrotId: number;
	let onionId: number;

	beforeAll(async () => {
		tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "dinner-droid-plan-edits-"));
		const dbPath = path.join(tempDir, "test.db");
		const databaseUrl = `file:${dbPath}`;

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
			data: { email: "edit-owner@example.com", name: "Plan Owner", passwordHash },
		});
		const other = await prisma.user.create({
			data: { email: "edit-other@example.com", name: "Other Person", passwordHash },
		});
		await prisma.user.create({
			data: { email: "edit-allow@example.com", name: "Allowlisted", passwordHash },
		});

		const carrot = await prisma.ingredient.create({ data: { name: "edit carrot", isPantry: false } });
		const onion = await prisma.ingredient.create({ data: { name: "edit onion", isPantry: false } });
		carrotId = carrot.id;
		onionId = onion.id;

		stewId = (
			await prisma.recipe.create({
				data: {
					title: "Edit stew",
					servings: 2,
					calories: 400,
					items: { create: [{ ingredientId: carrotId, qty: 100, unit: "g" }] },
				},
			})
		).id;
		soupId = (
			await prisma.recipe.create({
				data: {
					title: "Edit soup",
					servings: 2,
					calories: 200,
					items: { create: [{ ingredientId: onionId, qty: 2, unit: null }] },
				},
			})
		).id;
		saladId = (
			await prisma.recipe.create({
				data: {
					title: "Edit salad",
					servings: 2,
					calories: 150,
					items: { create: [{ ingredientId: onionId, qty: 4, unit: null }] },
				},
			})
		).id;
		pieId = (
			await prisma.recipe.create({
				data: {
					title: "Edit pie",
					servings: 2,
					items: { create: [{ ingredientId: carrotId, qty: 50, unit: "g" }] },
				},
			})
		).id;
		privateId = (
			await prisma.recipe.create({
				data: { title: "Secret stew", ownerId: other.id, servings: 2 },
			})
		).id;
		builtinHiddenId = stewId;

		const app = createApp({ prisma, trustProxy: false, env: EDIT_TEST_ENV });
		const login = async (email: string) => {
			const res = await request(app).post("/api/auth/login").send({ email, password: PASSWORD });
			const header = (res.headers["set-cookie"] as unknown as string[] | undefined)?.[0] ?? "";
			const pair = header.split(";")[0] ?? "";
			expect(pair).toContain(`${COOKIE_NAME}=`);
			return pair;
		};
		ownerCookie = await login("edit-owner@example.com");
		otherCookie = await login("edit-other@example.com");
		outsiderCookie = otherCookie;
	});

	afterAll(async () => {
		if (prisma) await prisma.$disconnect();
		if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
	});

	function app() {
		return createApp({ prisma, trustProxy: false, env: EDIT_TEST_ENV });
	}

	async function withPauseBetweenCheckAndWrite<T>(run: () => Promise<T>): Promise<T> {
		const pause = () => new Promise((resolve) => setTimeout(resolve, 40));
		const wrapDelegate = (delegate: {
			findMany: (...args: never[]) => Promise<unknown>;
			findUnique: (...args: never[]) => Promise<unknown>;
			count: (...args: never[]) => Promise<unknown>;
		}) => {
			const originalFindMany = delegate.findMany.bind(delegate);
			const originalFindUnique = delegate.findUnique.bind(delegate);
			const originalCount = delegate.count.bind(delegate);
			delegate.findMany = (async (...args: never[]) => {
				const result = await originalFindMany(...args);
				await pause();
				return result;
			}) as typeof delegate.findMany;
			delegate.findUnique = (async (...args: never[]) => {
				const result = await originalFindUnique(...args);
				await pause();
				return result;
			}) as typeof delegate.findUnique;
			delegate.count = (async (...args: never[]) => {
				const result = await originalCount(...args);
				await pause();
				return result;
			}) as typeof delegate.count;
			return () => {
				delegate.findMany = originalFindMany;
				delegate.findUnique = originalFindUnique;
				delegate.count = originalCount;
			};
		};

		const restorePlanItem = wrapDelegate(prisma.planItem as never);
		const originalTransaction = prisma.$transaction.bind(prisma);
		prisma.$transaction = (async (arg: unknown, options?: unknown) => {
			if (typeof arg !== "function") {
				return originalTransaction(arg as never, options as never);
			}
			return originalTransaction(async (tx) => {
				wrapDelegate((tx as PrismaClient).planItem as never);
				return (arg as (tx: PrismaClient) => Promise<unknown>)(tx as unknown as PrismaClient);
			}, options as never);
		}) as typeof prisma.$transaction;

		try {
			return await run();
		} finally {
			restorePlanItem();
			prisma.$transaction = originalTransaction;
		}
	}

	async function ownerId() {
		return (await prisma.user.findUniqueOrThrow({ where: { email: "edit-owner@example.com" } })).id;
	}

	async function createOwnedPlan(
		items: Array<{ recipeId: number; dayIndex: number; portions?: number | null }>,
		notes: string | null = "Weeknight",
	) {
		return prisma.plan.create({
			data: {
				ownerId: await ownerId(),
				startsOn: new Date("2026-12-20T00:00:00.000Z"),
				notes,
				items: {
					create: items.map((item) => ({
						recipeId: item.recipeId,
						dayIndex: item.dayIndex,
						portions: item.portions ?? null,
					})),
				},
			},
		});
	}

	async function storedItems(planId: number) {
		return prisma.planItem.findMany({
			where: { planId },
			orderBy: { dayIndex: "asc" },
			select: { recipeId: true, dayIndex: true, portions: true },
		});
	}

	describe("legacy plans", () => {
		it("opens a plan saved before this change without altering items, date, or notes", async () => {
			const plan = await createOwnedPlan(
				[
					{ recipeId: stewId, dayIndex: 0, portions: 6 },
					{ recipeId: soupId, dayIndex: 1, portions: null },
				],
				"Saved earlier",
			);

			const res = await request(app()).get(`/api/plans/${plan.id}`).set("Cookie", ownerCookie);
			expect(res.status).toBe(200);
			expect(res.body.startsOn).toBe("2026-12-20T00:00:00.000Z");
			expect(res.body.notes).toBe("Saved earlier");
			expect(res.body.items.map((item: { recipeId: number; portions: number | null; dayIndex: number }) => ({
				recipeId: item.recipeId,
				portions: item.portions,
				dayIndex: item.dayIndex,
			}))).toEqual([
				{ recipeId: stewId, portions: 6, dayIndex: 0 },
				{ recipeId: soupId, portions: null, dayIndex: 1 },
			]);
			expect(await storedItems(plan.id)).toEqual([
				{ recipeId: stewId, dayIndex: 0, portions: 6 },
				{ recipeId: soupId, dayIndex: 1, portions: null },
			]);
		});
	});

	describe("PATCH /api/plans/:id", () => {
		it("updates startsOn and notes, and clears notes", async () => {
			const plan = await createOwnedPlan([{ recipeId: stewId, dayIndex: 0, portions: 4 }]);
			const updated = await request(app())
				.patch(`/api/plans/${plan.id}`)
				.set("Cookie", ownerCookie)
				.send({ startsOn: "2026-12-28", notes: "Sunday roast" });
			expect(updated.status).toBe(200);
			expect(updated.body.startsOn).toBe("2026-12-28T00:00:00.000Z");
			expect(updated.body.notes).toBe("Sunday roast");
			expect(updated.body.items[0].portions).toBe(4);

			const cleared = await request(app())
				.patch(`/api/plans/${plan.id}`)
				.set("Cookie", ownerCookie)
				.send({ notes: null });
			expect(cleared.status).toBe(200);
			expect(cleared.body.notes).toBeNull();
			expect(cleared.body.startsOn).toBe("2026-12-28T00:00:00.000Z");

			const blank = await request(app())
				.patch(`/api/plans/${plan.id}`)
				.set("Cookie", ownerCookie)
				.send({ notes: "   " });
			expect(blank.status).toBe(200);
			expect(blank.body.notes).toBeNull();
		});

		it("returns 401 when signed out and 403 for another user's plan", async () => {
			const plan = await createOwnedPlan([{ recipeId: stewId, dayIndex: 0 }]);
			const signedOut = await request(app())
				.patch(`/api/plans/${plan.id}`)
				.send({ notes: "Nope" });
			expect(signedOut.status).toBe(401);
			expect(signedOut.body).toEqual({ error: "Authentication required" });

			const forbidden = await request(app())
				.patch(`/api/plans/${plan.id}`)
				.set("Cookie", otherCookie)
				.send({ notes: "Nope" });
			expect(forbidden.status).toBe(403);
			expect(forbidden.body).toEqual({ error: "Forbidden" });
			expect((await prisma.plan.findUniqueOrThrow({ where: { id: plan.id } })).notes).toBe("Weeknight");
		});

		it("rejects an invalid start date with a clear message and leaves the plan unchanged", async () => {
			const plan = await createOwnedPlan([{ recipeId: stewId, dayIndex: 0 }]);
			for (const startsOn of ["not-a-date", "", "   ", "2026-02-30", null, true]) {
				const res = await request(app())
					.patch(`/api/plans/${plan.id}`)
					.set("Cookie", ownerCookie)
					.send({ startsOn });
				expect(res.status).toBe(400);
				expect(res.body).toEqual({ error: PLAN_STARTS_ON_ERROR });
			}
			const stored = await prisma.plan.findUniqueOrThrow({ where: { id: plan.id } });
			expect(stored.startsOn.toISOString()).toBe("2026-12-20T00:00:00.000Z");
		});

		it("returns 400 for invalid ids, bodies, and notes", async () => {
			const plan = await createOwnedPlan([{ recipeId: stewId, dayIndex: 0 }]);
			expect((await request(app()).patch("/api/plans/abc").set("Cookie", ownerCookie).send({ notes: "x" })).status).toBe(400);
			expect(
				(await request(app()).patch(`/api/plans/${plan.id}`).set("Cookie", ownerCookie).send([])).body,
			).toEqual({ error: "Invalid request body" });
			expect(
				(await request(app()).patch(`/api/plans/${plan.id}`).set("Cookie", ownerCookie).send({})).body,
			).toEqual({ error: PLAN_UPDATE_EMPTY_ERROR });
			expect(
				(await request(app()).patch(`/api/plans/${plan.id}`).set("Cookie", ownerCookie).send({ notes: 9 })).body,
			).toEqual({ error: PLAN_NOTES_ERROR });
		});
	});

	describe("POST /api/plans/:id/items", () => {
		it("adds a visible recipe at the end and keeps existing portion overrides", async () => {
			const plan = await createOwnedPlan([
				{ recipeId: stewId, dayIndex: 0, portions: 5 },
				{ recipeId: soupId, dayIndex: 1, portions: null },
			]);
			const res = await request(app())
				.post(`/api/plans/${plan.id}/items`)
				.set("Cookie", ownerCookie)
				.send({ recipeId: saladId });
			expect(res.status).toBe(200);
			expect(res.body.items.map((item: { recipeId: number }) => item.recipeId)).toEqual([
				stewId,
				soupId,
				saladId,
			]);
			expect(await storedItems(plan.id)).toEqual([
				{ recipeId: stewId, dayIndex: 0, portions: 5 },
				{ recipeId: soupId, dayIndex: 1, portions: null },
				{ recipeId: saladId, dayIndex: 2, portions: null },
			]);
			expect(res.body.nutritionSummary.includedRecipeCount).toBe(3);
		});

		it("returns 401 signed out and 403 for another user's plan", async () => {
			const plan = await createOwnedPlan([{ recipeId: stewId, dayIndex: 0 }]);
			expect(
				(await request(app()).post(`/api/plans/${plan.id}/items`).send({ recipeId: soupId })).status,
			).toBe(401);
			const forbidden = await request(app())
				.post(`/api/plans/${plan.id}/items`)
				.set("Cookie", otherCookie)
				.send({ recipeId: soupId });
			expect(forbidden.status).toBe(403);
			expect(await storedItems(plan.id)).toHaveLength(1);
		});

		it("hides another user's private recipe and a missing id with the same 404", async () => {
			const plan = await createOwnedPlan([{ recipeId: stewId, dayIndex: 0 }]);
			const hidden = await request(app())
				.post(`/api/plans/${plan.id}/items`)
				.set("Cookie", ownerCookie)
				.send({ recipeId: privateId });
			const missing = await request(app())
				.post(`/api/plans/${plan.id}/items`)
				.set("Cookie", ownerCookie)
				.send({ recipeId: 999999 });
			expect(hidden.status).toBe(404);
			expect(hidden.body).toEqual(missing.body);
			expect(hidden.body).toEqual({ error: RECIPE_NOT_FOUND_ERROR });
			expect(JSON.stringify(hidden.body)).not.toContain("Secret");
			expect(await storedItems(plan.id)).toHaveLength(1);
		});

		it("hides a built-in recipe from an account that cannot see built-in recipes", async () => {
			const otherPlan = await prisma.plan.create({
				data: {
					ownerId: (await prisma.user.findUniqueOrThrow({ where: { email: "edit-other@example.com" } })).id,
					startsOn: new Date("2026-12-20T00:00:00.000Z"),
					items: { create: [{ recipeId: privateId, dayIndex: 0 }] },
				},
			});
			const hidden = await request(app())
				.post(`/api/plans/${otherPlan.id}/items`)
				.set("Cookie", outsiderCookie)
				.send({ recipeId: builtinHiddenId });
			const missing = await request(app())
				.post(`/api/plans/${otherPlan.id}/items`)
				.set("Cookie", outsiderCookie)
				.send({ recipeId: 999999 });
			expect(hidden.status).toBe(404);
			expect(hidden.body).toEqual(missing.body);
			expect(hidden.body).toEqual({ error: RECIPE_NOT_FOUND_ERROR });
		});

		it("returns a clear duplicate error instead of inserting a second row", async () => {
			const plan = await createOwnedPlan([{ recipeId: stewId, dayIndex: 0, portions: 3 }]);
			const res = await request(app())
				.post(`/api/plans/${plan.id}/items`)
				.set("Cookie", ownerCookie)
				.send({ recipeId: stewId });
			expect(res.status).toBe(409);
			expect(res.body).toEqual({ error: PLAN_DUPLICATE_RECIPE_ERROR });
			expect(await storedItems(plan.id)).toEqual([{ recipeId: stewId, dayIndex: 0, portions: 3 }]);
		});

		it("refuses a 51st recipe", async () => {
			const extras = [];
			for (let i = 0; i < MAX_PLAN_RECIPES; i += 1) {
				extras.push(
					await prisma.recipe.create({
						data: { title: `Limit recipe ${i}`, servings: 2 },
					}),
				);
			}
			const plan = await prisma.plan.create({
				data: {
					ownerId: await ownerId(),
					startsOn: new Date("2026-12-20T00:00:00.000Z"),
					items: {
						create: extras.map((recipe, index) => ({ recipeId: recipe.id, dayIndex: index })),
					},
				},
			});
			const res = await request(app())
				.post(`/api/plans/${plan.id}/items`)
				.set("Cookie", ownerCookie)
				.send({ recipeId: pieId });
			expect(res.status).toBe(400);
			expect(res.body).toEqual({ error: PLAN_RECIPE_LIMIT_ERROR });
			expect(await prisma.planItem.count({ where: { planId: plan.id } })).toBe(MAX_PLAN_RECIPES);
		});

		it("returns 400 for invalid input", async () => {
			const plan = await createOwnedPlan([{ recipeId: stewId, dayIndex: 0 }]);
			expect(
				(await request(app()).post(`/api/plans/${plan.id}/items`).set("Cookie", ownerCookie).send({})).body,
			).toEqual({ error: PLAN_ITEM_RECIPE_ID_ERROR });
			expect(
				(await request(app()).post("/api/plans/nope/items").set("Cookie", ownerCookie).send({ recipeId: soupId })).status,
			).toBe(400);
		});

		it("lets only one of two concurrent adds succeed when the plan already has 49 recipes", async () => {
			const extra = await Promise.all(
				Array.from({ length: 49 }, (_, index) =>
					prisma.recipe.create({
						data: { title: `Limit filler ${index + 1}`, servings: 2 },
					}),
				),
			);
			const plan = await createOwnedPlan(
				extra.slice(0, 49).map((recipe, index) => ({ recipeId: recipe.id, dayIndex: index })),
			);
			const [first, second] = await withPauseBetweenCheckAndWrite(() =>
				Promise.all([
					request(app()).post(`/api/plans/${plan.id}/items`).set("Cookie", ownerCookie).send({ recipeId: stewId }),
					request(app()).post(`/api/plans/${plan.id}/items`).set("Cookie", ownerCookie).send({ recipeId: soupId }),
				]),
			);
			const statuses = [first.status, second.status].sort();
			expect(statuses).toEqual([200, 400]);
			expect([first.body.error, second.body.error]).toContain(PLAN_RECIPE_LIMIT_ERROR);
			expect(await prisma.planItem.count({ where: { planId: plan.id } })).toBe(MAX_PLAN_RECIPES);
		});

		it("lets only one of two concurrent adds of the same recipe succeed", async () => {
			const plan = await createOwnedPlan([{ recipeId: stewId, dayIndex: 0 }]);
			const [first, second] = await withPauseBetweenCheckAndWrite(() =>
				Promise.all([
					request(app()).post(`/api/plans/${plan.id}/items`).set("Cookie", ownerCookie).send({ recipeId: soupId }),
					request(app()).post(`/api/plans/${plan.id}/items`).set("Cookie", ownerCookie).send({ recipeId: soupId }),
				]),
			);
			const statuses = [first.status, second.status].sort();
			expect(statuses).toEqual([200, 409]);
			expect([first.body.error, second.body.error]).toContain(PLAN_DUPLICATE_RECIPE_ERROR);
			expect(await storedItems(plan.id)).toEqual([
				{ recipeId: stewId, dayIndex: 0, portions: null },
				{ recipeId: soupId, dayIndex: 1, portions: null },
			]);
		});
	});

	describe("DELETE /api/plans/:id/items/:recipeId", () => {
		it("removes a recipe and keeps the others' portions, day, and order", async () => {
			const plan = await createOwnedPlan([
				{ recipeId: stewId, dayIndex: 0, portions: 7 },
				{ recipeId: soupId, dayIndex: 1, portions: 2 },
				{ recipeId: saladId, dayIndex: 2, portions: null },
			]);
			const res = await request(app())
				.delete(`/api/plans/${plan.id}/items/${soupId}`)
				.set("Cookie", ownerCookie);
			expect(res.status).toBe(200);
			expect(res.body.items.map((item: { recipeId: number }) => item.recipeId)).toEqual([stewId, saladId]);
			expect(await storedItems(plan.id)).toEqual([
				{ recipeId: stewId, dayIndex: 0, portions: 7 },
				{ recipeId: saladId, dayIndex: 2, portions: null },
			]);
		});

		it("refuses to remove the last recipe and points to deleting the plan", async () => {
			const plan = await createOwnedPlan([{ recipeId: stewId, dayIndex: 0, portions: 4 }]);
			const res = await request(app())
				.delete(`/api/plans/${plan.id}/items/${stewId}`)
				.set("Cookie", ownerCookie);
			expect(res.status).toBe(400);
			expect(res.body).toEqual({ error: PLAN_LAST_RECIPE_ERROR });
			expect(res.body.error).toMatch(/Delete the plan instead/);
			expect(await storedItems(plan.id)).toEqual([{ recipeId: stewId, dayIndex: 0, portions: 4 }]);
		});

		it("returns 401 signed out, 403 for another user, and 404 for a missing item", async () => {
			const plan = await createOwnedPlan([
				{ recipeId: stewId, dayIndex: 0 },
				{ recipeId: soupId, dayIndex: 1 },
			]);
			expect((await request(app()).delete(`/api/plans/${plan.id}/items/${soupId}`)).status).toBe(401);
			expect(
				(
					await request(app())
						.delete(`/api/plans/${plan.id}/items/${soupId}`)
						.set("Cookie", otherCookie)
				).status,
			).toBe(403);
			const missing = await request(app())
				.delete(`/api/plans/${plan.id}/items/${saladId}`)
				.set("Cookie", ownerCookie);
			expect(missing.status).toBe(404);
			expect(missing.body).toEqual({ error: PLAN_ITEM_NOT_FOUND_ERROR });
			expect(await storedItems(plan.id)).toHaveLength(2);
		});

		it("returns 400 for invalid ids", async () => {
			const plan = await createOwnedPlan([
				{ recipeId: stewId, dayIndex: 0 },
				{ recipeId: soupId, dayIndex: 1 },
			]);
			expect(
				(await request(app()).delete(`/api/plans/${plan.id}/items/nope`).set("Cookie", ownerCookie)).status,
			).toBe(400);
		});

		it("keeps one recipe when two different recipes are removed from a two-recipe plan at once", async () => {
			const plan = await createOwnedPlan([
				{ recipeId: stewId, dayIndex: 0 },
				{ recipeId: soupId, dayIndex: 1 },
			]);
			const [first, second] = await withPauseBetweenCheckAndWrite(() =>
				Promise.all([
					request(app()).delete(`/api/plans/${plan.id}/items/${stewId}`).set("Cookie", ownerCookie),
					request(app()).delete(`/api/plans/${plan.id}/items/${soupId}`).set("Cookie", ownerCookie),
				]),
			);
			const statuses = [first.status, second.status].sort();
			expect(statuses).toEqual([200, 400]);
			expect([first.body.error, second.body.error]).toContain(PLAN_LAST_RECIPE_ERROR);
			expect(await prisma.planItem.count({ where: { planId: plan.id } })).toBe(1);
		});

		it("returns 200 and 404 when the same recipe is removed twice at once", async () => {
			const plan = await createOwnedPlan([
				{ recipeId: stewId, dayIndex: 0 },
				{ recipeId: soupId, dayIndex: 1 },
			]);
			const [first, second] = await withPauseBetweenCheckAndWrite(() =>
				Promise.all([
					request(app()).delete(`/api/plans/${plan.id}/items/${soupId}`).set("Cookie", ownerCookie),
					request(app()).delete(`/api/plans/${plan.id}/items/${soupId}`).set("Cookie", ownerCookie),
				]),
			);
			const statuses = [first.status, second.status].sort();
			expect(statuses).toEqual([200, 404]);
			expect(statuses).not.toContain(500);
			expect(await storedItems(plan.id)).toEqual([{ recipeId: stewId, dayIndex: 0, portions: null }]);
		});
	});

	describe("POST /api/plans/:id/items/:recipeId/swap", () => {
		it("replaces a recipe in place, keeps day and order, and clears the portion override", async () => {
			const plan = await createOwnedPlan([
				{ recipeId: stewId, dayIndex: 0, portions: 8 },
				{ recipeId: soupId, dayIndex: 1, portions: 3 },
				{ recipeId: saladId, dayIndex: 2, portions: null },
			]);
			const res = await request(app())
				.post(`/api/plans/${plan.id}/items/${soupId}/swap`)
				.set("Cookie", ownerCookie)
				.send({ recipeId: pieId });
			expect(res.status).toBe(200);
			expect(res.body.items.map((item: { recipeId: number; dayIndex: number; portions: number | null }) => ({
				recipeId: item.recipeId,
				dayIndex: item.dayIndex,
				portions: item.portions,
			}))).toEqual([
				{ recipeId: stewId, dayIndex: 0, portions: 8 },
				{ recipeId: pieId, dayIndex: 1, portions: null },
				{ recipeId: saladId, dayIndex: 2, portions: null },
			]);
			expect(await storedItems(plan.id)).toEqual([
				{ recipeId: stewId, dayIndex: 0, portions: 8 },
				{ recipeId: pieId, dayIndex: 1, portions: null },
				{ recipeId: saladId, dayIndex: 2, portions: null },
			]);
		});

		it("keeps the original recipe when the swap cannot complete", async () => {
			const plan = await createOwnedPlan([
				{ recipeId: stewId, dayIndex: 0, portions: 6 },
				{ recipeId: soupId, dayIndex: 1, portions: 2 },
			]);

			const hidden = await request(app())
				.post(`/api/plans/${plan.id}/items/${soupId}/swap`)
				.set("Cookie", ownerCookie)
				.send({ recipeId: privateId });
			expect(hidden.status).toBe(404);
			expect(hidden.body).toEqual({ error: RECIPE_NOT_FOUND_ERROR });

			const duplicate = await request(app())
				.post(`/api/plans/${plan.id}/items/${soupId}/swap`)
				.set("Cookie", ownerCookie)
				.send({ recipeId: stewId });
			expect(duplicate.status).toBe(409);
			expect(duplicate.body).toEqual({ error: PLAN_DUPLICATE_RECIPE_ERROR });

			const invalid = await request(app())
				.post(`/api/plans/${plan.id}/items/${soupId}/swap`)
				.set("Cookie", ownerCookie)
				.send({ recipeId: "nope" });
			expect(invalid.status).toBe(400);

			expect(await storedItems(plan.id)).toEqual([
				{ recipeId: stewId, dayIndex: 0, portions: 6 },
				{ recipeId: soupId, dayIndex: 1, portions: 2 },
			]);
		});

		it("keeps the original recipe when the swap fails after the delete", async () => {
			const plan = await createOwnedPlan([
				{ recipeId: stewId, dayIndex: 0, portions: 6 },
				{ recipeId: soupId, dayIndex: 1, portions: 2 },
			]);
			const originalTransaction = prisma.$transaction.bind(prisma);
			const spy = vi.spyOn(prisma, "$transaction").mockImplementation((async (
				fn: (tx: PrismaClient) => Promise<unknown>,
				options?: unknown,
			) => {
				return originalTransaction(async (tx) => {
					const planItem = tx.planItem as { create: typeof prisma.planItem.create };
					planItem.create = (async () => {
						throw new Error("swap create failed");
					}) as typeof prisma.planItem.create;
					return fn(tx as unknown as PrismaClient);
				}, options as never);
			}) as typeof prisma.$transaction);
			try {
				const res = await request(app())
					.post(`/api/plans/${plan.id}/items/${soupId}/swap`)
					.set("Cookie", ownerCookie)
					.send({ recipeId: saladId });
				expect(res.status).toBe(500);
				expect(await storedItems(plan.id)).toEqual([
					{ recipeId: stewId, dayIndex: 0, portions: 6 },
					{ recipeId: soupId, dayIndex: 1, portions: 2 },
				]);
			} finally {
				spy.mockRestore();
			}
		});

		it("returns 401 signed out and 403 for another user's plan", async () => {
			const plan = await createOwnedPlan([
				{ recipeId: stewId, dayIndex: 0 },
				{ recipeId: soupId, dayIndex: 1 },
			]);
			expect(
				(
					await request(app())
						.post(`/api/plans/${plan.id}/items/${soupId}/swap`)
						.send({ recipeId: saladId })
				).status,
			).toBe(401);
			expect(
				(
					await request(app())
						.post(`/api/plans/${plan.id}/items/${soupId}/swap`)
						.set("Cookie", otherCookie)
						.send({ recipeId: saladId })
				).status,
			).toBe(403);
			expect(await storedItems(plan.id)).toEqual([
				{ recipeId: stewId, dayIndex: 0, portions: null },
				{ recipeId: soupId, dayIndex: 1, portions: null },
			]);
		});
	});

	describe("shopping list after an edit", () => {
		it("matches the new set of recipes after add, swap, and remove", async () => {
			const plan = await createOwnedPlan([
				{ recipeId: stewId, dayIndex: 0, portions: 2 },
				{ recipeId: soupId, dayIndex: 1, portions: 2 },
			]);
			const list = async () =>
				request(app()).get(`/api/plans/${plan.id}/shopping-list?portions=2`).set("Cookie", ownerCookie);

			const added = await request(app())
				.post(`/api/plans/${plan.id}/items`)
				.set("Cookie", ownerCookie)
				.send({ recipeId: saladId });
			expect(added.status).toBe(200);
			const afterAdd = await list();
			expect(afterAdd.body.items).toEqual(
				expect.arrayContaining([
					expect.objectContaining({ name: "edit carrot", qty: 100, unit: "g" }),
					expect.objectContaining({ name: "edit onion", qty: 6 }),
				]),
			);

			const swapped = await request(app())
				.post(`/api/plans/${plan.id}/items/${soupId}/swap`)
				.set("Cookie", ownerCookie)
				.send({ recipeId: pieId });
			expect(swapped.status).toBe(200);
			const afterSwap = await list();
			expect(afterSwap.body.items).toEqual(
				expect.arrayContaining([
					expect.objectContaining({ name: "edit carrot", qty: 150, unit: "g" }),
					expect.objectContaining({ name: "edit onion", qty: 4 }),
				]),
			);

			const removed = await request(app())
				.delete(`/api/plans/${plan.id}/items/${saladId}`)
				.set("Cookie", ownerCookie);
			expect(removed.status).toBe(200);
			const afterRemove = await list();
			expect(afterRemove.body.items).toEqual(
				expect.arrayContaining([
					expect.objectContaining({ name: "edit carrot", qty: 150, unit: "g" }),
				]),
			);
			expect(afterRemove.body.items.find((item: { name: string }) => item.name === "edit onion")).toBeUndefined();

			const fetched = await request(app()).get(`/api/plans/${plan.id}`).set("Cookie", ownerCookie);
			expect(fetched.body.items.map((item: { recipeId: number }) => item.recipeId)).toEqual([stewId, pieId]);
			expect(fetched.body.nutritionSummary).toBeDefined();
		});
	});
});
