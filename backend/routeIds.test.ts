import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { execFileSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import request from "supertest";
import type { PrismaClient } from "./generated/prisma/client";
import { createApp } from "./app";
import { COOKIE_NAME, hashPassword } from "./auth";
import { createPrismaClient } from "./lib/prisma";

const BACKEND_DIR = path.resolve(__dirname);
const PASSWORD = "correct-password-123";
const TEST_ENV = {
	NODE_ENV: "test",
	BUILTIN_RECIPE_ALLOWLIST: "route-ids@example.com",
};

const INVALID_IDS = ["nope", "0", "-3", "1.5", "1e0", "2.0"] as const;

describe("strict recipe, plan, and favourite ids", () => {
	let tempDir: string;
	let prisma: PrismaClient;
	let cookie: string;
	let recipeId: number;
	let planId: number;

	beforeAll(async () => {
		tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "dinner-droid-route-ids-"));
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
		const user = await prisma.user.create({
			data: { email: "route-ids@example.com", passwordHash },
		});
		const carrot = await prisma.ingredient.create({
			data: { name: "route carrot", isPantry: false },
		});
		const recipe = await prisma.recipe.create({
			data: {
				ownerId: user.id,
				title: "Route stew",
				servings: 2,
				cookMinutes: 20,
				items: { create: [{ ingredientId: carrot.id, qty: 100, unit: "g" }] },
				steps: { create: [{ n: 1, body: "Cook" }] },
			},
		});
		recipeId = recipe.id;
		const plan = await prisma.plan.create({
			data: {
				ownerId: user.id,
				startsOn: new Date("2026-12-08T00:00:00.000Z"),
				items: { create: [{ recipeId: recipe.id, dayIndex: 0 }] },
			},
		});
		planId = plan.id;
		await prisma.favourite.create({
			data: { userId: user.id, recipeId: recipe.id },
		});

		const app = createApp({ prisma, trustProxy: false, env: TEST_ENV });
		const login = await request(app)
			.post("/api/auth/login")
			.send({ email: "route-ids@example.com", password: PASSWORD });
		expect(login.status).toBe(200);
		const header = (login.headers["set-cookie"] as unknown as string[] | undefined)?.[0] ?? "";
		cookie = header.split(";")[0] ?? "";
		expect(cookie).toContain(`${COOKIE_NAME}=`);
	});

	afterAll(async () => {
		if (prisma) await prisma.$disconnect();
		if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
	});

	function app() {
		return createApp({ prisma, trustProxy: false, env: TEST_ENV });
	}

	it("still serves a recipe, plan, shopping list, and favourite for a positive integer id", async () => {
		const recipe = await request(app()).get(`/api/recipes/${recipeId}`).set("Cookie", cookie);
		expect(recipe.status).toBe(200);
		expect(recipe.body.id).toBe(recipeId);

		const plan = await request(app()).get(`/api/plans/${planId}`).set("Cookie", cookie);
		expect(plan.status).toBe(200);
		expect(plan.body.id).toBe(planId);

		const shoppingList = await request(app())
			.get(`/api/plans/${planId}/shopping-list?portions=4`)
			.set("Cookie", cookie);
		expect(shoppingList.status).toBe(200);
		expect(shoppingList.body.items).toEqual([
			{
				ingredientId: expect.any(Number),
				name: "route carrot",
				qty: 200,
				unit: "g",
				isPantry: false,
			},
		]);

		const favourite = await request(app())
			.get(`/api/favourites/${recipeId}`)
			.set("Cookie", cookie);
		expect(favourite.status).toBe(200);
		expect(favourite.body).toEqual({ favourited: true });
	});

	it("rejects non-integer recipe ids instead of coercing them onto an existing recipe", async () => {
		for (const id of INVALID_IDS) {
			const detail = await request(app()).get(`/api/recipes/${id}`).set("Cookie", cookie);
			expect(detail.status).toBe(400);
			expect(detail.body).toEqual({ error: "Invalid recipe ID" });

			const status = await request(app()).get(`/api/favourites/${id}`).set("Cookie", cookie);
			expect(status.status).toBe(400);
			expect(status.body).toEqual({ error: "Invalid recipe ID" });

			const removed = await request(app()).delete(`/api/favourites/${id}`).set("Cookie", cookie);
			expect(removed.status).toBe(400);
			expect(removed.body).toEqual({ error: "Invalid recipe ID" });
		}

		expect(await prisma.favourite.count({ where: { recipeId } })).toBe(1);
		expect(await prisma.recipe.findUnique({ where: { id: recipeId } })).not.toBeNull();
	});

	it("rejects non-integer plan ids instead of reading or deleting a coerced plan", async () => {
		for (const id of INVALID_IDS) {
			const detail = await request(app()).get(`/api/plans/${id}`).set("Cookie", cookie);
			expect(detail.status).toBe(400);
			expect(detail.body).toEqual({ error: "Invalid plan ID" });

			const shoppingList = await request(app())
				.get(`/api/plans/${id}/shopping-list`)
				.set("Cookie", cookie);
			expect(shoppingList.status).toBe(400);
			expect(shoppingList.body).toEqual({ error: "Invalid plan ID" });

			const removed = await request(app()).delete(`/api/plans/${id}`).set("Cookie", cookie);
			expect(removed.status).toBe(400);
			expect(removed.body).toEqual({ error: "Invalid plan ID" });
		}

		expect(await prisma.plan.findUnique({ where: { id: planId } })).not.toBeNull();
	});

	it("rejects favourite writes whose recipeId is not a positive integer", async () => {
		for (const recipeIdValue of [1.5, true, "1e0", 0, -3, null]) {
			const res = await request(app())
				.post("/api/favourites")
				.set("Cookie", cookie)
				.send({ recipeId: recipeIdValue });
			expect(res.status).toBe(400);
			expect(res.body).toEqual({ error: "recipeId is required (number)" });
		}

		expect(await prisma.favourite.count({ where: { recipeId } })).toBe(1);
	});

	it("falls back to the default shopping-list portions for invalid or oversized query values", async () => {
		const defaults = await request(app())
			.get(`/api/plans/${planId}/shopping-list`)
			.set("Cookie", cookie);
		expect(defaults.status).toBe(200);
		expect(defaults.body.items[0]?.qty).toBe(100);

		for (const portions of ["-3", "0", "abc", "Infinity"]) {
			const res = await request(app())
				.get(`/api/plans/${planId}/shopping-list?portions=${portions}`)
				.set("Cookie", cookie);
			expect(res.status).toBe(200);
			expect(res.body.items).toEqual(defaults.body.items);
		}

		const capped = await request(app())
			.get(`/api/plans/${planId}/shopping-list?portions=1000`)
			.set("Cookie", cookie);
		const atCap = await request(app())
			.get(`/api/plans/${planId}/shopping-list?portions=100`)
			.set("Cookie", cookie);
		expect(capped.status).toBe(200);
		expect(capped.body.items).toEqual(atCap.body.items);
		expect(capped.body.items[0]?.qty).toBe(5000);
	});
});
