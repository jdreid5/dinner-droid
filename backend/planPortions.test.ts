import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { execFileSync } from "child_process";
import { createRequire } from "module";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import request from "supertest";
import type { PrismaClient } from "./generated/prisma/client";
import { createPrismaClient } from "./lib/prisma";
import {
	aggregateShoppingList,
	createApp,
	PLAN_ITEM_PORTIONS_ERROR,
	type ShoppingListPlanItemInput,
} from "./app";
import { COOKIE_NAME, hashPassword } from "./auth";

const PORTION_TEST_ENV = {
	BUILTIN_RECIPE_ALLOWLIST: "portions-a@example.com,portions-b@example.com",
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

type ColumnInfo = {
	name: string;
	type: string;
	notnull: number;
	dflt_value: string | null;
};

function migrationDirs(): string[] {
	return fs
		.readdirSync(MIGRATIONS_DIR)
		.filter((name) => name !== "migration_lock.toml")
		.sort();
}

function readMigrationSql(dirName: string): string {
	return fs.readFileSync(path.join(MIGRATIONS_DIR, dirName, "migration.sql"), "utf8");
}

function portionsMigrationName(): string {
	const match = migrationDirs().find((name) => readMigrationSql(name).includes('ADD COLUMN "portions"'));
	if (!match) {
		throw new Error("Could not find the PlanItem portions migration");
	}
	return match;
}

function ingredient(
	id: number,
	name: string,
	isPantry: boolean,
): ShoppingListPlanItemInput["recipe"]["items"][number] {
	return {
		qty: null,
		unit: null,
		ingredient: { id, name, isPantry },
	};
}

function line(
	id: number,
	name: string,
	qty: number | null,
	unit: string | null,
	isPantry = false,
) {
	return { ingredientId: id, name, qty, unit, isPantry };
}

describe("aggregateShoppingList", () => {
	const carrot = (qty: number | null, unit: string | null = "g") => ({
		qty,
		unit,
		ingredient: { id: 1, name: "carrot", isPantry: false },
	});
	const onion = (qty: number | null, unit: string | null = null) => ({
		qty,
		unit,
		ingredient: { id: 2, name: "onion", isPantry: false },
	});
	const salt = (qty: number | null, unit: string | null = "tsp") => ({
		qty,
		unit,
		ingredient: { id: 3, name: "salt", isPantry: true },
	});

	function item(
		portions: number | null,
		servings: number | null,
		items: ShoppingListPlanItemInput["recipe"]["items"],
	): ShoppingListPlanItemInput {
		return { portions, recipe: { servings, items } };
	}

	it("keeps the plan-wide formula when no item has portions set", () => {
		const planWide = 4;
		const items = [
			item(null, 2, [carrot(400), onion(2), salt(1)]),
			item(null, null, [carrot(100), salt(null, "tsp")]),
			item(null, 4, [onion(1), { ...ingredient(4, "stock", false), qty: null, unit: "ml" }]),
		];

		const legacy = (qty: number | null, servings: number | null) =>
			(qty ?? 1) * (planWide / (servings ?? 2));

		expect(aggregateShoppingList(items, planWide)).toEqual([
			line(1, "carrot", legacy(400, 2) + legacy(100, null), "g"),
			line(2, "onion", legacy(2, 2) + legacy(1, 4), null),
			line(3, "salt", legacy(1, 2) + legacy(null, null), "tsp", true),
			line(4, "stock", legacy(null, 4), "ml"),
		]);
		expect(aggregateShoppingList(items, planWide)).toEqual([
			line(1, "carrot", 1000, "g"),
			line(2, "onion", 5, null),
			line(3, "salt", 4, "tsp", true),
			line(4, "stock", 1, "ml"),
		]);
	});

	it("uses a per-recipe override instead of the plan-wide value", () => {
		const items = [item(2, 2, [carrot(100)])];
		expect(aggregateShoppingList(items, 10)).toEqual([line(1, "carrot", 100, "g")]);
		expect(aggregateShoppingList(items, 4)).toEqual([line(1, "carrot", 100, "g")]);
	});

	it("falls back per item inside a mixed plan", () => {
		const items = [
			item(6, 2, [carrot(100), onion(2)]),
			item(null, null, [carrot(100), salt(1)]),
			item(8, 4, [onion(1)]),
		];

		expect(aggregateShoppingList(items, 4)).toEqual([
			line(1, "carrot", 500, "g"),
			line(2, "onion", 8, null),
			line(3, "salt", 2, "tsp", true),
		]);
	});

	it("treats null servings as 2 for both overrides and the plan-wide fallback", () => {
		expect(aggregateShoppingList([item(6, null, [carrot(90)])], 2)).toEqual([
			line(1, "carrot", 270, "g"),
		]);
		expect(aggregateShoppingList([item(null, null, [carrot(90)])], 4)).toEqual([
			line(1, "carrot", 180, "g"),
		]);
	});

	it("merges duplicate ingredients across recipes that use different portions", () => {
		const items = [
			item(4, 2, [carrot(100), onion(100, "g")]),
			item(1, 2, [carrot(100), onion(100, "g")]),
			item(null, 4, [carrot(100)]),
		];

		expect(aggregateShoppingList(items, 8)).toEqual([
			line(1, "carrot", 450, "g"),
			line(2, "onion", 250, "g"),
		]);
	});

	it("does not merge the same ingredient when the unit differs", () => {
		const items = [
			item(2, 2, [onion(100, "g")]),
			item(4, 2, [onion(1, "kg")]),
		];

		expect(aggregateShoppingList(items, 9)).toEqual([
			line(2, "onion", 100, "g"),
			line(2, "onion", 2, "kg"),
		]);
	});

	it("rounds the merged total once, after summing differently scaled lines", () => {
		const flour = {
			qty: 1,
			unit: "g",
			ingredient: { id: 9, name: "flour", isPantry: false },
		};
		expect(
			aggregateShoppingList(
				[item(1, 3, [flour]), item(1, 3, [{ ...flour }])],
				99,
			),
		).toEqual([line(9, "flour", 0.67, "g")]);
	});

	it("scales a missing quantity as 1 and returns null only when the summed quantity is not positive", () => {
		expect(aggregateShoppingList([item(4, 2, [carrot(null)])], 2)).toEqual([
			line(1, "carrot", 2, "g"),
		]);
		expect(aggregateShoppingList([item(4, 2, [carrot(0)])], 2)).toEqual([
			line(1, "carrot", null, "g"),
		]);
	});

	it("returns an empty list for a plan with no items", () => {
		expect(aggregateShoppingList([], 4)).toEqual([]);
	});
});

describe("PlanItem portions migration", () => {
	it("is a single additive ADD COLUMN with no data changes", () => {
		const name = portionsMigrationName();
		const sql = readMigrationSql(name);
		const statements = sql
			.split("\n")
			.map((line) => line.trim())
			.filter((line) => line.length > 0 && !line.startsWith("--"));

		expect(statements).toEqual(['ALTER TABLE "PlanItem" ADD COLUMN "portions" INTEGER;']);
		const upper = sql.toUpperCase();
		for (const forbidden of ["DROP", "CREATE TABLE", "INSERT INTO", "UPDATE ", "DELETE ", "RESET"]) {
			expect(upper).not.toContain(forbidden);
		}
	});

	it("applies on a fresh database and leaves portions nullable with no default", () => {
		const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "dinner-droid-fresh-"));
		const dbPath = path.join(tempDir, "fresh.db");
		try {
			execFileSync("npx", ["prisma", "migrate", "deploy"], {
				cwd: BACKEND_DIR,
				env: { ...process.env, DATABASE_URL: `file:${dbPath}` },
				stdio: "pipe",
			});

			const db = new Database(dbPath);
			try {
				const applied = db
					.prepare('SELECT "migration_name" FROM "_prisma_migrations"')
					.all() as Array<{ migration_name: string }>;
				expect(applied.map((row) => row.migration_name)).toContain(portionsMigrationName());

				const columns = db.prepare('PRAGMA table_info("PlanItem")').all() as ColumnInfo[];
				const portions = columns.find((column) => column.name === "portions");
				expect(portions).toMatchObject({
					name: "portions",
					type: "INTEGER",
					notnull: 0,
					dflt_value: null,
				});
			} finally {
				db.close();
			}
		} finally {
			fs.rmSync(tempDir, { recursive: true, force: true });
		}
	});

	it("adds null portions onto a database migrated only to the previous state", () => {
		const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "dinner-droid-upgrade-"));
		const dbPath = path.join(tempDir, "previous.db");
		const portionsName = portionsMigrationName();
		const db = new Database(dbPath);
		try {
			for (const name of migrationDirs()) {
				if (name === portionsName) continue;
				db.exec(readMigrationSql(name));
			}

			const beforeColumns = db.prepare('PRAGMA table_info("PlanItem")').all() as ColumnInfo[];
			expect(beforeColumns.map((column) => column.name)).not.toContain("portions");

			db.prepare(
				`INSERT INTO "User" ("email", "updatedAt") VALUES (?, ?)`,
			).run("migration-check@example.com", "2026-01-01T00:00:00.000Z");
			db.prepare(
				`INSERT INTO "Recipe" ("title", "servings", "updatedAt") VALUES (?, ?, ?)`,
			).run("Legacy soup", 2, "2026-01-01T00:00:00.000Z");
			db.prepare(
				`INSERT INTO "Plan" ("startsOn", "notes", "updatedAt") VALUES (?, ?, ?)`,
			).run("2026-01-01T00:00:00.000Z", "keep-me", "2026-01-01T00:00:00.000Z");
			db.prepare(
				`INSERT INTO "PlanItem" ("planId", "recipeId", "dayIndex") VALUES (?, ?, ?)`,
			).run(1, 1, 3);

			db.exec(readMigrationSql(portionsName));

			const columns = db.prepare('PRAGMA table_info("PlanItem")').all() as ColumnInfo[];
			expect(columns.find((column) => column.name === "portions")).toMatchObject({
				type: "INTEGER",
				notnull: 0,
				dflt_value: null,
			});

			const row = db
				.prepare(
					`SELECT "planId", "recipeId", "dayIndex", "portions" FROM "PlanItem"`,
				)
				.get() as {
				planId: number;
				recipeId: number;
				dayIndex: number;
				portions: number | null;
			};
			expect(row).toEqual({ planId: 1, recipeId: 1, dayIndex: 3, portions: null });

			const plan = db.prepare(`SELECT "notes" FROM "Plan"`).get() as { notes: string };
			expect(plan.notes).toBe("keep-me");
			const recipe = db.prepare(`SELECT "title", "servings" FROM "Recipe"`).get() as {
				title: string;
				servings: number;
			};
			expect(recipe).toEqual({ title: "Legacy soup", servings: 2 });
		} finally {
			db.close();
			fs.rmSync(tempDir, { recursive: true, force: true });
		}
	});
});

describe("plan item portions API (SQLite integration)", () => {
	let tempDir: string;
	let prisma: PrismaClient;
	let cookieA: string;
	let cookieB: string;
	let stewId: number;
	let soupId: number;
	let saladId: number;
	let carrotId: number;
	let onionId: number;
	let saltId: number;
	let stockId: number;
	let tomatoId: number;

	const stew = {
		title: "Portion stew",
		imageUrl: null as string | null,
		cookMinutes: 15,
		servings: 2 as number | null,
	};
	const soup = {
		title: "Portion soup",
		imageUrl: "https://example.com/soup.jpg",
		cookMinutes: 30,
		servings: null as number | null,
	};
	const salad = {
		title: "Portion salad",
		imageUrl: null as string | null,
		cookMinutes: null as number | null,
		servings: 4 as number | null,
	};

	function itemJson(
		recipe: typeof stew,
		recipeId: number,
		dayIndex: number,
		portions: number | null,
	) {
		return {
			recipeId,
			title: recipe.title,
			imageUrl: recipe.imageUrl,
			cookMinutes: recipe.cookMinutes,
			dayIndex,
			portions,
			servings: recipe.servings,
			nutrition: {
				calories: null,
				protein: null,
				carbohydrate: null,
				fat: null,
				fibre: null,
				salt: null,
			},
		};
	}

	beforeAll(async () => {
		tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "dinner-droid-portions-"));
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

		const passwordHash = await hashPassword("correct-password-123");
		await prisma.user.create({
			data: { email: "portions-a@example.com", name: "Portion Owner", passwordHash },
		});
		await prisma.user.create({
			data: { email: "portions-b@example.com", name: "Other Person", passwordHash },
		});

		const carrot = await prisma.ingredient.create({ data: { name: "portion carrot", isPantry: false } });
		const onion = await prisma.ingredient.create({ data: { name: "portion onion", isPantry: false } });
		const salt = await prisma.ingredient.create({ data: { name: "portion salt", isPantry: true } });
		const stock = await prisma.ingredient.create({ data: { name: "portion stock", isPantry: false } });
		const tomato = await prisma.ingredient.create({ data: { name: "portion tomato", isPantry: false } });
		carrotId = carrot.id;
		onionId = onion.id;
		saltId = salt.id;
		stockId = stock.id;
		tomatoId = tomato.id;

		const stewRow = await prisma.recipe.create({
			data: {
				title: stew.title,
				imageUrl: stew.imageUrl,
				cookMinutes: stew.cookMinutes,
				servings: stew.servings,
				items: {
					create: [
						{ ingredientId: carrotId, qty: 100, unit: "g" },
						{ ingredientId: onionId, qty: 2, unit: null },
					],
				},
			},
		});
		const soupRow = await prisma.recipe.create({
			data: {
				title: soup.title,
				imageUrl: soup.imageUrl,
				cookMinutes: soup.cookMinutes,
				servings: soup.servings,
				items: {
					create: [
						{ ingredientId: carrotId, qty: 100, unit: "g" },
						{ ingredientId: saltId, qty: 1, unit: "tsp" },
						{ ingredientId: stockId, qty: null, unit: "ml" },
					],
				},
			},
		});
		const saladRow = await prisma.recipe.create({
			data: {
				title: salad.title,
				imageUrl: salad.imageUrl,
				cookMinutes: salad.cookMinutes,
				servings: salad.servings,
				items: {
					create: [
						{ ingredientId: onionId, qty: 1, unit: null },
						{ ingredientId: tomatoId, qty: 3, unit: "pc" },
					],
				},
			},
		});
		stewId = stewRow.id;
		soupId = soupRow.id;
		saladId = saladRow.id;

		const app = createApp({ prisma, trustProxy: false, env: PORTION_TEST_ENV });
		const loginA = await request(app)
			.post("/api/auth/login")
			.send({ email: "portions-a@example.com", password: "correct-password-123" });
		const loginB = await request(app)
			.post("/api/auth/login")
			.send({ email: "portions-b@example.com", password: "correct-password-123" });
		const extractCookie = (res: request.Response): string => {
			const header = (res.headers["set-cookie"] as unknown as string[] | undefined)?.[0] ?? "";
			const pair = header.split(";")[0] ?? "";
			expect(pair).toContain(`${COOKIE_NAME}=`);
			return pair;
		};
		cookieA = extractCookie(loginA);
		cookieB = extractCookie(loginB);
	});

	afterAll(async () => {
		if (prisma) await prisma.$disconnect();
		if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
	});

	async function storedPortions(planId: number, recipeId: number): Promise<number | null> {
		const row = await prisma.planItem.findUnique({
			where: { planId_recipeId: { planId, recipeId } },
			select: { portions: true },
		});
		return row?.portions ?? null;
	}

	describe("POST /api/plans", () => {
		it("returns portions and servings, and stores a mix of overrides and nulls", async () => {
			const app = createApp({ prisma, trustProxy: false, env: PORTION_TEST_ENV });
			const res = await request(app)
				.post("/api/plans")
				.set("Cookie", cookieA)
				.send({
					recipeIds: [stewId, soupId, saladId],
					startsOn: "2026-12-06",
					notes: "Mixed portions",
					portions: [4, null, 20],
				});

			expect(res.status).toBe(200);
			expect(res.body).toMatchObject({
				startsOn: "2026-12-06T00:00:00.000Z",
				notes: "Mixed portions",
			});
			expect(res.body.items).toEqual([
				itemJson(stew, stewId, 0, 4),
				itemJson(soup, soupId, 1, null),
				itemJson(salad, saladId, 2, 20),
			]);
			for (const item of res.body.items) {
				expect(Object.keys(item).sort()).toEqual(
					[
						"cookMinutes",
						"dayIndex",
						"imageUrl",
						"nutrition",
						"portions",
						"recipeId",
						"servings",
						"title",
					].sort(),
				);
			}

			expect(await storedPortions(res.body.id, stewId)).toBe(4);
			expect(await storedPortions(res.body.id, soupId)).toBeNull();
			expect(await storedPortions(res.body.id, saladId)).toBe(20);

			const listed = await request(app).get("/api/plans").set("Cookie", cookieA);
			expect(listed.status).toBe(200);
			const fromList = listed.body.find((plan: { id: number }) => plan.id === res.body.id);
			expect(fromList.items).toEqual(res.body.items);

			const fetched = await request(app).get(`/api/plans/${res.body.id}`).set("Cookie", cookieA);
			expect(fetched.status).toBe(200);
			expect(fetched.body.items).toEqual(res.body.items);
		});

		it("stores null portions when the field is omitted", async () => {
			const app = createApp({ prisma, trustProxy: false, env: PORTION_TEST_ENV });
			const res = await request(app)
				.post("/api/plans")
				.set("Cookie", cookieA)
				.send({ recipeIds: [soupId], notes: "Default portions" });

			expect(res.status).toBe(200);
			expect(res.body.items).toEqual([itemJson(soup, soupId, 0, null)]);
			expect(await storedPortions(res.body.id, soupId)).toBeNull();
		});

		it("accepts the boundary values 1 and 20", async () => {
			const app = createApp({ prisma, trustProxy: false, env: PORTION_TEST_ENV });
			const res = await request(app)
				.post("/api/plans")
				.set("Cookie", cookieA)
				.send({ recipeIds: [stewId, saladId], portions: [1, 20] });

			expect(res.status).toBe(200);
			expect(res.body.items.map((item: { portions: number | null }) => item.portions)).toEqual([1, 20]);
		});

		it("returns 400 and does not create a plan for invalid portions", async () => {
			const app = createApp({ prisma, trustProxy: false, env: PORTION_TEST_ENV });
			const before = await prisma.plan.count();
			const payloads = [
				{ recipeIds: [stewId], portions: [0] },
				{ recipeIds: [stewId], portions: [21] },
				{ recipeIds: [stewId], portions: [-1] },
				{ recipeIds: [stewId], portions: [1.5] },
				{ recipeIds: [stewId], portions: ["4"] },
				{ recipeIds: [stewId], portions: [true] },
				{ recipeIds: [stewId], portions: [null, 2] },
				{ recipeIds: [stewId, soupId], portions: [2] },
				{ recipeIds: [stewId], portions: 4 },
			];

			for (const body of payloads) {
				const res = await request(app).post("/api/plans").set("Cookie", cookieA).send(body);
				expect(res.status).toBe(400);
				expect(res.body.error).toEqual(expect.stringContaining("portions"));
			}

			expect(await prisma.plan.count()).toBe(before);
		});
	});

	describe("PATCH /api/plans/:id/items/:recipeId", () => {
		let planId: number;

		beforeAll(async () => {
			const plan = await prisma.plan.create({
				data: {
					ownerId: (await prisma.user.findUniqueOrThrow({ where: { email: "portions-a@example.com" } })).id,
					startsOn: new Date("2026-12-07T00:00:00.000Z"),
					items: {
						create: [
							{ recipeId: stewId, dayIndex: 0, portions: 5 },
							{ recipeId: soupId, dayIndex: 1, portions: null },
						],
					},
				},
			});
			planId = plan.id;
		});

		it("returns 401 when the request is unauthenticated", async () => {
			const app = createApp({ prisma, trustProxy: false, env: PORTION_TEST_ENV });
			const res = await request(app).patch(`/api/plans/${planId}/items/${stewId}`).send({ portions: 2 });
			expect(res.status).toBe(401);
			expect(await storedPortions(planId, stewId)).toBe(5);
		});

		it("returns 403 for another user's plan and leaves portions unchanged", async () => {
			const app = createApp({ prisma, trustProxy: false, env: PORTION_TEST_ENV });
			const res = await request(app)
				.patch(`/api/plans/${planId}/items/${stewId}`)
				.set("Cookie", cookieB)
				.send({ portions: 2 });
			expect(res.status).toBe(403);
			expect(await storedPortions(planId, stewId)).toBe(5);
		});

		it("returns 404 for a missing plan or a recipe that is not on the plan", async () => {
			const app = createApp({ prisma, trustProxy: false, env: PORTION_TEST_ENV });
			const missingPlan = await request(app)
				.patch(`/api/plans/999999/items/${stewId}`)
				.set("Cookie", cookieA)
				.send({ portions: 2 });
			expect(missingPlan.status).toBe(404);

			const missingItem = await request(app)
				.patch(`/api/plans/${planId}/items/${saladId}`)
				.set("Cookie", cookieA)
				.send({ portions: 2 });
			expect(missingItem.status).toBe(404);
			expect(missingItem.body).toEqual({ error: "Plan item not found" });
		});

		it("returns 400 for invalid ids", async () => {
			const app = createApp({ prisma, trustProxy: false, env: PORTION_TEST_ENV });
			for (const url of [
				`/api/plans/abc/items/${stewId}`,
				`/api/plans/${planId}/items/nope`,
				`/api/plans/0/items/${stewId}`,
				`/api/plans/${planId}/items/0`,
				`/api/plans/1.5/items/${stewId}`,
				`/api/plans/${planId}/items/1.5`,
			]) {
				const res = await request(app).patch(url).set("Cookie", cookieA).send({ portions: 2 });
				expect(res.status).toBe(400);
			}
			expect(await storedPortions(planId, stewId)).toBe(5);
		});

		it("returns 400 for out-of-range, non-integer, and missing portions without changing the row", async () => {
			const app = createApp({ prisma, trustProxy: false, env: PORTION_TEST_ENV });
			const bodies = [
				{ portions: 0 },
				{ portions: -3 },
				{ portions: 21 },
				{ portions: 1.5 },
				{ portions: "4" },
				{ portions: true },
				{ portions: false },
				{ portions: [] },
				{ portions: {} },
				{},
				{ notes: "missing portions" },
			];

			for (const body of bodies) {
				const res = await request(app)
					.patch(`/api/plans/${planId}/items/${stewId}`)
					.set("Cookie", cookieA)
					.send(body);
				expect(res.status).toBe(400);
				expect(res.body).toEqual({ error: PLAN_ITEM_PORTIONS_ERROR });
			}

			const arrayBody = await request(app)
				.patch(`/api/plans/${planId}/items/${stewId}`)
				.set("Cookie", cookieA)
				.send([4]);
			expect(arrayBody.status).toBe(400);
			expect(arrayBody.body).toEqual({ error: "Invalid request body" });
			expect(await storedPortions(planId, stewId)).toBe(5);
		});

		it("sets 1 and 20, and null clears the override", async () => {
			const app = createApp({ prisma, trustProxy: false, env: PORTION_TEST_ENV });

			const low = await request(app)
				.patch(`/api/plans/${planId}/items/${stewId}`)
				.set("Cookie", cookieA)
				.send({ portions: 1 });
			expect(low.status).toBe(200);
			expect(low.body).toEqual(itemJson(stew, stewId, 0, 1));
			expect(await storedPortions(planId, stewId)).toBe(1);

			const high = await request(app)
				.patch(`/api/plans/${planId}/items/${soupId}`)
				.set("Cookie", cookieA)
				.send({ portions: 20 });
			expect(high.status).toBe(200);
			expect(high.body).toEqual(itemJson(soup, soupId, 1, 20));
			expect(high.body.servings).toBeNull();
			expect(await storedPortions(planId, soupId)).toBe(20);

			const cleared = await request(app)
				.patch(`/api/plans/${planId}/items/${stewId}`)
				.set("Cookie", cookieA)
				.send({ portions: null });
			expect(cleared.status).toBe(200);
			expect(cleared.body).toEqual(itemJson(stew, stewId, 0, null));
			expect(await storedPortions(planId, stewId)).toBeNull();
			expect(await storedPortions(planId, soupId)).toBe(20);

			const fetched = await request(app).get(`/api/plans/${planId}`).set("Cookie", cookieA);
			expect(fetched.body.items).toEqual([
				itemJson(stew, stewId, 0, null),
				itemJson(soup, soupId, 1, 20),
			]);
		});
	});

	describe("GET /api/plans/:id/shopping-list", () => {
		it("scales each recipe by its override and falls back to the query for the rest", async () => {
			const owner = await prisma.user.findUniqueOrThrow({
				where: { email: "portions-a@example.com" },
			});
			const plan = await prisma.plan.create({
				data: {
					ownerId: owner.id,
					startsOn: new Date("2026-12-08T00:00:00.000Z"),
					items: {
						create: [
							{ recipeId: stewId, dayIndex: 0, portions: 6 },
							{ recipeId: soupId, dayIndex: 1, portions: null },
							{ recipeId: saladId, dayIndex: 2, portions: 8 },
						],
					},
				},
			});

			const app = createApp({ prisma, trustProxy: false, env: PORTION_TEST_ENV });
			const res = await request(app)
				.get(`/api/plans/${plan.id}/shopping-list?portions=4`)
				.set("Cookie", cookieA);

			expect(res.status).toBe(200);
			expect(res.body.items).toHaveLength(5);
			expect(res.body.items).toEqual(
				expect.arrayContaining([
					line(carrotId, "portion carrot", 500, "g"),
					line(onionId, "portion onion", 8, null),
					line(saltId, "portion salt", 2, "tsp", true),
					line(stockId, "portion stock", 2, "ml"),
					line(tomatoId, "portion tomato", 6, "pc"),
				]),
			);
			for (const item of res.body.items) {
				expect(Object.keys(item).sort()).toEqual(
					["ingredientId", "isPantry", "name", "qty", "unit"].sort(),
				);
			}
		});

		it("matches plan-wide scaling when every item portions value is null", async () => {
			const owner = await prisma.user.findUniqueOrThrow({
				where: { email: "portions-a@example.com" },
			});
			const plan = await prisma.plan.create({
				data: {
					ownerId: owner.id,
					startsOn: new Date("2026-12-09T00:00:00.000Z"),
					items: {
						create: [
							{ recipeId: stewId, dayIndex: 0 },
							{ recipeId: soupId, dayIndex: 1 },
							{ recipeId: saladId, dayIndex: 2 },
						],
					},
				},
			});

			const app = createApp({ prisma, trustProxy: false, env: PORTION_TEST_ENV });
			const scaled = await request(app)
				.get(`/api/plans/${plan.id}/shopping-list?portions=4`)
				.set("Cookie", cookieA);
			expect(scaled.body.items).toEqual(
				expect.arrayContaining([
					line(carrotId, "portion carrot", 400, "g"),
					line(onionId, "portion onion", 5, null),
					line(saltId, "portion salt", 2, "tsp", true),
					line(stockId, "portion stock", 2, "ml"),
					line(tomatoId, "portion tomato", 3, "pc"),
				]),
			);
			expect(scaled.body.items).toHaveLength(5);

			const defaultPortions = await request(app)
				.get(`/api/plans/${plan.id}/shopping-list`)
				.set("Cookie", cookieA);
			expect(defaultPortions.body.items).toHaveLength(5);
			expect(defaultPortions.body.items).toEqual(
				expect.arrayContaining([
					line(carrotId, "portion carrot", 200, "g"),
					line(onionId, "portion onion", 2.5, null),
					line(saltId, "portion salt", 1, "tsp", true),
					line(stockId, "portion stock", 1, "ml"),
					line(tomatoId, "portion tomato", 1.5, "pc"),
				]),
			);
		});

		it("uses the stored override from create and returns to the plan-wide value after null clears it", async () => {
			const app = createApp({ prisma, trustProxy: false, env: PORTION_TEST_ENV });
			const created = await request(app)
				.post("/api/plans")
				.set("Cookie", cookieA)
				.send({
					recipeIds: [stewId, soupId],
					portions: [6, null],
				});
			expect(created.status).toBe(200);
			const planId = created.body.id as number;

			const overridden = await request(app)
				.get(`/api/plans/${planId}/shopping-list?portions=4`)
				.set("Cookie", cookieA);
			expect(overridden.body.items).toHaveLength(4);
			expect(overridden.body.items).toEqual(
				expect.arrayContaining([
					line(carrotId, "portion carrot", 500, "g"),
					line(onionId, "portion onion", 6, null),
					line(saltId, "portion salt", 2, "tsp", true),
					line(stockId, "portion stock", 2, "ml"),
				]),
			);

			const cleared = await request(app)
				.patch(`/api/plans/${planId}/items/${stewId}`)
				.set("Cookie", cookieA)
				.send({ portions: null });
			expect(cleared.status).toBe(200);
			expect(cleared.body.portions).toBeNull();
			expect(cleared.body.servings).toBe(2);

			const fallback = await request(app)
				.get(`/api/plans/${planId}/shopping-list?portions=4`)
				.set("Cookie", cookieA);
			expect(fallback.body.items).toHaveLength(4);
			expect(fallback.body.items).toEqual(
				expect.arrayContaining([
					line(carrotId, "portion carrot", 400, "g"),
					line(onionId, "portion onion", 4, null),
					line(saltId, "portion salt", 2, "tsp", true),
					line(stockId, "portion stock", 2, "ml"),
				]),
			);
		});
	});
});
