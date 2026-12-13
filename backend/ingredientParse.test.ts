import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { execFileSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import request from "supertest";
import type { PrismaClient } from "./generated/prisma/client";
import {
	createApp,
	DEFAULT_INGREDIENT_PARSE_MAX,
	DEFAULT_INGREDIENT_PARSE_WINDOW_MS,
	GENERIC_SERVER_ERROR,
} from "./app";
import { COOKIE_NAME, hashPassword } from "./auth";
import {
	MAX_INGREDIENT_PARSE_LINE_LENGTH,
	MAX_INGREDIENT_PARSE_LINES,
	parseIngredientLines,
	validateIngredientParseBody,
} from "./lib/ingredientParse";
import { createPrismaClient } from "./lib/prisma";

const BACKEND_DIR = path.resolve(__dirname);

describe("validateIngredientParseBody", () => {
	it("accepts a string array and ignores unknown fields", () => {
		expect(validateIngredientParseBody({ lines: ["200g spaghetti", "salt"], extra: true })).toEqual({
			ok: true,
			lines: ["200g spaghetti", "salt"],
		});
	});

	it("accepts an empty array", () => {
		expect(validateIngredientParseBody({ lines: [] })).toEqual({ ok: true, lines: [] });
	});

	it("rejects a missing or non-array lines field", () => {
		expect(validateIngredientParseBody(undefined).ok).toBe(false);
		expect(validateIngredientParseBody(null).ok).toBe(false);
		expect(validateIngredientParseBody(["salt"]).ok).toBe(false);
		expect(validateIngredientParseBody({}).ok).toBe(false);
		expect(validateIngredientParseBody({ lines: "salt" })).toEqual({
			ok: false,
			error: "lines must be an array of strings",
		});
		expect(validateIngredientParseBody({ lines: ["salt", 1] }).ok).toBe(false);
		expect(validateIngredientParseBody({ lines: [null] }).ok).toBe(false);
	});

	it("rejects more than 100 lines or a line over 300 characters", () => {
		expect(MAX_INGREDIENT_PARSE_LINES).toBe(100);
		expect(MAX_INGREDIENT_PARSE_LINE_LENGTH).toBe(300);
		const tooMany = validateIngredientParseBody({ lines: Array.from({ length: 101 }, () => "salt") });
		expect(tooMany).toEqual({ ok: false, error: "lines cannot exceed 100 items" });
		const exact = validateIngredientParseBody({ lines: ["a".repeat(300)] });
		expect(exact.ok).toBe(true);
		const tooLong = validateIngredientParseBody({ lines: ["a".repeat(301)] });
		expect(tooLong).toEqual({
			ok: false,
			error: "each line must be at most 300 characters",
		});
	});
});

describe("parseIngredientLines", () => {
	it("keeps result order and does not match a blank name", () => {
		const results = parseIngredientLines(
			["200g spaghetti", "", "zucchini"],
			[
				{ id: 4, name: "spaghetti" },
				{ id: 9, name: "courgette" },
			],
		);
		expect(results).toHaveLength(3);
		expect(results[0]?.match).toMatchObject({ ingredientId: 4, matchType: "exact" });
		expect(results[1]?.parsed.name).toBe("");
		expect(results[1]?.match.matchType).toBe("none");
		expect(results[2]?.match).toMatchObject({ ingredientId: 9, matchType: "synonym" });
	});
});

function authedPrisma(catalogue: Array<{ id: number; name: string }> = []) {
	return {
		session: {
			findUnique: vi.fn().mockResolvedValue({
				id: "sess_1",
				expiresAt: new Date(Date.now() + 60_000),
				revokedAt: null,
				user: { id: 1, email: "user@example.com", name: "User" },
			}),
			update: vi.fn().mockResolvedValue({ id: "sess_1" }),
		},
		ingredient: {
			findMany: vi.fn().mockResolvedValue(catalogue),
			create: vi.fn(),
			update: vi.fn(),
			upsert: vi.fn(),
			delete: vi.fn(),
			createMany: vi.fn(),
			updateMany: vi.fn(),
			deleteMany: vi.fn(),
		},
	} as unknown as PrismaClient & {
		ingredient: { findMany: ReturnType<typeof vi.fn>; create: ReturnType<typeof vi.fn> };
	};
}

describe("POST /api/ingredients/parse", () => {
	it("returns 401 when signed out and does not read the catalogue", async () => {
		const prisma = authedPrisma([{ id: 1, name: "salt" }]);
		const app = createApp({ prisma, trustProxy: false });
		const res = await request(app).post("/api/ingredients/parse").send({ lines: ["salt"] });
		expect(res.status).toBe(401);
		expect(res.body).toEqual({ error: "Authentication required" });
		expect(prisma.ingredient.findMany).not.toHaveBeenCalled();
		expect(prisma.ingredient.create).not.toHaveBeenCalled();
	});

	it("returns 401 for an expired or revoked session", async () => {
		const prisma = authedPrisma();
		prisma.session.findUnique.mockResolvedValueOnce({
			id: "sess_1",
			expiresAt: new Date(Date.now() - 1000),
			revokedAt: null,
			user: { id: 1, email: "user@example.com", name: "User" },
		});
		const app = createApp({ prisma, trustProxy: false });
		const expired = await request(app)
			.post("/api/ingredients/parse")
			.set("Cookie", `${COOKIE_NAME}=token`)
			.send({ lines: ["salt"] });
		expect(expired.status).toBe(401);
		expect(expired.body.error).toBe("Session expired or invalid");

		prisma.session.findUnique.mockResolvedValueOnce(null);
		const missing = await request(app)
			.post("/api/ingredients/parse")
			.set("Cookie", `${COOKIE_NAME}=token`)
			.send({ lines: ["salt"] });
		expect(missing.status).toBe(401);
		expect(prisma.ingredient.findMany).not.toHaveBeenCalled();
	});

	it("returns parsed lines and matches for a signed-in user", async () => {
		const prisma = authedPrisma([
			{ id: 3, name: "chicken breast" },
			{ id: 8, name: "courgette" },
			{ id: 11, name: "chopped tomatoes" },
		]);
		const app = createApp({ prisma, trustProxy: false });
		const res = await request(app)
			.post("/api/ingredients/parse")
			.set("Cookie", `${COOKIE_NAME}=token`)
			.send({
				lines: ["2 chicken breasts", "zucchini", "2 x 400g tins chopped tomatoes", "mystery dust"],
			});

		expect(res.status).toBe(200);
		expect(res.body.results).toHaveLength(4);
		expect(res.body.results[0].parsed).toMatchObject({ quantity: 2, name: "chicken breasts" });
		expect(res.body.results[0].match).toMatchObject({
			ingredientId: 3,
			matchedName: "chicken breast",
			matchType: "plural",
		});
		expect(res.body.results[1].match).toMatchObject({
			ingredientId: 8,
			matchedName: "courgette",
			matchType: "synonym",
		});
		expect(res.body.results[2].parsed).toMatchObject({
			quantity: 2,
			unit: "tin",
			name: "chopped tomatoes",
		});
		expect(res.body.results[2].match.matchType).toBe("exact");
		expect(res.body.results[3].match).toEqual({
			ingredientId: null,
			matchedName: null,
			confidence: 0,
			matchType: "none",
		});
		expect(prisma.ingredient.create).not.toHaveBeenCalled();
		expect(prisma.ingredient.update).not.toHaveBeenCalled();
		expect(prisma.ingredient.delete).not.toHaveBeenCalled();
		expect(prisma.ingredient.upsert).not.toHaveBeenCalled();
	});

	it("returns 400 for an invalid body and does not query ingredients", async () => {
		const prisma = authedPrisma();
		const app = createApp({ prisma, trustProxy: false });
		const cookie = `${COOKIE_NAME}=token`;
		const cases = [
			{},
			{ lines: "salt" },
			{ lines: [1] },
			{ lines: Array.from({ length: MAX_INGREDIENT_PARSE_LINES + 1 }, () => "salt") },
			{ lines: ["x".repeat(MAX_INGREDIENT_PARSE_LINE_LENGTH + 1)] },
		];
		for (const body of cases) {
			const res = await request(app).post("/api/ingredients/parse").set("Cookie", cookie).send(body);
			expect(res.status).toBe(400);
			expect(typeof res.body.error).toBe("string");
		}
		expect(prisma.ingredient.findMany).not.toHaveBeenCalled();
	});

	it("accepts 100 lines and a 300 character line", async () => {
		const prisma = authedPrisma([]);
		const app = createApp({ prisma, trustProxy: false });
		const cookie = `${COOKIE_NAME}=token`;
		const many = await request(app)
			.post("/api/ingredients/parse")
			.set("Cookie", cookie)
			.send({ lines: Array.from({ length: 100 }, (_value, index) => `line ${index} salt`) });
		expect(many.status).toBe(200);
		expect(many.body.results).toHaveLength(100);

		const exact = await request(app)
			.post("/api/ingredients/parse")
			.set("Cookie", cookie)
			.send({ lines: ["a".repeat(300)] });
		expect(exact.status).toBe(200);
		expect(exact.body.results[0].parsed.original).toHaveLength(300);
	});

	it("rate limits with JSON 429 using the same window shape as other limits", async () => {
		expect(DEFAULT_INGREDIENT_PARSE_WINDOW_MS).toBe(15 * 60 * 1000);
		expect(DEFAULT_INGREDIENT_PARSE_MAX).toBe(60);
		const prisma = authedPrisma();
		const app = createApp({
			prisma,
			trustProxy: false,
			ingredientParseRateLimit: { max: 2, windowMs: 60_000 },
		});
		const send = () => request(app).post("/api/ingredients/parse").send({ lines: ["salt"] });
		expect((await send()).status).toBe(401);
		expect((await send()).status).toBe(401);
		const limited = await send();
		expect(limited.status).toBe(429);
		expect(limited.body).toEqual({
			error: "Too many ingredient parse requests. Please try again later.",
		});
		expect(limited.headers["ratelimit"]).toBeDefined();
		expect(prisma.ingredient.findMany).not.toHaveBeenCalled();
	});

	it("returns a generic 500 when the catalogue read fails", async () => {
		const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
		const prisma = authedPrisma();
		prisma.ingredient.findMany.mockRejectedValueOnce(
			new Error("SQLITE_CORRUPT: secret internal path /data/dev.db"),
		);
		try {
			const app = createApp({ prisma, trustProxy: false });
			const res = await request(app)
				.post("/api/ingredients/parse")
				.set("Cookie", `${COOKIE_NAME}=token`)
				.send({ lines: ["salt"] });
			expect(res.status).toBe(500);
			expect(res.body).toEqual({ ok: false, error: GENERIC_SERVER_ERROR });
			expect(JSON.stringify(res.body)).not.toContain("SQLITE_CORRUPT");
			expect(JSON.stringify(res.body)).not.toContain("/data/dev.db");
		} finally {
			errorSpy.mockRestore();
		}
	});
});

describe("POST /api/ingredients/parse (SQLite, no writes)", () => {
	let tempDir: string;
	let prisma: PrismaClient;
	let cookie: string;
	let ingredientSnapshot: Array<{ id: number; name: string; isPantry: boolean; notes: string | null }>;

	beforeAll(async () => {
		tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "dinner-droid-parse-"));
		const databaseUrl = `file:${path.join(tempDir, "test.db")}`;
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
			data: { email: "parser@example.com", passwordHash },
		});
		await prisma.ingredient.createMany({
			data: [
				{ name: "chicken breast", isPantry: false },
				{ name: "courgette", isPantry: false },
				{ name: "chopped tomatoes", isPantry: false },
				{ name: "salt", isPantry: true },
			],
		});

		const app = createApp({ prisma, trustProxy: false });
		const login = await request(app)
			.post("/api/auth/login")
			.send({ email: "parser@example.com", password: "correct-password-123" });
		const header = (login.headers["set-cookie"] as unknown as string[] | undefined)?.[0] ?? "";
		cookie = header.split(";")[0] ?? "";
		expect(cookie).toContain(`${COOKIE_NAME}=`);
		ingredientSnapshot = await prisma.ingredient.findMany({
			orderBy: { id: "asc" },
			select: { id: true, name: true, isPantry: true, notes: true },
		});
	});

	afterAll(async () => {
		if (prisma) await prisma.$disconnect();
		if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
	});

	it("matches against the catalogue and does not write any ingredient or recipe row", async () => {
		const before = {
			ingredients: ingredientSnapshot,
			recipes: await prisma.recipe.count(),
			users: await prisma.user.count(),
			choices: await prisma.userProductChoice.count(),
			sessions: await prisma.session.count(),
		};

		const guarded = new Proxy(prisma, {
			get(target, prop, receiver) {
				if (prop === "$executeRaw" || prop === "$executeRawUnsafe") {
					return () => Promise.reject(new Error(`unexpected ${String(prop)}`));
				}
				const value = Reflect.get(target, prop, receiver);
				if (prop === "session" || typeof value !== "object" || value === null) return value;
				return new Proxy(value, {
					get(model, method, modelReceiver) {
						const fn = Reflect.get(model, method, modelReceiver);
						if (
							typeof method === "string" &&
							["create", "createMany", "update", "updateMany", "delete", "deleteMany", "upsert"].includes(
								method,
							)
						) {
							return () => Promise.reject(new Error(`unexpected write ${String(prop)}.${method}`));
						}
						return typeof fn === "function" ? fn.bind(model) : fn;
					},
				});
			},
		});

		const app = createApp({ prisma: guarded, trustProxy: false });
		const res = await request(app)
			.post("/api/ingredients/parse")
			.set("Cookie", cookie)
			.send({
				lines: [
					"2 chicken breasts",
					"1 courgette",
					"zucchini",
					"2 x 400g tins chopped tomatoes",
					"salt and pepper",
					"",
					"not a real ingredient xyz",
				],
			});

		expect(res.status).toBe(200);
		expect(res.body.results.map((row: { match: { matchType: string; matchedName: string | null } }) => ({
			matchType: row.match.matchType,
			matchedName: row.match.matchedName,
		}))).toEqual([
			{ matchType: "plural", matchedName: "chicken breast" },
			{ matchType: "exact", matchedName: "courgette" },
			{ matchType: "synonym", matchedName: "courgette" },
			{ matchType: "exact", matchedName: "chopped tomatoes" },
			{ matchType: "none", matchedName: null },
			{ matchType: "none", matchedName: null },
			{ matchType: "none", matchedName: null },
		]);

		const afterIngredients = await prisma.ingredient.findMany({
			orderBy: { id: "asc" },
			select: { id: true, name: true, isPantry: true, notes: true },
		});
		expect(afterIngredients).toEqual(before.ingredients);
		expect(await prisma.recipe.count()).toBe(before.recipes);
		expect(await prisma.user.count()).toBe(before.users);
		expect(await prisma.userProductChoice.count()).toBe(before.choices);
		expect(await prisma.session.count()).toBe(before.sessions);
	});
});
