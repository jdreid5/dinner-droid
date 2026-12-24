import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { execFileSync } from "child_process";
import { createRequire } from "module";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import request from "supertest";
import type { PrismaClient } from "./generated/prisma/client";
import { createPrismaClient } from "./lib/prisma";
import { createApp } from "./app";
import { COOKIE_NAME, hashPassword } from "./auth";
import {
	EXTRA_AMOUNT_TOO_LONG_ERROR,
	EXTRA_DUPLICATE_ERROR,
	EXTRA_LIMIT_ERROR,
	EXTRA_NAME_REQUIRED_ERROR,
	EXTRA_NAME_TOO_LONG_ERROR,
	EXTRA_NOT_FOUND_ERROR,
	extraNameKey,
	validatePlanExtraBody,
} from "./lib/planExtras";
import { deleteUserAccount } from "./lib/deleteUserAccount";

const TEST_ENV = {
	BUILTIN_RECIPE_ALLOWLIST: "extras-owner@example.com,extras-other@example.com",
};

const require = createRequire(__filename);
const Database = require("better-sqlite3") as new (filename: string) => {
	exec: (sql: string) => void;
	prepare: (sql: string) => {
		get: (...args: unknown[]) => unknown;
		all: (...args: unknown[]) => unknown[];
		run: (...args: unknown[]) => unknown;
	};
	close: () => void;
};

const BACKEND_DIR = path.resolve(__dirname);
const MIGRATIONS_DIR = path.join(BACKEND_DIR, "prisma/migrations");
const EXTRAS_MIGRATION = "20261223120000_add_plan_extra_items";
const PASSWORD = "correct-password-123";

function migrationDirs(): string[] {
	return fs
		.readdirSync(MIGRATIONS_DIR)
		.filter((name) => name !== "migration_lock.toml")
		.sort();
}

describe("plan extra validators", () => {
	it("tidies names and rejects blank, over-long, and invalid bodies", () => {
		expect(extraNameKey("  Milk  ")).toBe("milk");
		expect(extraNameKey("Bin   Bags")).toBe("bin bags");
		expect(validatePlanExtraBody({ name: "  Milk  ", qtyText: "  2 pints " })).toEqual({
			ok: true,
			extra: { name: "Milk", nameKey: "milk", qtyText: "2 pints" },
		});
		expect(validatePlanExtraBody({ name: "Bin bags" })).toEqual({
			ok: true,
			extra: { name: "Bin bags", nameKey: "bin bags", qtyText: null },
		});
		expect(validatePlanExtraBody({ name: "   " })).toEqual({
			ok: false,
			error: EXTRA_NAME_REQUIRED_ERROR,
		});
		expect(validatePlanExtraBody({ name: "x".repeat(81) })).toEqual({
			ok: false,
			error: EXTRA_NAME_TOO_LONG_ERROR,
		});
		expect(validatePlanExtraBody({ name: "Milk", qtyText: "x".repeat(41) })).toEqual({
			ok: false,
			error: EXTRA_AMOUNT_TOO_LONG_ERROR,
		});
		expect(validatePlanExtraBody([])).toEqual({ ok: false, error: "Invalid request body" });
	});
});

describe("plan extras migration SQL", () => {
	const sql = fs.readFileSync(
		path.join(MIGRATIONS_DIR, EXTRAS_MIGRATION, "migration.sql"),
		"utf8",
	);

	it("only creates the new table and its indexes", () => {
		expect(sql).not.toMatch(/\bDROP\b/i);
		expect(sql).not.toMatch(/\bALTER\b/i);
		expect(sql).not.toMatch(/\bDELETE\s+FROM\b/i);
		expect(sql).not.toMatch(/\bINSERT\b/i);
		expect(sql).not.toMatch(/\bUPDATE\s+"/i);
		expect(sql).not.toMatch(/PRAGMA/i);
		expect(sql).not.toMatch(/RENAME/i);

		const tables = [...sql.matchAll(/CREATE TABLE "([^"]+)"/g)].map((match) => match[1]);
		expect(tables).toEqual(["PlanExtraItem"]);
		expect(sql).toContain('CREATE INDEX "PlanExtraItem_planId_idx"');
		expect(sql).toContain(
			'CREATE UNIQUE INDEX "PlanExtraItem_planId_nameKey_key" ON "PlanExtraItem"("planId", "nameKey")',
		);
		expect(sql).toContain(
			'FOREIGN KEY ("planId") REFERENCES "Plan" ("id") ON DELETE CASCADE ON UPDATE CASCADE',
		);
	});
});

describe("plan extras migration on a populated database", () => {
	it("leaves existing users, plans, plan items, and recipes unchanged", () => {
		const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "dinner-droid-extras-migrate-"));
		const dbPath = path.join(tempDir, "test.db");
		const db = new Database(dbPath);
		try {
			db.exec("PRAGMA foreign_keys = ON;");
			for (const dir of migrationDirs()) {
				if (dir === EXTRAS_MIGRATION) continue;
				db.exec(fs.readFileSync(path.join(MIGRATIONS_DIR, dir, "migration.sql"), "utf8"));
			}

			db.prepare(
				`INSERT INTO "User" ("id", "email", "name", "passwordHash", "createdAt", "updatedAt")
				 VALUES (1, 'made-up@example.com', 'Made Up', 'hash', 1, 1)`,
			).run();
			db.prepare(
				`INSERT INTO "Recipe" ("id", "ownerId", "title", "servings", "createdAt", "updatedAt")
				 VALUES (1, 1, 'Tomato pasta', 2, 1, 1)`,
			).run();
			db.prepare(
				`INSERT INTO "Plan" ("id", "ownerId", "startsOn", "notes", "createdAt", "updatedAt")
				 VALUES (1, 1, 1, 'weeknight', 1, 1)`,
			).run();
			db.prepare(
				`INSERT INTO "PlanItem" ("planId", "recipeId", "dayIndex", "portions")
				 VALUES (1, 1, 0, 4)`,
			).run();

			const before = {
				users: db.prepare(`SELECT * FROM "User" ORDER BY id`).all(),
				recipes: db.prepare(`SELECT * FROM "Recipe" ORDER BY id`).all(),
				plans: db.prepare(`SELECT * FROM "Plan" ORDER BY id`).all(),
				planItems: db.prepare(`SELECT * FROM "PlanItem" ORDER BY planId, recipeId`).all(),
			};

			db.exec(fs.readFileSync(path.join(MIGRATIONS_DIR, EXTRAS_MIGRATION, "migration.sql"), "utf8"));

			expect(db.prepare(`SELECT * FROM "User" ORDER BY id`).all()).toEqual(before.users);
			expect(db.prepare(`SELECT * FROM "Recipe" ORDER BY id`).all()).toEqual(before.recipes);
			expect(db.prepare(`SELECT * FROM "Plan" ORDER BY id`).all()).toEqual(before.plans);
			expect(db.prepare(`SELECT * FROM "PlanItem" ORDER BY planId, recipeId`).all()).toEqual(
				before.planItems,
			);
			expect(
				db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'PlanExtraItem'`).get(),
			).toEqual({ name: "PlanExtraItem" });
		} finally {
			db.close();
			fs.rmSync(tempDir, { recursive: true, force: true });
		}
	});
});

describe("plan extras API (SQLite integration)", () => {
	let tempDir: string;
	let prisma: PrismaClient;
	let ownerCookie: string;
	let otherCookie: string;
	let milkId: number;
	let pastaId: number;
	let soupId: number;

	beforeAll(async () => {
		tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "dinner-droid-plan-extras-"));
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
		await prisma.user.create({
			data: { email: "extras-owner@example.com", name: "Plan Owner", passwordHash },
		});
		await prisma.user.create({
			data: { email: "extras-other@example.com", name: "Other Person", passwordHash },
		});

		milkId = (
			await prisma.ingredient.create({ data: { name: "milk", isPantry: false } })
		).id;
		const onionId = (
			await prisma.ingredient.create({ data: { name: "onion", isPantry: false } })
		).id;

		pastaId = (
			await prisma.recipe.create({
				data: {
					title: "Milk pasta",
					servings: 2,
					items: { create: [{ ingredientId: milkId, qty: 200, unit: "ml" }] },
				},
			})
		).id;
		soupId = (
			await prisma.recipe.create({
				data: {
					title: "Onion soup",
					servings: 2,
					items: { create: [{ ingredientId: onionId, qty: 2, unit: null }] },
				},
			})
		).id;

		const app = createApp({ prisma, trustProxy: false, env: TEST_ENV });
		const login = async (email: string) => {
			const res = await request(app).post("/api/auth/login").send({ email, password: PASSWORD });
			const header = (res.headers["set-cookie"] as unknown as string[] | undefined)?.[0] ?? "";
			const pair = header.split(";")[0] ?? "";
			expect(pair).toContain(`${COOKIE_NAME}=`);
			return pair;
		};
		ownerCookie = await login("extras-owner@example.com");
		otherCookie = await login("extras-other@example.com");
	});

	afterAll(async () => {
		if (prisma) await prisma.$disconnect();
		if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
	});

	function app() {
		return createApp({
			prisma,
			trustProxy: false,
			env: TEST_ENV,
			planExtraRateLimit: { max: 1000 },
			authRateLimit: { loginMax: 1000, signupMax: 1000 },
		});
	}

	async function createOwnedPlan(recipeIds: number[] = [pastaId]) {
		const owner = await prisma.user.findUniqueOrThrow({
			where: { email: "extras-owner@example.com" },
		});
		return prisma.plan.create({
			data: {
				ownerId: owner.id,
				startsOn: new Date("2026-12-23"),
				items: {
					create: recipeIds.map((recipeId, dayIndex) => ({ recipeId, dayIndex })),
				},
			},
		});
	}

	it("adds extras, returns them beside unchanged recipe items, and keeps them after a portions change", async () => {
		const plan = await createOwnedPlan();
		const milk = await request(app())
			.post(`/api/plans/${plan.id}/extras`)
			.set("Cookie", ownerCookie)
			.send({ name: "Milk", qtyText: "2 pints" });
		expect(milk.status).toBe(201);
		expect(milk.body.extra).toEqual({
			id: expect.any(Number),
			name: "Milk",
			qtyText: "2 pints",
		});

		const bags = await request(app())
			.post(`/api/plans/${plan.id}/extras`)
			.set("Cookie", ownerCookie)
			.send({ name: "Bin bags" });
		expect(bags.status).toBe(201);
		expect(bags.body.extra.qtyText).toBeNull();

		const list = await request(app())
			.get(`/api/plans/${plan.id}/shopping-list?portions=2`)
			.set("Cookie", ownerCookie);
		expect(list.status).toBe(200);
		expect(list.body.items).toEqual([
			expect.objectContaining({ name: "milk", qty: 200, unit: "ml" }),
		]);
		expect(list.body.extras).toEqual([
			{ id: milk.body.extra.id, name: "Milk", qtyText: "2 pints" },
			{ id: bags.body.extra.id, name: "Bin bags", qtyText: null },
		]);

		const scaled = await request(app())
			.get(`/api/plans/${plan.id}/shopping-list?portions=4`)
			.set("Cookie", ownerCookie);
		expect(scaled.body.items[0].qty).toBe(400);
		expect(scaled.body.extras).toEqual(list.body.extras);
	});

	it("rejects a blank name, over-long fields, a duplicate, and a 51st extra without saving", async () => {
		const plan = await createOwnedPlan();
		const blank = await request(app())
			.post(`/api/plans/${plan.id}/extras`)
			.set("Cookie", ownerCookie)
			.send({ name: "   " });
		expect(blank.status).toBe(400);
		expect(blank.body.error).toBe(EXTRA_NAME_REQUIRED_ERROR);

		const longName = await request(app())
			.post(`/api/plans/${plan.id}/extras`)
			.set("Cookie", ownerCookie)
			.send({ name: "n".repeat(81) });
		expect(longName.status).toBe(400);
		expect(longName.body.error).toBe(EXTRA_NAME_TOO_LONG_ERROR);

		const longAmount = await request(app())
			.post(`/api/plans/${plan.id}/extras`)
			.set("Cookie", ownerCookie)
			.send({ name: "Coffee", qtyText: "a".repeat(41) });
		expect(longAmount.status).toBe(400);
		expect(longAmount.body.error).toBe(EXTRA_AMOUNT_TOO_LONG_ERROR);

		const first = await request(app())
			.post(`/api/plans/${plan.id}/extras`)
			.set("Cookie", ownerCookie)
			.send({ name: "Milk", qtyText: "2 pints" });
		expect(first.status).toBe(201);

		const duplicate = await request(app())
			.post(`/api/plans/${plan.id}/extras`)
			.set("Cookie", ownerCookie)
			.send({ name: "  milk  ", qtyText: "1 litre" });
		expect(duplicate.status).toBe(409);
		expect(duplicate.body.error).toBe(EXTRA_DUPLICATE_ERROR);

		for (let index = 0; index < 49; index += 1) {
			const created = await request(app())
				.post(`/api/plans/${plan.id}/extras`)
				.set("Cookie", ownerCookie)
				.send({ name: `Extra ${index + 1}` });
			expect(created.status).toBe(201);
		}

		const fiftyFirst = await request(app())
			.post(`/api/plans/${plan.id}/extras`)
			.set("Cookie", ownerCookie)
			.send({ name: "One more" });
		expect(fiftyFirst.status).toBe(400);
		expect(fiftyFirst.body.error).toBe(EXTRA_LIMIT_ERROR);

		expect(await prisma.planExtraItem.count({ where: { planId: plan.id } })).toBe(50);
	});

	it("saves only one extra when two different names are added at once on a plan with 49 extras", async () => {
		const plan = await createOwnedPlan();
		for (let index = 0; index < 49; index += 1) {
			const created = await request(app())
				.post(`/api/plans/${plan.id}/extras`)
				.set("Cookie", ownerCookie)
				.send({ name: `Filler ${index + 1}` });
			expect(created.status).toBe(201);
		}

		const pause = () => new Promise((resolve) => setTimeout(resolve, 40));
		const wrapCount = (delegate: { count: (...args: never[]) => Promise<unknown> }) => {
			const originalCount = delegate.count.bind(delegate);
			delegate.count = (async (...args: never[]) => {
				const result = await originalCount(...args);
				await pause();
				return result;
			}) as typeof delegate.count;
			return () => {
				delegate.count = originalCount;
			};
		};
		const restoreRootCount = wrapCount(prisma.planExtraItem as never);
		const originalTransaction = prisma.$transaction.bind(prisma);
		prisma.$transaction = (async (arg: unknown, options?: unknown) => {
			if (typeof arg !== "function") {
				return originalTransaction(arg as never, options as never);
			}
			return originalTransaction(async (tx) => {
				wrapCount((tx as PrismaClient).planExtraItem as never);
				return (arg as (tx: PrismaClient) => Promise<unknown>)(tx as unknown as PrismaClient);
			}, options as never);
		}) as typeof prisma.$transaction;

		try {
			const [first, second] = await Promise.all([
				request(app())
					.post(`/api/plans/${plan.id}/extras`)
					.set("Cookie", ownerCookie)
					.send({ name: "Milk" }),
				request(app())
					.post(`/api/plans/${plan.id}/extras`)
					.set("Cookie", ownerCookie)
					.send({ name: "Bin bags" }),
			]);
			const statuses = [first.status, second.status].sort();
			expect(statuses).toEqual([201, 400]);
			expect([first.body.error, second.body.error]).toContain(EXTRA_LIMIT_ERROR);
			expect(await prisma.planExtraItem.count({ where: { planId: plan.id } })).toBe(50);
		} finally {
			restoreRootCount();
			prisma.$transaction = originalTransaction;
		}
	});

	it("creates one extra when the same name is added twice at once", async () => {
		const plan = await createOwnedPlan();
		const [first, second] = await Promise.all([
			request(app())
				.post(`/api/plans/${plan.id}/extras`)
				.set("Cookie", ownerCookie)
				.send({ name: "Milk", qtyText: "2 pints" }),
			request(app())
				.post(`/api/plans/${plan.id}/extras`)
				.set("Cookie", ownerCookie)
				.send({ name: "milk", qtyText: "1 litre" }),
		]);
		const statuses = [first.status, second.status].sort();
		expect(statuses).toEqual([201, 409]);
		expect(await prisma.planExtraItem.count({ where: { planId: plan.id } })).toBe(1);
	});

	it("hides extras from another user and refuses a delete through a different plan", async () => {
		const plan = await createOwnedPlan();
		const otherOwner = await prisma.user.findUniqueOrThrow({
			where: { email: "extras-other@example.com" },
		});
		const otherPlan = await prisma.plan.create({
			data: {
				ownerId: otherOwner.id,
				startsOn: new Date("2026-12-24"),
				items: { create: [{ recipeId: soupId, dayIndex: 0 }] },
			},
		});
		const created = await request(app())
			.post(`/api/plans/${plan.id}/extras`)
			.set("Cookie", ownerCookie)
			.send({ name: "Milk" });
		expect(created.status).toBe(201);

		expect(
			(await request(app()).get(`/api/plans/${plan.id}/shopping-list`).set("Cookie", otherCookie))
				.status,
		).toBe(403);
		expect(
			(
				await request(app())
					.post(`/api/plans/${plan.id}/extras`)
					.set("Cookie", otherCookie)
					.send({ name: "Coffee" })
			).status,
		).toBe(403);
		expect(
			(
				await request(app())
					.delete(`/api/plans/${plan.id}/extras/${created.body.extra.id}`)
					.set("Cookie", otherCookie)
			).status,
		).toBe(403);

		const ownSecondPlan = await createOwnedPlan([soupId]);
		const wrongPlan = await request(app())
			.delete(`/api/plans/${ownSecondPlan.id}/extras/${created.body.extra.id}`)
			.set("Cookie", ownerCookie);
		expect(wrongPlan.status).toBe(404);
		expect(wrongPlan.body.error).toBe(EXTRA_NOT_FOUND_ERROR);
		expect(await prisma.planExtraItem.findUnique({ where: { id: created.body.extra.id } })).not.toBeNull();

		const otherPlanDelete = await request(app())
			.delete(`/api/plans/${otherPlan.id}/extras/${created.body.extra.id}`)
			.set("Cookie", ownerCookie);
		expect(otherPlanDelete.status).toBe(403);
	});

	it("leaves extras in place when the plan recipes are edited", async () => {
		const plan = await createOwnedPlan([pastaId]);
		const created = await request(app())
			.post(`/api/plans/${plan.id}/extras`)
			.set("Cookie", ownerCookie)
			.send({ name: "Bin bags" });
		expect(created.status).toBe(201);

		const added = await request(app())
			.post(`/api/plans/${plan.id}/items`)
			.set("Cookie", ownerCookie)
			.send({ recipeId: soupId });
		expect(added.status).toBe(200);

		const swapped = await request(app())
			.post(`/api/plans/${plan.id}/items/${soupId}/swap`)
			.set("Cookie", ownerCookie)
			.send({ recipeId: pastaId });
		expect(swapped.status).toBe(409);

		const removed = await request(app())
			.delete(`/api/plans/${plan.id}/items/${soupId}`)
			.set("Cookie", ownerCookie);
		expect(removed.status).toBe(200);

		const list = await request(app())
			.get(`/api/plans/${plan.id}/shopping-list`)
			.set("Cookie", ownerCookie);
		expect(list.body.extras).toEqual([
			{ id: created.body.extra.id, name: "Bin bags", qtyText: null },
		]);
	});

	it("removes extras when the plan is deleted", async () => {
		const plan = await createOwnedPlan();
		const created = await request(app())
			.post(`/api/plans/${plan.id}/extras`)
			.set("Cookie", ownerCookie)
			.send({ name: "Milk" });
		expect(created.status).toBe(201);

		const deleted = await request(app())
			.delete(`/api/plans/${plan.id}`)
			.set("Cookie", ownerCookie);
		expect(deleted.status).toBe(200);
		expect(await prisma.planExtraItem.findMany({ where: { planId: plan.id } })).toEqual([]);
		expect(await prisma.planExtraItem.findUnique({ where: { id: created.body.extra.id } })).toBeNull();
	});

	it("removes extras when the account is deleted", async () => {
		const passwordHash = await hashPassword(PASSWORD);
		const doomed = await prisma.user.create({
			data: { email: "extras-delete@example.com", name: "Doomed", passwordHash },
		});
		const keeper = await prisma.user.findUniqueOrThrow({
			where: { email: "extras-other@example.com" },
		});
		const doomedPlan = await prisma.plan.create({
			data: {
				ownerId: doomed.id,
				startsOn: new Date("2026-12-23"),
				items: { create: [{ recipeId: pastaId, dayIndex: 0 }] },
			},
		});
		const keeperPlan = await prisma.plan.create({
			data: {
				ownerId: keeper.id,
				startsOn: new Date("2026-12-23"),
				items: { create: [{ recipeId: soupId, dayIndex: 0 }] },
			},
		});
		const doomedExtra = await prisma.planExtraItem.create({
			data: { planId: doomedPlan.id, name: "Milk", nameKey: "milk", qtyText: "2 pints" },
		});
		const keeperExtra = await prisma.planExtraItem.create({
			data: { planId: keeperPlan.id, name: "Coffee", nameKey: "coffee", qtyText: null },
		});

		await deleteUserAccount(prisma, doomed.id);

		expect(await prisma.planExtraItem.findUnique({ where: { id: doomedExtra.id } })).toBeNull();
		expect(await prisma.plan.findUnique({ where: { id: doomedPlan.id } })).toBeNull();
		expect(await prisma.planExtraItem.findUnique({ where: { id: keeperExtra.id } })).toEqual(
			expect.objectContaining({ id: keeperExtra.id, name: "Coffee" }),
		);
	});

	it("returns 401 when signed out", async () => {
		const plan = await createOwnedPlan();
		expect((await request(app()).post(`/api/plans/${plan.id}/extras`).send({ name: "Milk" })).status).toBe(
			401,
		);
	});

	it("rate-limits extra writes", async () => {
		const plan = await createOwnedPlan();
		const limited = createApp({
			prisma,
			trustProxy: false,
			env: TEST_ENV,
			planExtraRateLimit: { max: 2 },
			authRateLimit: { loginMax: 1000, signupMax: 1000 },
		});
		expect(
			(
				await request(limited)
					.post(`/api/plans/${plan.id}/extras`)
					.set("Cookie", ownerCookie)
					.send({ name: "Milk" })
			).status,
		).toBe(201);
		expect(
			(
				await request(limited)
					.post(`/api/plans/${plan.id}/extras`)
					.set("Cookie", ownerCookie)
					.send({ name: "Bin bags" })
			).status,
		).toBe(201);
		const blocked = await request(limited)
			.post(`/api/plans/${plan.id}/extras`)
			.set("Cookie", ownerCookie)
			.send({ name: "Coffee" });
		expect(blocked.status).toBe(429);
		expect(blocked.body).toEqual({ error: "Too many shopping list extras. Please try again later." });
		expect(await prisma.planExtraItem.count({ where: { planId: plan.id } })).toBe(2);
	});
});
