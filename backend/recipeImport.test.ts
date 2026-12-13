import { createHash } from "crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as fs from "fs";
import * as path from "path";
import request from "supertest";
import type { PrismaClient } from "./generated/prisma/client";
import {
	createApp,
	DEFAULT_RECIPE_IMPORT_MAX,
	DEFAULT_RECIPE_IMPORT_WINDOW_MS,
	GENERIC_SERVER_ERROR,
} from "./app";
import { COOKIE_NAME } from "./auth";
import { RECIPE_IMPORT_MESSAGES } from "./lib/recipeImport";
import type { SafeFetchOptions } from "./lib/safeFetch";

const FIXTURES = path.join(__dirname, "fixtures/recipe-import");

function sha256(value: string): string {
	return createHash("sha256").update(value).digest("hex");
}

function readFixture(name: string): string {
	return fs.readFileSync(path.join(FIXTURES, name), "utf8");
}

type MockPrisma = PrismaClient & {
	ingredient: { findMany: ReturnType<typeof vi.fn>; create: ReturnType<typeof vi.fn> };
	recipe: { create: ReturnType<typeof vi.fn> };
	$transaction: ReturnType<typeof vi.fn>;
};

function createPrisma(users: Record<string, { id: number; email: string }> = {
	[sha256("token")]: { id: 7, email: "user@example.com" },
}): MockPrisma {
	const write = () => vi.fn(async () => {
		throw new Error("recipe import must not write");
	});
	return {
		session: {
			findUnique: vi.fn(async ({ where }: { where: { tokenHash: string } }) => {
				const user = users[where.tokenHash];
				if (!user) return null;
				return {
					id: `sess-${user.id}`,
					expiresAt: new Date(Date.now() + 60_000),
					revokedAt: null,
					user: { id: user.id, email: user.email, name: "User" },
				};
			}),
			update: vi.fn(async () => ({ id: "sess" })),
		},
		ingredient: {
			findMany: vi.fn(async () => [
				{ id: 4, name: "spaghetti" },
				{ id: 9, name: "courgette" },
			]),
			create: write(),
			update: write(),
			upsert: write(),
			delete: write(),
			createMany: write(),
			updateMany: write(),
			deleteMany: write(),
		},
		recipe: {
			create: write(),
			update: write(),
			delete: write(),
			upsert: write(),
			createMany: write(),
			updateMany: write(),
			deleteMany: write(),
		},
		step: { create: write(), createMany: write(), deleteMany: write() },
		recipeIngredient: { create: write(), createMany: write(), upsert: write() },
		userIngredient: { create: write(), update: write(), delete: write(), upsert: write() },
		$transaction: vi.fn(async () => {
			throw new Error("recipe import must not open a transaction");
		}),
	} as unknown as MockPrisma;
}

function pageFetch(html: string): SafeFetchOptions {
	return {
		resolve: async () => ["93.184.216.34"],
		transport: async () => ({
			status: 200,
			headers: { "content-type": "text/html; charset=utf-8" },
			body: Buffer.from(html),
		}),
	};
}

describe("POST /api/recipes/import", () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	it("uses a one hour window of 20 imports per user", () => {
		expect(DEFAULT_RECIPE_IMPORT_WINDOW_MS).toBe(60 * 60 * 1000);
		expect(DEFAULT_RECIPE_IMPORT_MAX).toBe(20);
	});

	it("returns 401 when signed out and does not read or write", async () => {
		const prisma = createPrisma();
		const app = createApp({ prisma, trustProxy: false, recipeImportFetch: pageFetch(readFixture("simple.html")) });
		const res = await request(app).post("/api/recipes/import").send({ url: "https://recipes.example/soup" });
		expect(res.status).toBe(401);
		expect(res.body).toEqual({ error: "Authentication required" });
		expect(prisma.ingredient.findMany).not.toHaveBeenCalled();
		expect(prisma.recipe.create).not.toHaveBeenCalled();
		expect(prisma.$transaction).not.toHaveBeenCalled();
	});

	it("returns 400 for a missing or unsafe url without fetching the catalogue", async () => {
		const prisma = createPrisma();
		let fetched = 0;
		const app = createApp({
			prisma,
			trustProxy: false,
			recipeImportFetch: {
				resolve: async () => {
					fetched += 1;
					return ["93.184.216.34"];
				},
				transport: async () => {
					throw new Error("transport should not run");
				},
			},
		});
		const cookie = `${COOKIE_NAME}=token`;
		const missing = await request(app).post("/api/recipes/import").set("Cookie", cookie).send({});
		expect(missing.status).toBe(400);
		expect(missing.body.error).toBe(RECIPE_IMPORT_MESSAGES.urlRequired);

		const ftp = await request(app)
			.post("/api/recipes/import")
			.set("Cookie", cookie)
			.send({ url: "ftp://recipes.example/soup" });
		expect(ftp.status).toBe(400);
		expect(ftp.body.error).toBe(RECIPE_IMPORT_MESSAGES.invalidUrl);

		const blocked = await request(app)
			.post("/api/recipes/import")
			.set("Cookie", cookie)
			.send({ url: "http://169.254.169.254/latest/meta-data" });
		expect(blocked.status).toBe(400);
		expect(blocked.body).toEqual({ error: RECIPE_IMPORT_MESSAGES.blocked });
		expect(JSON.stringify(blocked.body)).not.toContain("169.254");
		expect(JSON.stringify(blocked.body)).not.toContain("meta-data");
		expect(fetched).toBe(0);
		expect(prisma.ingredient.findMany).not.toHaveBeenCalled();
		expect(prisma.recipe.create).not.toHaveBeenCalled();
	});

	it("returns 422 when the page has no recipe and does not write", async () => {
		const prisma = createPrisma();
		const app = createApp({
			prisma,
			trustProxy: false,
			recipeImportFetch: pageFetch(readFixture("no-recipe.html")),
		});
		const res = await request(app)
			.post("/api/recipes/import")
			.set("Cookie", `${COOKIE_NAME}=token`)
			.send({ url: "https://recipes.example/article" });
		expect(res.status).toBe(422);
		expect(res.body).toEqual({ error: RECIPE_IMPORT_MESSAGES.noRecipe });
		expect(JSON.stringify(res.body)).not.toContain("LEAKED_NO_RECIPE");
		expect(JSON.stringify(res.body)).not.toContain("<");
		expect(prisma.ingredient.findMany).not.toHaveBeenCalled();
		expect(prisma.recipe.create).not.toHaveBeenCalled();
		expect(prisma.ingredient.create).not.toHaveBeenCalled();
		expect(prisma.$transaction).not.toHaveBeenCalled();
	});

	it("returns a draft with parse and match results and does not write", async () => {
		const prisma = createPrisma();
		const app = createApp({
			prisma,
			trustProxy: false,
			recipeImportFetch: pageFetch(readFixture("simple.html")),
		});
		const res = await request(app)
			.post("/api/recipes/import")
			.set("Cookie", `${COOKIE_NAME}=token`)
			.send({ url: "https://recipes.example/spaghetti" });

		expect(res.status).toBe(200);
		expect(res.body.title).toBe("Tomato spaghetti");
		expect(res.body.description).toBe("A weeknight pasta.");
		expect(res.body.servings).toBe(4);
		expect(res.body.prepMinutes).toBe(15);
		expect(res.body.cookMinutes).toBe(20);
		expect(res.body.imageUrl).toBe("https://cdn.example.com/spaghetti.jpg");
		expect(res.body.sourceUrl).toBe("https://recipes.example/spaghetti");
		expect(res.body.steps).toEqual([
			{ n: 1, body: "Boil the pasta." },
			{ n: 2, body: "Toss and serve." },
		]);
		expect(res.body.nutrition).toEqual({
			calories: 480,
			protein: 18,
			carbohydrate: 60,
			fat: 12,
			fibre: 5,
			salt: 1,
		});
		expect(res.body.ingredients).toHaveLength(2);
		expect(res.body.ingredients[0]).toMatchObject({
			line: "200g spaghetti",
			parsed: { name: "spaghetti" },
			match: { ingredientId: 4, matchedName: "spaghetti", matchType: "exact" },
		});
		expect(res.body.ingredients[1]).toMatchObject({
			line: "2 dragonfruit",
			match: { ingredientId: null, matchedName: null, matchType: "none" },
		});
		expect(JSON.stringify(res.body)).not.toContain("LEAKED_HTML_ONLY");
		expect(res.body.html).toBeUndefined();
		expect(prisma.ingredient.findMany).toHaveBeenCalledTimes(1);
		expect(prisma.recipe.create).not.toHaveBeenCalled();
		expect(prisma.ingredient.create).not.toHaveBeenCalled();
		expect(prisma.$transaction).not.toHaveBeenCalled();
	});

	it("rate limits each user and leaves other users unaffected", async () => {
		const prisma = createPrisma({
			[sha256("token-a")]: { id: 1, email: "a@example.com" },
			[sha256("token-b")]: { id: 2, email: "b@example.com" },
		});
		let fetches = 0;
		const app = createApp({
			prisma,
			trustProxy: false,
			recipeImportRateLimit: { max: 2, windowMs: 60_000 },
			recipeImportFetch: {
				resolve: async () => ["93.184.216.34"],
				transport: async () => {
					fetches += 1;
					return {
						status: 200,
						headers: { "content-type": "text/html" },
						body: Buffer.from(readFixture("simple.html")),
					};
				},
			},
		});
		const send = (token: string) =>
			request(app)
				.post("/api/recipes/import")
				.set("Cookie", `${COOKIE_NAME}=${token}`)
				.send({ url: "https://recipes.example/spaghetti" });

		expect((await send("token-a")).status).toBe(200);
		expect((await send("token-a")).status).toBe(200);
		const limited = await send("token-a");
		expect(limited.status).toBe(429);
		expect(limited.body).toEqual({ error: RECIPE_IMPORT_MESSAGES.rateLimit });
		expect(limited.headers["ratelimit"]).toBeDefined();

		const other = await send("token-b");
		expect(other.status).toBe(200);
		expect(fetches).toBe(3);

		const signedOut = await request(app)
			.post("/api/recipes/import")
			.send({ url: "https://recipes.example/spaghetti" });
		expect(signedOut.status).toBe(401);
		expect(fetches).toBe(3);
		expect(prisma.recipe.create).not.toHaveBeenCalled();
	});

	it("returns a generic 500 when the catalogue read fails", async () => {
		const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
		const prisma = createPrisma();
		prisma.ingredient.findMany.mockRejectedValueOnce(new Error("SQLITE_CORRUPT secret /data/dev.db"));
		const app = createApp({
			prisma,
			trustProxy: false,
			recipeImportFetch: pageFetch(readFixture("simple.html")),
		});
		const res = await request(app)
			.post("/api/recipes/import")
			.set("Cookie", `${COOKIE_NAME}=token`)
			.send({ url: "https://recipes.example/spaghetti" });
		expect(res.status).toBe(500);
		expect(res.body).toEqual({ ok: false, error: GENERIC_SERVER_ERROR });
		expect(JSON.stringify(res.body)).not.toContain("SQLITE_CORRUPT");
		expect(JSON.stringify(res.body)).not.toContain("/data/dev.db");
		expect(errorSpy).toHaveBeenCalled();
		expect(prisma.recipe.create).not.toHaveBeenCalled();
	});
});
