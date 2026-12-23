import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { execFileSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import request from "supertest";
import type { PrismaClient } from "./generated/prisma/client";
import { createPrismaClient } from "./lib/prisma";
import { createApp } from "./app";
import { COOKIE_NAME, hashPassword } from "./auth";
import {
	BUILTIN_RECIPE_ALLOWLIST_WARNING,
	canViewBuiltinRecipes,
	canViewRecipe,
	isRecipeOwner,
	parseBuiltinRecipeAllowlist,
	visibleRecipeWhere,
	warnIfBuiltinRecipeAllowlistClosed,
} from "./lib/recipeVisibility";
import { getTypesenseSearchClient } from "./search/typesenseClient";

vi.mock("./search/typesenseClient", () => ({
	getTypesenseSearchClient: vi.fn(),
}));

const BACKEND_DIR = path.resolve(__dirname);
const ALLOWLIST = "  Allow@Example.com , other@example.com ";
const PASSWORD = "correct-password-123";

describe("built-in recipe allowlist parsing", () => {
	it("trims entries and compares them case-insensitively", () => {
		expect(parseBuiltinRecipeAllowlist(ALLOWLIST)).toEqual(
			new Set(["allow@example.com", "other@example.com"]),
		);
	});

	it("treats a missing, blank, or comma-only value as nobody", () => {
		expect(parseBuiltinRecipeAllowlist(undefined)).toEqual(new Set());
		expect(parseBuiltinRecipeAllowlist("")).toEqual(new Set());
		expect(parseBuiltinRecipeAllowlist("   ")).toEqual(new Set());
		expect(parseBuiltinRecipeAllowlist(" , , ")).toEqual(new Set());
	});

	it("warns when the allowlist is closed and stays quiet when it has entries", () => {
		const spy = vi.spyOn(console, "warn").mockImplementation(() => {});
		try {
			warnIfBuiltinRecipeAllowlistClosed(new Set());
			warnIfBuiltinRecipeAllowlistClosed(parseBuiltinRecipeAllowlist(""));
			expect(spy.mock.calls).toEqual([
				[BUILTIN_RECIPE_ALLOWLIST_WARNING],
				[BUILTIN_RECIPE_ALLOWLIST_WARNING],
			]);
			spy.mockClear();
			warnIfBuiltinRecipeAllowlistClosed(parseBuiltinRecipeAllowlist(ALLOWLIST));
			expect(spy).not.toHaveBeenCalled();
		} finally {
			spy.mockRestore();
		}
	});

	it("logs that warning from createApp when the env var is missing, empty, or whitespace", () => {
		const spy = vi.spyOn(console, "warn").mockImplementation(() => {});
		const prisma = {} as PrismaClient;
		try {
			for (const env of [
				{ NODE_ENV: "test" },
				{ NODE_ENV: "test", BUILTIN_RECIPE_ALLOWLIST: "" },
				{ NODE_ENV: "test", BUILTIN_RECIPE_ALLOWLIST: "  ,  " },
			]) {
				createApp({ prisma, trustProxy: false, env });
			}
			expect(spy.mock.calls.map((call) => call[0])).toEqual([
				BUILTIN_RECIPE_ALLOWLIST_WARNING,
				BUILTIN_RECIPE_ALLOWLIST_WARNING,
				BUILTIN_RECIPE_ALLOWLIST_WARNING,
			]);
			expect(spy.mock.calls.some((call) => String(call[0]).includes("@"))).toBe(false);
		} finally {
			spy.mockRestore();
		}
	});
});

describe("canViewRecipe", () => {
	const allowlist = parseBuiltinRecipeAllowlist(ALLOWLIST);
	const allowlisted = { id: 1, email: "  Allow@Example.com " };
	const owner = { id: 2, email: "owner@example.com" };
	const outsider = { id: 3, email: "outsider@example.com" };
	const builtin = { ownerId: null };
	const owned = { ownerId: 2 };

	it("shows built-in recipes only to an allowlisted signed-in account", () => {
		expect(canViewBuiltinRecipes(allowlisted, allowlist)).toBe(true);
		expect(canViewRecipe(allowlisted, builtin, allowlist)).toBe(true);
		expect(canViewRecipe(owner, builtin, allowlist)).toBe(false);
		expect(canViewRecipe(outsider, builtin, allowlist)).toBe(false);
		expect(canViewRecipe(null, builtin, allowlist)).toBe(false);
		expect(canViewRecipe(allowlisted, builtin, new Set())).toBe(false);
	});

	it("shows a user recipe only to its owner, including an allowlisted owner", () => {
		expect(canViewRecipe(owner, owned, allowlist)).toBe(true);
		expect(canViewRecipe(allowlisted, owned, allowlist)).toBe(false);
		expect(canViewRecipe(outsider, owned, allowlist)).toBe(false);
		expect(canViewRecipe(null, owned, allowlist)).toBe(false);
		expect(canViewRecipe(owner, owned, new Set())).toBe(true);
		expect(isRecipeOwner(owner, owned)).toBe(true);
		expect(isRecipeOwner(allowlisted, builtin)).toBe(false);
		expect(isRecipeOwner(null, owned)).toBe(false);
	});

	it("builds a where clause that matches those rules", () => {
		expect(visibleRecipeWhere(null, allowlist)).toEqual({
			AND: [{ ownerId: null }, { NOT: { ownerId: null } }],
		});
		expect(visibleRecipeWhere(allowlisted, allowlist)).toEqual({
			OR: [{ ownerId: null }, { ownerId: allowlisted.id }],
		});
		expect(visibleRecipeWhere(owner, allowlist)).toEqual({ ownerId: owner.id });
		expect(visibleRecipeWhere(allowlisted, new Set())).toEqual({ ownerId: allowlisted.id });
	});
});

describe("recipe visibility endpoints (SQLite)", () => {
	let tempDir: string;
	let prisma: PrismaClient;
	let openApp: ReturnType<typeof createApp>;
	let closedApp: ReturnType<typeof createApp>;
	let emptyApp: ReturnType<typeof createApp>;
	let whitespaceApp: ReturnType<typeof createApp>;

	let allowId: number;
	let ownerId: number;
	let outsiderId: number;
	let allowCookie: string;
	let ownerCookie: string;
	let outsiderCookie: string;

	let builtinId: number;
	let privateId: number;
	let allowPrivateId: number;
	let carrotId: number;
	let noodleId: number;

	function extractCookie(res: request.Response): string {
		const header = (res.headers["set-cookie"] as unknown as string[] | undefined)?.[0] ?? "";
		const pair = header.split(";")[0] ?? "";
		expect(pair).toContain(`${COOKIE_NAME}=`);
		return pair;
	}

	function mockSearchHits(ids: number[]) {
		const search = vi.fn().mockResolvedValue({
			hits: ids.map((id) => ({
				document: { id: String(id), title: "indexed", ingredients: ["x"] },
			})),
		});
		const documents = vi.fn().mockReturnValue({ search });
		const collections = vi.fn().mockReturnValue({ documents });
		vi.mocked(getTypesenseSearchClient).mockReturnValue({
			collections,
		} as unknown as ReturnType<typeof getTypesenseSearchClient>);
		return search;
	}

	async function login(email: string): Promise<string> {
		const res = await request(openApp).post("/api/auth/login").send({ email, password: PASSWORD });
		expect(res.status).toBe(200);
		return extractCookie(res);
	}

	async function listedIds(app: ReturnType<typeof createApp>, cookie?: string): Promise<number[]> {
		const req = request(app).get("/api/recipes?limit=100");
		if (cookie) req.set("Cookie", cookie);
		const res = await req;
		expect(res.status).toBe(200);
		expect(Array.isArray(res.body)).toBe(true);
		return (res.body as { id: number }[]).map((recipe) => recipe.id).sort((a, b) => a - b);
	}

	beforeAll(async () => {
		tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "dinner-droid-visibility-"));
		const databaseUrl = `file:${path.join(tempDir, "test.db")}`;
		execFileSync("npx", ["prisma", "migrate", "deploy"], {
			cwd: BACKEND_DIR,
			env: { ...process.env, DATABASE_URL: databaseUrl },
			stdio: "pipe",
		});

		prisma = createPrismaClient(databaseUrl);
		await prisma.$connect();
		await prisma.$executeRawUnsafe("PRAGMA foreign_keys = ON;");

		const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
		try {
			closedApp = createApp({ prisma, trustProxy: false, env: { NODE_ENV: "test" } });
			emptyApp = createApp({
				prisma,
				trustProxy: false,
				env: { NODE_ENV: "test", BUILTIN_RECIPE_ALLOWLIST: "" },
			});
			whitespaceApp = createApp({
				prisma,
				trustProxy: false,
				env: { NODE_ENV: "test", BUILTIN_RECIPE_ALLOWLIST: " \t ,  " },
			});
			expect(warnSpy.mock.calls.map((call) => call[0])).toEqual([
				BUILTIN_RECIPE_ALLOWLIST_WARNING,
				BUILTIN_RECIPE_ALLOWLIST_WARNING,
				BUILTIN_RECIPE_ALLOWLIST_WARNING,
			]);
			const warningsBeforeOpen = warnSpy.mock.calls.length;
			openApp = createApp({
				prisma,
				trustProxy: false,
				env: { NODE_ENV: "test", BUILTIN_RECIPE_ALLOWLIST: ALLOWLIST },
			});
			expect(warnSpy.mock.calls.length).toBe(warningsBeforeOpen);
		} finally {
			warnSpy.mockRestore();
		}

		const passwordHash = await hashPassword(PASSWORD);
		const allow = await prisma.user.create({
			data: { email: "allow@example.com", passwordHash },
		});
		const owner = await prisma.user.create({
			data: { email: "owner@example.com", passwordHash },
		});
		const outsider = await prisma.user.create({
			data: { email: "outsider@example.com", passwordHash },
		});
		allowId = allow.id;
		ownerId = owner.id;
		outsiderId = outsider.id;

		const carrot = await prisma.ingredient.create({
			data: { name: "licensed carrot", isPantry: false },
		});
		const noodle = await prisma.ingredient.create({
			data: { name: "private noodle", isPantry: false },
		});
		const lettuce = await prisma.ingredient.create({
			data: { name: "allow lettuce", isPantry: false },
		});
		carrotId = carrot.id;
		noodleId = noodle.id;

		const builtin = await prisma.recipe.create({
			data: {
				title: "Licensed Stew",
				servings: 2,
				cookMinutes: 30,
				imageUrl: "https://example.com/stew.jpg",
				items: { create: [{ ingredientId: carrotId, qty: 100, unit: "g" }] },
			},
		});
		const owned = await prisma.recipe.create({
			data: {
				title: "Private Pasta",
				ownerId,
				servings: 2,
				cookMinutes: 15,
				items: { create: [{ ingredientId: noodleId, qty: 50, unit: "g" }] },
			},
		});
		const allowPrivate = await prisma.recipe.create({
			data: {
				title: "Allowlisted Salad",
				ownerId: allowId,
				servings: 2,
				items: { create: [{ ingredientId: lettuce.id, qty: 1, unit: null }] },
			},
		});
		builtinId = builtin.id;
		privateId = owned.id;
		allowPrivateId = allowPrivate.id;

		allowCookie = await login("allow@example.com");
		ownerCookie = await login("owner@example.com");
		outsiderCookie = await login("outsider@example.com");
	});

	afterAll(async () => {
		if (prisma) await prisma.$disconnect();
		if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
	});

	beforeEach(async () => {
		await prisma.favourite.deleteMany();
		await prisma.plan.deleteMany();
		mockSearchHits([privateId, builtinId, allowPrivateId]);
	});

	async function hiddenDetail(app: ReturnType<typeof createApp>, cookie: string | undefined, id: number) {
		const hiddenReq = request(app).get(`/api/recipes/${id}`);
		const missingReq = request(app).get("/api/recipes/999999999");
		if (cookie) {
			hiddenReq.set("Cookie", cookie);
			missingReq.set("Cookie", cookie);
		}
		const hidden = await hiddenReq;
		const missing = await missingReq;
		expect(hidden.status).toBe(404);
		expect(hidden.body).toEqual(missing.body);
		expect(hidden.body).toEqual({ error: "Recipe not found" });
		expect(JSON.stringify(hidden.body)).not.toContain("Licensed");
		expect(JSON.stringify(hidden.body)).not.toContain("Private");
		expect(JSON.stringify(hidden.body)).not.toContain("Salad");
	}

	describe("GET /api/recipes", () => {
		it("returns no recipes to signed-out, unknown, or expired sessions", async () => {
			expect(await listedIds(openApp)).toEqual([]);

			const garbage = await request(openApp)
				.get("/api/recipes")
				.set("Cookie", `${COOKIE_NAME}=not-a-session`);
			expect(garbage.status).toBe(200);
			expect(garbage.body).toEqual([]);

			const before = new Set(
				(await prisma.session.findMany({ where: { userId: outsiderId }, select: { id: true } })).map(
					(session) => session.id,
				),
			);
			const extra = await login("outsider@example.com");
			const created = await prisma.session.findFirst({
				where: { userId: outsiderId, id: { notIn: [...before] } },
			});
			expect(created).not.toBeNull();
			await prisma.session.update({
				where: { id: created!.id },
				data: { expiresAt: new Date(Date.now() - 60_000) },
			});
			const expired = await request(openApp).get("/api/recipes").set("Cookie", extra);
			expect(expired.status).toBe(200);
			expect(expired.body).toEqual([]);
			const stillRequired = await request(openApp).get("/api/auth/me").set("Cookie", extra);
			expect(stillRequired.status).toBe(401);
		});

		it("returns built-in recipes and the caller's own recipes to an allowlisted account", async () => {
			const ids = await listedIds(openApp, allowCookie);
			expect(ids).toEqual([builtinId, allowPrivateId].sort((a, b) => a - b));
			const res = await request(openApp).get("/api/recipes?limit=100").set("Cookie", allowCookie);
			expect(JSON.stringify(res.body)).not.toContain("Private Pasta");
			for (const recipe of res.body as Record<string, unknown>[]) {
				expect(Object.keys(recipe).sort()).toEqual(["cookMinutes", "id", "imageUrl", "title"]);
			}

			const one = await request(openApp).get("/api/recipes?limit=1").set("Cookie", allowCookie);
			expect(one.status).toBe(200);
			expect(one.body).toHaveLength(1);
			expect([builtinId, allowPrivateId]).toContain(one.body[0].id);
		});

		it("returns only the caller's own recipes when they are not allowlisted", async () => {
			expect(await listedIds(openApp, ownerCookie)).toEqual([privateId]);
			expect(await listedIds(openApp, outsiderCookie)).toEqual([]);
		});

		it("hides built-in recipes from everyone when the allowlist is missing, empty, or whitespace", async () => {
			for (const app of [closedApp, emptyApp, whitespaceApp]) {
				expect(await listedIds(app, allowCookie)).toEqual([allowPrivateId]);
				expect(await listedIds(app)).toEqual([]);
				await hiddenDetail(app, allowCookie, builtinId);
			}
		});

		it("updates lastUsedAt for a valid session without requiring login", async () => {
			const marker = new Date();
			const res = await request(openApp).get("/api/recipes").set("Cookie", allowCookie);
			expect(res.status).toBe(200);
			const session = await prisma.session.findFirst({
				where: { userId: allowId },
				orderBy: { lastUsedAt: "desc" },
			});
			expect(session?.lastUsedAt).not.toBeNull();
			expect(session!.lastUsedAt!.getTime()).toBeGreaterThanOrEqual(marker.getTime() - 1000);
		});
	});

	describe("GET /api/recipes/:id", () => {
		it("returns 404 for hidden recipes with the same body as a missing id", async () => {
			await hiddenDetail(openApp, undefined, builtinId);
			await hiddenDetail(openApp, undefined, privateId);
			await hiddenDetail(openApp, outsiderCookie, builtinId);
			await hiddenDetail(openApp, outsiderCookie, privateId);
			await hiddenDetail(openApp, outsiderCookie, allowPrivateId);
			await hiddenDetail(openApp, ownerCookie, builtinId);
			await hiddenDetail(openApp, ownerCookie, allowPrivateId);
			await hiddenDetail(openApp, allowCookie, privateId);
		});

		it("includes isOwner and omits ownerId", async () => {
			const builtin = await request(openApp).get(`/api/recipes/${builtinId}`).set("Cookie", allowCookie);
			expect(builtin.status).toBe(200);
			expect(builtin.body.title).toBe("Licensed Stew");
			expect(builtin.body.isOwner).toBe(false);
			expect(builtin.body).not.toHaveProperty("ownerId");

			const owned = await request(openApp).get(`/api/recipes/${privateId}`).set("Cookie", ownerCookie);
			expect(owned.status).toBe(200);
			expect(owned.body.title).toBe("Private Pasta");
			expect(owned.body.isOwner).toBe(true);
			expect(owned.body).not.toHaveProperty("ownerId");

			const allowOwned = await request(openApp)
				.get(`/api/recipes/${allowPrivateId}`)
				.set("Cookie", allowCookie);
			expect(allowOwned.status).toBe(200);
			expect(allowOwned.body.isOwner).toBe(true);
		});
	});

	describe("GET /api/searched-recipes", () => {
		async function search(app: ReturnType<typeof createApp>, cookie?: string) {
			const req = request(app).get("/api/searched-recipes?searchTerm=dinner");
			if (cookie) req.set("Cookie", cookie);
			const res = await req;
			expect(res.status).toBe(200);
			return (res.body as { id: number; title: string }[]).map((recipe) => recipe.id);
		}

		it("keeps Typesense rank order and drops recipes the caller cannot see", async () => {
			expect(await search(openApp, allowCookie)).toEqual([builtinId, allowPrivateId]);
			expect(await search(openApp, ownerCookie)).toEqual([privateId]);
			expect(await search(openApp, outsiderCookie)).toEqual([]);
			expect(await search(openApp)).toEqual([]);
			expect(await search(closedApp, allowCookie)).toEqual([allowPrivateId]);

			const hidden = await request(openApp)
				.get("/api/searched-recipes?searchTerm=dinner")
				.set("Cookie", outsiderCookie);
			expect(JSON.stringify(hidden.body)).not.toContain("Licensed");
			expect(JSON.stringify(hidden.body)).not.toContain("Private");
			expect(JSON.stringify(hidden.body)).not.toContain("Salad");
		});
	});

	describe("plans", () => {
		async function planError(cookie: string, recipeIds: number[]) {
			const hidden = await request(openApp).post("/api/plans").set("Cookie", cookie).send({ recipeIds });
			const missing = await request(openApp)
				.post("/api/plans")
				.set("Cookie", cookie)
				.send({ recipeIds: [999999999] });
			expect(hidden.status).toBe(400);
			expect(hidden.body).toEqual(missing.body);
			expect(hidden.body).toEqual({ error: "One or more recipeIds do not exist" });
			expect(await prisma.plan.count()).toBe(0);
		}

		it("rejects recipe ids the caller cannot see with the same error as a missing id", async () => {
			await planError(ownerCookie, [builtinId]);
			await planError(allowCookie, [privateId]);
			await planError(outsiderCookie, [builtinId, privateId, allowPrivateId]);

			const before = await prisma.plan.count();
			const mixed = await request(openApp)
				.post("/api/plans")
				.set("Cookie", allowCookie)
				.send({ recipeIds: [builtinId, privateId] });
			expect(mixed.status).toBe(400);
			expect(mixed.body).toEqual({ error: "One or more recipeIds do not exist" });
			expect(await prisma.plan.count()).toBe(before);

			const signedOut = await request(openApp).post("/api/plans").send({ recipeIds: [builtinId] });
			expect(signedOut.status).toBe(401);
		});

		it("accepts built-in ids for an allowlisted account and own ids for their owner", async () => {
			const allowPlan = await request(openApp)
				.post("/api/plans")
				.set("Cookie", allowCookie)
				.send({ recipeIds: [builtinId, allowPrivateId] });
			expect(allowPlan.status).toBe(200);
			expect(allowPlan.body.items.map((item: { recipeId: number }) => item.recipeId)).toEqual([
				builtinId,
				allowPrivateId,
			]);

			const ownerPlan = await request(openApp)
				.post("/api/plans")
				.set("Cookie", ownerCookie)
				.send({ recipeIds: [privateId] });
			expect(ownerPlan.status).toBe(200);
			expect(ownerPlan.body.items).toEqual([
				expect.objectContaining({ recipeId: privateId, title: "Private Pasta" }),
			]);
		});

		it("omits hidden recipes from existing plans and the shopping list without deleting them", async () => {
			const plan = await prisma.plan.create({
				data: {
					ownerId,
					startsOn: new Date("2026-01-01T00:00:00.000Z"),
					notes: "historical",
					items: {
						create: [
							{ recipeId: builtinId, dayIndex: 0, portions: 4 },
							{ recipeId: privateId, dayIndex: 1, portions: 3 },
						],
					},
				},
			});
			const before = await prisma.planItem.findMany({
				where: { planId: plan.id },
				orderBy: { dayIndex: "asc" },
			});

			const detail = await request(openApp).get(`/api/plans/${plan.id}`).set("Cookie", ownerCookie);
			expect(detail.status).toBe(200);
			expect(detail.body.items.map((item: { recipeId: number }) => item.recipeId)).toEqual([privateId]);
			expect(detail.body.notes).toBe("historical");

			const listed = await request(openApp).get("/api/plans").set("Cookie", ownerCookie);
			expect(listed.status).toBe(200);
			expect(listed.body.find((row: { id: number }) => row.id === plan.id).items).toEqual(detail.body.items);

			const shop = await request(openApp)
				.get(`/api/plans/${plan.id}/shopping-list?portions=2`)
				.set("Cookie", ownerCookie);
			expect(shop.status).toBe(200);
			expect(shop.body.items).toEqual([
				{
					ingredientId: noodleId,
					name: "private noodle",
					qty: 75,
					unit: "g",
					isPantry: false,
				},
			]);

			expect(
				await prisma.planItem.findMany({ where: { planId: plan.id }, orderBy: { dayIndex: "asc" } }),
			).toEqual(before);
			expect(await prisma.recipe.count()).toBe(3);

			const hiddenPatch = await request(openApp)
				.patch(`/api/plans/${plan.id}/items/${builtinId}`)
				.set("Cookie", ownerCookie)
				.send({ portions: 9 });
			expect(hiddenPatch.status).toBe(404);
			expect(hiddenPatch.body).toEqual({ error: "Plan item not found" });
			expect(
				(await prisma.planItem.findUnique({
					where: { planId_recipeId: { planId: plan.id, recipeId: builtinId } },
				}))?.portions,
			).toBe(4);

			const visiblePatch = await request(openApp)
				.patch(`/api/plans/${plan.id}/items/${privateId}`)
				.set("Cookie", ownerCookie)
				.send({ portions: 6 });
			expect(visiblePatch.status).toBe(200);
			expect(visiblePatch.body.portions).toBe(6);

			const other = await request(openApp)
				.get(`/api/plans/${plan.id}`)
				.set("Cookie", outsiderCookie);
			expect(other.status).toBe(403);

			const outsiderPlan = await prisma.plan.create({
				data: {
					ownerId: outsiderId,
					startsOn: new Date("2026-02-01T00:00:00.000Z"),
					items: {
						create: [
							{ recipeId: builtinId, dayIndex: 0 },
							{ recipeId: privateId, dayIndex: 1 },
						],
					},
				},
			});
			const outsiderDetail = await request(openApp)
				.get(`/api/plans/${outsiderPlan.id}`)
				.set("Cookie", outsiderCookie);
			expect(outsiderDetail.status).toBe(200);
			expect(outsiderDetail.body.items).toEqual([]);
			const outsiderShop = await request(openApp)
				.get(`/api/plans/${outsiderPlan.id}/shopping-list`)
				.set("Cookie", outsiderCookie);
			expect(outsiderShop.status).toBe(200);
			expect(outsiderShop.body).toEqual({ items: [], extras: [] });
			expect(await prisma.planItem.count({ where: { planId: outsiderPlan.id } })).toBe(2);

			const removed = await request(openApp).delete(`/api/plans/${plan.id}`).set("Cookie", ownerCookie);
			expect(removed.status).toBe(200);
			expect(await prisma.plan.findUnique({ where: { id: plan.id } })).toBeNull();
			expect(await prisma.recipe.findUnique({ where: { id: builtinId } })).not.toBeNull();
			expect(await prisma.recipe.findUnique({ where: { id: privateId } })).not.toBeNull();
		});

		it("still shows built-in recipes on an allowlisted account's existing plan", async () => {
			const plan = await prisma.plan.create({
				data: {
					ownerId: allowId,
					startsOn: new Date("2026-03-01T00:00:00.000Z"),
					items: { create: [{ recipeId: builtinId, dayIndex: 0, portions: 2 }] },
				},
			});
			const detail = await request(openApp).get(`/api/plans/${plan.id}`).set("Cookie", allowCookie);
			expect(detail.status).toBe(200);
			expect(detail.body.items.map((item: { recipeId: number }) => item.recipeId)).toEqual([builtinId]);
			const shop = await request(openApp)
				.get(`/api/plans/${plan.id}/shopping-list?portions=2`)
				.set("Cookie", allowCookie);
			expect(shop.body.items).toEqual([
				expect.objectContaining({ ingredientId: carrotId, name: "licensed carrot", qty: 100 }),
			]);

			const closed = await request(closedApp).get(`/api/plans/${plan.id}`).set("Cookie", allowCookie);
			expect(closed.status).toBe(200);
			expect(closed.body.items).toEqual([]);
			expect(await prisma.planItem.count({ where: { planId: plan.id } })).toBe(1);
		});
	});

	describe("favourites", () => {
		it("rejects hidden recipe ids with the same error as a missing id and does not insert a row", async () => {
			const hidden = await request(openApp)
				.post("/api/favourites")
				.set("Cookie", outsiderCookie)
				.send({ recipeId: builtinId });
			const missing = await request(openApp)
				.post("/api/favourites")
				.set("Cookie", outsiderCookie)
				.send({ recipeId: 999999999 });
			expect(hidden.status).toBe(404);
			expect(hidden.body).toEqual(missing.body);
			expect(hidden.body).toEqual({ error: "Recipe not found" });

			const other = await request(openApp)
				.post("/api/favourites")
				.set("Cookie", allowCookie)
				.send({ recipeId: privateId });
			expect(other.status).toBe(404);
			expect(other.body).toEqual({ error: "Recipe not found" });

			const ownBuiltin = await request(openApp)
				.post("/api/favourites")
				.set("Cookie", ownerCookie)
				.send({ recipeId: builtinId });
			expect(ownBuiltin.status).toBe(404);
			expect(await prisma.favourite.count()).toBe(0);

			const signedOut = await request(openApp).post("/api/favourites").send({ recipeId: builtinId });
			expect(signedOut.status).toBe(401);
		});

		it("lets the owner and an allowlisted account favourite recipes they can see", async () => {
			const owned = await request(openApp)
				.post("/api/favourites")
				.set("Cookie", ownerCookie)
				.send({ recipeId: privateId });
			expect(owned.status).toBe(201);
			expect(owned.body.title).toBe("Private Pasta");

			const builtin = await request(openApp)
				.post("/api/favourites")
				.set("Cookie", allowCookie)
				.send({ recipeId: builtinId });
			expect(builtin.status).toBe(201);
			expect(builtin.body.id).toBe(builtinId);

			const again = await request(openApp)
				.post("/api/favourites")
				.set("Cookie", allowCookie)
				.send({ recipeId: builtinId });
			expect(again.status).toBe(409);

			const status = await request(openApp)
				.get(`/api/favourites/${builtinId}`)
				.set("Cookie", allowCookie);
			expect(status.body).toEqual({ favourited: true });
			const notYet = await request(openApp)
				.get(`/api/favourites/${allowPrivateId}`)
				.set("Cookie", allowCookie);
			expect(notYet.body).toEqual({ favourited: false });
		});

		it("leaves stored favourites in place and omits recipes the caller can no longer see", async () => {
			await prisma.favourite.create({ data: { userId: ownerId, recipeId: builtinId } });
			await prisma.favourite.create({ data: { userId: ownerId, recipeId: privateId } });
			await prisma.favourite.create({ data: { userId: outsiderId, recipeId: builtinId } });
			await prisma.favourite.create({ data: { userId: outsiderId, recipeId: privateId } });
			const before = await prisma.favourite.count();

			const ownerList = await request(openApp).get("/api/favourites").set("Cookie", ownerCookie);
			expect(ownerList.status).toBe(200);
			expect(ownerList.body.map((fav: { id: number }) => fav.id)).toEqual([privateId]);
			expect(JSON.stringify(ownerList.body)).not.toContain("Licensed");

			const outsiderList = await request(openApp).get("/api/favourites").set("Cookie", outsiderCookie);
			expect(outsiderList.status).toBe(200);
			expect(outsiderList.body).toEqual([]);

			const ownerBuiltin = await request(openApp)
				.get(`/api/favourites/${builtinId}`)
				.set("Cookie", ownerCookie);
			expect(ownerBuiltin.body).toEqual({ favourited: false });
			const ownerPrivate = await request(openApp)
				.get(`/api/favourites/${privateId}`)
				.set("Cookie", ownerCookie);
			expect(ownerPrivate.body).toEqual({ favourited: true });

			expect(await prisma.favourite.count()).toBe(before);
			expect(await prisma.recipe.count()).toBe(3);

			const removed = await request(openApp)
				.delete(`/api/favourites/${builtinId}`)
				.set("Cookie", ownerCookie);
			expect(removed.status).toBe(200);
			expect(await prisma.favourite.count({ where: { userId: ownerId, recipeId: builtinId } })).toBe(0);
			expect(await prisma.recipe.findUnique({ where: { id: builtinId } })).not.toBeNull();
			expect(await prisma.favourite.count({ where: { userId: ownerId, recipeId: privateId } })).toBe(1);
		});
	});
});
