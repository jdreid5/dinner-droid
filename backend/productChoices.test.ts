import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { execFileSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import request from "supertest";
import type { PrismaClient } from "./generated/prisma/client";
import { createPrismaClient } from "./lib/prisma";
import { createApp, GENERIC_SERVER_ERROR } from "./app";
import { COOKIE_NAME, hashPassword } from "./auth";
import { getAllRetailers } from "./lib/retailerUrlBuilder";
import { seedRetailers } from "./lib/seedRetailers";

const PRODUCT_CHOICE_TEST_ENV = {
	BUILTIN_RECIPE_ALLOWLIST: "user1@example.com,user2@example.com",
};

const BACKEND_DIR = path.resolve(__dirname);

describe("Product choices, retailer seeding, and shopping list ingredientId (SQLite integration)", () => {
	let tempDir: string;
	let dbPath: string;
	let prisma: PrismaClient;

	let userAId: number;
	let userBId: number;
	let cookieA: string;
	let cookieB: string;
	let chickenId: number;
	let onionId: number;
	let saltId: number;
	let planAId: number;

	beforeAll(async () => {
		tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "dinner-droid-test-"));
		dbPath = path.join(tempDir, "test.db");
		const databaseUrl = `file:${dbPath}`;

		// Run all Prisma migrations on a fresh temporary SQLite DB
		execFileSync("npx", ["prisma", "migrate", "deploy"], {
			cwd: BACKEND_DIR,
			env: { ...process.env, DATABASE_URL: databaseUrl },
			stdio: "pipe",
		});

		prisma = createPrismaClient(databaseUrl);
		await prisma.$connect();
		await prisma.$executeRawUnsafe("PRAGMA foreign_keys = ON;");

		const passwordHash = await hashPassword("correct-password-123");
		const userA = await prisma.user.create({
			data: { email: "user1@example.com", name: "User One", passwordHash },
		});
		const userB = await prisma.user.create({
			data: { email: "user2@example.com", name: "User Two", passwordHash },
		});
		userAId = userA.id;
		userBId = userB.id;

		const chicken = await prisma.ingredient.create({
			data: { name: "chicken breast", isPantry: false },
		});
		const onion = await prisma.ingredient.create({
			data: { name: "onions", isPantry: false },
		});
		const salt = await prisma.ingredient.create({
			data: { name: "salt", isPantry: true },
		});
		chickenId = chicken.id;
		onionId = onion.id;
		saltId = salt.id;

		const recipe = await prisma.recipe.create({
			data: {
				title: "Chicken & Onion Skillet",
				servings: 2,
				items: {
					create: [
						{ ingredientId: chickenId, qty: 400, unit: "g" },
						{ ingredientId: onionId, qty: 2, unit: null },
						{ ingredientId: saltId, qty: 1, unit: "tsp" },
					],
				},
			},
		});

		const planA = await prisma.plan.create({
			data: {
				ownerId: userAId,
				startsOn: new Date("2026-12-05T00:00:00.000Z"),
				items: { create: [{ recipeId: recipe.id, dayIndex: 0 }] },
			},
		});
		planAId = planA.id;

		// Authenticate both users via /api/auth/login to obtain real session cookies
		const app = createApp({ prisma, trustProxy: false, env: PRODUCT_CHOICE_TEST_ENV });
		const loginA = await request(app)
			.post("/api/auth/login")
			.send({ email: "user1@example.com", password: "correct-password-123" });
		const loginB = await request(app)
			.post("/api/auth/login")
			.send({ email: "user2@example.com", password: "correct-password-123" });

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
		if (prisma) {
			await prisma.$disconnect();
		}
		if (tempDir) {
			fs.rmSync(tempDir, { recursive: true, force: true });
		}
	});

	beforeEach(async () => {
		await prisma.userProductChoice.deleteMany({});
		await prisma.retailerProduct.deleteMany({});
	});

	describe("retailer migration seeding and idempotency", () => {
		it("seeds all six UK retailers via migration with matching slugs, names, and search templates", async () => {
			const dbRetailers = await prisma.retailer.findMany({ orderBy: { id: "asc" } });
			const expected = getAllRetailers();

			expect(dbRetailers).toHaveLength(6);
			expect(
				dbRetailers.map((r) => ({
					slug: r.slug,
					name: r.name,
					searchUrlTemplate: r.searchUrlTemplate,
				})),
			).toEqual(expected);
		});

		it("keeps retailer seeding additive and idempotent when seedRetailers runs repeatedly", async () => {
			const before = await prisma.retailer.findMany({ orderBy: { id: "asc" } });
			await seedRetailers(prisma);
			await seedRetailers(prisma);
			const after = await prisma.retailer.findMany({ orderBy: { id: "asc" } });

			expect(after.map((r) => r.id)).toEqual(before.map((r) => r.id));
			expect(after.map((r) => r.slug)).toEqual(before.map((r) => r.slug));
		});
	});

	describe("shopping list ingredientId", () => {
		it("returns ingredientId alongside name, qty, unit, and isPantry", async () => {
			const app = createApp({ prisma, trustProxy: false, env: PRODUCT_CHOICE_TEST_ENV });
			const res = await request(app)
				.get(`/api/plans/${planAId}/shopping-list?portions=4`)
				.set("Cookie", cookieA);

			expect(res.status).toBe(200);
			expect(res.body.items).toEqual(
				expect.arrayContaining([
					{
						ingredientId: chickenId,
						name: "chicken breast",
						qty: 800,
						unit: "g",
						isPantry: false,
					},
					{
						ingredientId: onionId,
						name: "onions",
						qty: 4,
						unit: null,
						isPantry: false,
					},
					{
						ingredientId: saltId,
						name: "salt",
						qty: 2,
						unit: "tsp",
						isPantry: true,
					},
				]),
			);
		});
	});

	describe("authentication (401)", () => {
		it("returns 401 for unauthenticated requests to all product-choice endpoints", async () => {
			const app = createApp({ prisma, trustProxy: false, env: PRODUCT_CHOICE_TEST_ENV });

			const getAll = await request(app).get("/api/product-choices");
			expect(getAll.status).toBe(401);

			const getOne = await request(app).get(`/api/product-choices/${chickenId}/tesco`);
			expect(getOne.status).toBe(401);

			const putRes = await request(app).put("/api/product-choices").send({
				ingredientId: chickenId,
				retailerSlug: "tesco",
				productUrl: "https://www.tesco.com/groceries/en-GB/products/299608538",
			});
			expect(putRes.status).toBe(401);

			const delRes = await request(app).delete(`/api/product-choices/${chickenId}/tesco`);
			expect(delRes.status).toBe(401);

			// Invalid session cookie also gets 401
			const invalidCookie = await request(app)
				.get("/api/product-choices")
				.set("Cookie", `${COOKIE_NAME}=invalid-token`);
			expect(invalidCookie.status).toBe(401);
		});
	});

	describe("upsert, retrieval, clearing, and cross-user isolation", () => {
		it("creates, retrieves, updates (upserts against unique constraint), and clears a product choice", async () => {
			const app = createApp({ prisma, trustProxy: false, env: PRODUCT_CHOICE_TEST_ENV });

			// 1. Initial create
			const created = await request(app)
				.put("/api/product-choices")
				.set("Cookie", cookieA)
				.send({
					ingredientId: chickenId,
					retailerSlug: "tesco",
					productUrl: "https://www.tesco.com/groceries/en-GB/products/299608538?utm=1",
					label: "Free range 650g",
				});

			expect(created.status).toBe(200);
			expect(created.body.choice).toMatchObject({
				ingredientId: chickenId,
				retailerSlug: "tesco",
				label: "Free range 650g",
				product: {
					productId: "299608538",
					name: "Tesco product 299608538",
					productUrl: "https://www.tesco.com/groceries/en-GB/products/299608538",
				},
			});

			// 2. Get list (filtered by retailer & ingredientIds)
			const listed = await request(app)
				.get(`/api/product-choices?retailer=tesco&ingredientIds=${chickenId},${onionId}`)
				.set("Cookie", cookieA);
			expect(listed.status).toBe(200);
			expect(listed.body.choices).toHaveLength(1);
			expect(listed.body.choices[0].product.productId).toBe("299608538");

			// 3. Get single choice
			const single = await request(app)
				.get(`/api/product-choices/${chickenId}/tesco`)
				.set("Cookie", cookieA);
			expect(single.status).toBe(200);
			expect(single.body.choice.product.productId).toBe("299608538");

			// 4. Upsert same (user, ingredient, retailer) with a new Tesco product URL
			const updated = await request(app)
				.put("/api/product-choices")
				.set("Cookie", cookieA)
				.send({
					ingredientId: chickenId,
					retailerSlug: "tesco",
					productUrl: "https://www.tesco.com/shop/en-GB/products/323315727",
					label: "Finest fillets",
				});

			expect(updated.status).toBe(200);
			expect(updated.body.choice).toMatchObject({
				ingredientId: chickenId,
				retailerSlug: "tesco",
				label: "Finest fillets",
				product: {
					productId: "323315727",
					productUrl: "https://www.tesco.com/shop/en-GB/products/323315727",
				},
			});

			// Confirm unique constraint updated in place rather than duplicating rows
			const choiceCount = await prisma.userProductChoice.count({
				where: { userId: userAId, ingredientId: chickenId },
			});
			expect(choiceCount).toBe(1);

			// 5. Upsert same product ID again (tests RetailerProduct unique constraint)
			const sameProductAgain = await request(app)
				.put("/api/product-choices")
				.set("Cookie", cookieA)
				.send({
					ingredientId: chickenId,
					retailerSlug: "tesco",
					productUrl: "https://www.tesco.com/shop/en-GB/products/323315727",
					label: null,
				});
			expect(sameProductAgain.status).toBe(200);
			expect(sameProductAgain.body.choice.label).toBeNull();

			const productRows = await prisma.retailerProduct.findMany({
				where: { productId: "323315727" },
			});
			expect(productRows).toHaveLength(1);

			// 6. Clear the choice
			const cleared = await request(app)
				.delete(`/api/product-choices/${chickenId}/tesco`)
				.set("Cookie", cookieA);
			expect(cleared.status).toBe(200);
			expect(cleared.body).toEqual({
				ok: true,
				ingredientId: chickenId,
				retailerSlug: "tesco",
			});

			// 7. Subsequent GET returns null, second DELETE returns 404
			const afterClear = await request(app)
				.get(`/api/product-choices/${chickenId}/tesco`)
				.set("Cookie", cookieA);
			expect(afterClear.status).toBe(200);
			expect(afterClear.body).toEqual({ choice: null });

			const secondDelete = await request(app)
				.delete(`/api/product-choices/${chickenId}/tesco`)
				.set("Cookie", cookieA);
			expect(secondDelete.status).toBe(404);
		});

		it("enforces strict cross-user isolation for reads, writes, labels, and deletes", async () => {
			const app = createApp({ prisma, trustProxy: false, env: PRODUCT_CHOICE_TEST_ENV });

			// User A pins a Tesco product with a private label
			const userAPut = await request(app)
				.put("/api/product-choices")
				.set("Cookie", cookieA)
				.send({
					ingredientId: chickenId,
					retailerSlug: "tesco",
					productUrl: "https://www.tesco.com/groceries/en-GB/products/299608538",
					label: "User A private choice",
				});
			expect(userAPut.status).toBe(200);

			// User B cannot see User A's choice in list or single GET
			const userBList = await request(app).get("/api/product-choices").set("Cookie", cookieB);
			expect(userBList.status).toBe(200);
			expect(userBList.body.choices).toEqual([]);

			const userBSingle = await request(app)
				.get(`/api/product-choices/${chickenId}/tesco`)
				.set("Cookie", cookieB);
			expect(userBSingle.status).toBe(200);
			expect(userBSingle.body).toEqual({ choice: null });

			// User B cannot delete User A's choice
			const userBDelete = await request(app)
				.delete(`/api/product-choices/${chickenId}/tesco`)
				.set("Cookie", cookieB);
			expect(userBDelete.status).toBe(404);

			// User B pins the exact same Tesco product with their own label
			const userBPut = await request(app)
				.put("/api/product-choices")
				.set("Cookie", cookieB)
				.send({
					ingredientId: chickenId,
					retailerSlug: "tesco",
					productUrl: "https://www.tesco.com/groceries/en-GB/products/299608538",
					label: "User B organic choice",
				});
			expect(userBPut.status).toBe(200);
			expect(userBPut.body.choice.label).toBe("User B organic choice");

			// User A's choice and label remain completely untouched
			const userACheck = await request(app)
				.get(`/api/product-choices/${chickenId}/tesco`)
				.set("Cookie", cookieA);
			expect(userACheck.status).toBe(200);
			expect(userACheck.body.choice.label).toBe("User A private choice");

			// User B deleting their own choice does not affect User A's choice
			const userBDeleteOwn = await request(app)
				.delete(`/api/product-choices/${chickenId}/tesco`)
				.set("Cookie", cookieB);
			expect(userBDeleteOwn.status).toBe(200);

			const userAStillExists = await request(app)
				.get(`/api/product-choices/${chickenId}/tesco`)
				.set("Cookie", cookieA);
			expect(userAStillExists.status).toBe(200);
			expect(userAStillExists.body.choice.product.productId).toBe("299608538");
		});
	});

	describe("ON DELETE SET NULL behaviour", () => {
		it("sets retailerProductId to NULL when the RetailerProduct row is deleted and falls back cleanly in API reads", async () => {
			const app = createApp({ prisma, trustProxy: false, env: PRODUCT_CHOICE_TEST_ENV });

			const created = await request(app)
				.put("/api/product-choices")
				.set("Cookie", cookieA)
				.send({
					ingredientId: chickenId,
					retailerSlug: "ocado",
					productUrl:
						"https://www.ocado.com/products/ocado-british-chicken-breast-fillets/57453011",
					label: "Ocado fillets",
				});
			expect(created.status).toBe(200);
			const productDbId = created.body.choice.product.id as number;

			// Delete the RetailerProduct row directly
			await prisma.retailerProduct.delete({ where: { id: productDbId } });

			// Verify ON DELETE SET NULL preserved the UserProductChoice row with retailerProductId = null
			const rawChoices = await prisma.userProductChoice.findMany({
				where: { userId: userAId, ingredientId: chickenId },
			});
			expect(rawChoices).toHaveLength(1);
			expect(rawChoices[0]?.retailerProductId).toBeNull();

			// API GET endpoints treat null retailerProductId as no active pin (allowing UI search fallback)
			const listRes = await request(app)
				.get("/api/product-choices?retailer=ocado")
				.set("Cookie", cookieA);
			expect(listRes.status).toBe(200);
			expect(listRes.body.choices).toEqual([]);

			const singleRes = await request(app)
				.get(`/api/product-choices/${chickenId}/ocado`)
				.set("Cookie", cookieA);
			expect(singleRes.status).toBe(200);
			expect(singleRes.body).toEqual({ choice: null });
		});
	});

	describe("validation, rate limiting, and generic 500 handling", () => {
		it("returns 400 for invalid URLs, wrong hosts, http URLs, bad params, and 404 for unknown ingredient", async () => {
			const app = createApp({ prisma, trustProxy: false, env: PRODUCT_CHOICE_TEST_ENV });

			const wrongHost = await request(app)
				.put("/api/product-choices")
				.set("Cookie", cookieA)
				.send({
					ingredientId: chickenId,
					retailerSlug: "tesco",
					productUrl: "https://www.ocado.com/products/chicken/57453011",
				});
			expect(wrongHost.status).toBe(400);

			const httpUrl = await request(app)
				.put("/api/product-choices")
				.set("Cookie", cookieA)
				.send({
					ingredientId: chickenId,
					retailerSlug: "tesco",
					productUrl: "http://www.tesco.com/groceries/en-GB/products/299608538",
				});
			expect(httpUrl.status).toBe(400);

			const badRetailer = await request(app)
				.put("/api/product-choices")
				.set("Cookie", cookieA)
				.send({
					ingredientId: chickenId,
					retailerSlug: "unknown-store",
					productUrl: "https://www.tesco.com/groceries/en-GB/products/299608538",
				});
			expect(badRetailer.status).toBe(400);

			const badIngredientId = await request(app)
				.put("/api/product-choices")
				.set("Cookie", cookieA)
				.send({
					ingredientId: -5,
					retailerSlug: "tesco",
					productUrl: "https://www.tesco.com/groceries/en-GB/products/299608538",
				});
			expect(badIngredientId.status).toBe(400);

			const badLabel = await request(app)
				.put("/api/product-choices")
				.set("Cookie", cookieA)
				.send({
					ingredientId: chickenId,
					retailerSlug: "tesco",
					productUrl: "https://www.tesco.com/groceries/en-GB/products/299608538",
					label: "x".repeat(121),
				});
			expect(badLabel.status).toBe(400);

			const missingIngredient = await request(app)
				.put("/api/product-choices")
				.set("Cookie", cookieA)
				.send({
					ingredientId: 999999,
					retailerSlug: "tesco",
					productUrl: "https://www.tesco.com/groceries/en-GB/products/299608538",
				});
			expect(missingIngredient.status).toBe(404);

			const badQueryRetailer = await request(app)
				.get("/api/product-choices?retailer=lidl")
				.set("Cookie", cookieA);
			expect(badQueryRetailer.status).toBe(400);

			const badQueryIds = await request(app)
				.get("/api/product-choices?ingredientIds=1,abc")
				.set("Cookie", cookieA);
			expect(badQueryIds.status).toBe(400);

			const badSingleParams = await request(app)
				.get("/api/product-choices/not-a-num/tesco")
				.set("Cookie", cookieA);
			expect(badSingleParams.status).toBe(400);

			const badDeleteRetailer = await request(app)
				.delete(`/api/product-choices/${chickenId}/lidl`)
				.set("Cookie", cookieA);
			expect(badDeleteRetailer.status).toBe(400);
		});

		it("rate-limits product-choice mutations with JSON 429", async () => {
			const app = createApp({
				prisma,
				trustProxy: false,
				env: PRODUCT_CHOICE_TEST_ENV,
				productChoiceRateLimit: { max: 2, windowMs: 60_000 },
			});

			const payload = {
				ingredientId: chickenId,
				retailerSlug: "tesco",
				productUrl: "https://www.tesco.com/groceries/en-GB/products/299608538",
			};

			const r1 = await request(app)
				.put("/api/product-choices")
				.set("Cookie", cookieA)
				.send(payload);
			const r2 = await request(app)
				.put("/api/product-choices")
				.set("Cookie", cookieA)
				.send(payload);
			const r3 = await request(app)
				.put("/api/product-choices")
				.set("Cookie", cookieA)
				.send(payload);

			expect(r1.status).toBe(200);
			expect(r2.status).toBe(200);
			expect(r3.status).toBe(429);
			expect(r3.body).toEqual({
				error: "Too many product choice requests. Please try again later.",
			});
			expect(r3.headers["ratelimit"]).toBeDefined();
		});

		it("returns generic 500 without leaking internal DB errors", async () => {
			const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
			const findManySpy = vi
				.spyOn(prisma.userProductChoice, "findMany")
				.mockRejectedValueOnce(new Error("SQLITE_CORRUPT: secret internal path /data/dev.db"));

			try {
				const app = createApp({ prisma, trustProxy: false, env: PRODUCT_CHOICE_TEST_ENV });
				const res = await request(app).get("/api/product-choices").set("Cookie", cookieA);

				expect(res.status).toBe(500);
				expect(res.body).toEqual({ ok: false, error: GENERIC_SERVER_ERROR });
				expect(JSON.stringify(res.body)).not.toContain("SQLITE_CORRUPT");
				expect(JSON.stringify(res.body)).not.toContain("/data/dev.db");
			} finally {
				findManySpy.mockRestore();
				errorSpy.mockRestore();
			}
		});
	});
});
