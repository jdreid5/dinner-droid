import express from "express";
import type { AddressInfo } from "net";
import type { Server } from "http";
import type { PrismaClient } from "./generated/prisma/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	createImportRouter,
	IMPORT_LIMITS,
	validateImportPayload,
} from "./import";

const TEST_IMPORT_SECRET = "test-import-secret-token";

function createMockPrisma() {
	let nextTagId = 1;
	let nextIngId = 1;
	const tagIds = new Map<string, number>();
	const ingIds = new Map<string, number>();

	const mock = {
		tag: {
			upsert: vi.fn(async ({ where }: { where: { slug: string } }) => {
				let id = tagIds.get(where.slug);
				if (id === undefined) {
					id = nextTagId++;
					tagIds.set(where.slug, id);
				}
				return { id };
			}),
		},
		ingredient: {
			upsert: vi.fn(async ({ where }: { where: { name: string } }) => {
				let id = ingIds.get(where.name);
				if (id === undefined) {
					id = nextIngId++;
					ingIds.set(where.name, id);
				}
				return { id };
			}),
		},
		recipe: {
			create: vi.fn(async ({ data }: { data: { title: string } }) => ({
				id: 42,
				title: data.title,
			})),
		},
		recipeTag: {
			create: vi.fn(async () => ({})),
		},
		recipeIngredient: {
			upsert: vi.fn(async () => ({})),
		},
	};

	return mock;
}

describe("validateImportPayload", () => {
	it("accepts a minimal valid payload", () => {
		const res = validateImportPayload({ title: "  Tomato Pasta  " });

		expect(res).toEqual({
			ok: true,
			data: {
				title: "Tomato Pasta",
				sourceUrl: null,
				imageUrl: null,
				tags: [],
				servings: null,
				cookMinutes: null,
				calories: null,
				protein: null,
				carbohydrate: null,
				fat: null,
				fibre: null,
				salt: null,
				notes: null,
				steps: [],
				ingredients: [],
			},
		});
	});

	it("accepts a full valid payload and normalizes fields", () => {
		const res = validateImportPayload({
			title: "Speedy Prawn Linguine",
			sourceUrl: "https://example.com/recipes/prawn-linguine?ref=1",
			imageUrl: "http://cdn.example.com/images/linguine.jpg",
			tags: ["Fish", " quick ", "fish"],
			servings: 2,
			cookMinutes: 20,
			calories: 540,
			protein: 32.5,
			carbohydrate: 64,
			fat: 14.2,
			fibre: 4.5,
			salt: 1.3,
			notes: "  Serve immediately  ",
			steps: [
				{
					n: 1,
					body: "  Boil pasta.  ",
					imageUrl: "https://cdn.example.com/step-1.png",
				},
				{ n: 2, body: "Toss with prawns and garlic." },
			],
			ingredients: [
				{ name: " Linguine ", qty: 180, unit: " G ", isPantry: false },
				{ name: "Olive Oil", qty: 1, unit: "TBSP", isPantry: true },
				{ name: "Lemon", qty: null, unit: "", altText: " 1 lemon " },
			],
		});

		expect(res).toEqual({
			ok: true,
			data: {
				title: "Speedy Prawn Linguine",
				sourceUrl: "https://example.com/recipes/prawn-linguine?ref=1",
				imageUrl: "http://cdn.example.com/images/linguine.jpg",
				tags: ["fish", "quick"],
				servings: 2,
				cookMinutes: 20,
				calories: 540,
				protein: 32.5,
				carbohydrate: 64,
				fat: 14.2,
				fibre: 4.5,
				salt: 1.3,
				notes: "Serve immediately",
				steps: [
					{
						n: 1,
						body: "Boil pasta.",
						imageUrl: "https://cdn.example.com/step-1.png",
					},
					{
						n: 2,
						body: "Toss with prawns and garlic.",
						imageUrl: null,
					},
				],
				ingredients: [
					{
						name: "linguine",
						qty: 180,
						unit: "g",
						altText: null,
						isPantry: false,
					},
					{
						name: "olive oil",
						qty: 1,
						unit: "tbsp",
						altText: null,
						isPantry: true,
					},
					{
						name: "lemon",
						qty: null,
						unit: null,
						altText: "1 lemon",
						isPantry: false,
					},
				],
			},
		});
	});

	it("rejects non-object bodies and invalid titles", () => {
		expect(validateImportPayload(null).ok).toBe(false);
		expect(validateImportPayload([]).ok).toBe(false);
		expect(validateImportPayload("hello").ok).toBe(false);
		expect(validateImportPayload({}).ok).toBe(false);
		expect(validateImportPayload({ title: "   " }).ok).toBe(false);
		expect(validateImportPayload({ title: 123 }).ok).toBe(false);
		expect(
			validateImportPayload({
				title: "a".repeat(IMPORT_LIMITS.maxTitleLength + 1),
			}).ok,
		).toBe(false);
	});

	it.each([
		"javascript:alert(1)",
		"JAVASCRIPT:alert(1)",
		"data:text/html,<script>alert(1)</script>",
		"data:image/svg+xml,<svg onload=alert(1)>",
		"file:///etc/passwd",
		"ftp://example.com/image.jpg",
		"vbscript:msgbox(1)",
		"//evil.example.com/image.png",
		"/relative/path.png",
		"",
		"   ",
		"not a url",
		"https://",
		"https://user:pass@example.com/img.png",
		"https://example.com/path\nwith-newline",
		`https://example.com/${"a".repeat(IMPORT_LIMITS.maxUrlLength)}`,
	])("rejects invalid URL %s in sourceUrl, imageUrl, and step.imageUrl", (badUrl) => {
		expect(
			validateImportPayload({ title: "Test", sourceUrl: badUrl }).ok,
		).toBe(false);
		expect(
			validateImportPayload({ title: "Test", imageUrl: badUrl }).ok,
		).toBe(false);
		expect(
			validateImportPayload({
				title: "Test",
				steps: [{ n: 1, body: "Step", imageUrl: badUrl }],
			}).ok,
		).toBe(false);
	});

	it("rejects non-string URLs", () => {
		expect(validateImportPayload({ title: "Test", imageUrl: 42 }).ok).toBe(
			false,
		);
		expect(validateImportPayload({ title: "Test", sourceUrl: {} }).ok).toBe(
			false,
		);
	});

	it("enforces caps and types on notes and numeric fields", () => {
		expect(
			validateImportPayload({
				title: "Test",
				notes: "n".repeat(IMPORT_LIMITS.maxNotesLength + 1),
			}).ok,
		).toBe(false);
		expect(validateImportPayload({ title: "Test", notes: 123 }).ok).toBe(false);

		expect(validateImportPayload({ title: "Test", servings: 0 }).ok).toBe(false);
		expect(validateImportPayload({ title: "Test", servings: 2.5 }).ok).toBe(
			false,
		);
		expect(
			validateImportPayload({
				title: "Test",
				servings: IMPORT_LIMITS.maxServings + 1,
			}).ok,
		).toBe(false);
		expect(validateImportPayload({ title: "Test", servings: "2" }).ok).toBe(
			false,
		);

		expect(validateImportPayload({ title: "Test", cookMinutes: -1 }).ok).toBe(
			false,
		);
		expect(validateImportPayload({ title: "Test", cookMinutes: 1.5 }).ok).toBe(
			false,
		);
		expect(
			validateImportPayload({
				title: "Test",
				cookMinutes: IMPORT_LIMITS.maxCookMinutes + 1,
			}).ok,
		).toBe(false);

		expect(validateImportPayload({ title: "Test", calories: -10 }).ok).toBe(
			false,
		);
		expect(
			validateImportPayload({
				title: "Test",
				calories: IMPORT_LIMITS.maxCalories + 1,
			}).ok,
		).toBe(false);

		expect(validateImportPayload({ title: "Test", protein: -1 }).ok).toBe(false);
		expect(validateImportPayload({ title: "Test", fat: Number.NaN }).ok).toBe(
			false,
		);
		expect(
			validateImportPayload({ title: "Test", salt: Number.POSITIVE_INFINITY })
				.ok,
		).toBe(false);
		expect(
			validateImportPayload({
				title: "Test",
				carbohydrate: IMPORT_LIMITS.maxMacroValue + 1,
			}).ok,
		).toBe(false);
	});

	it("enforces caps and types on tags", () => {
		expect(validateImportPayload({ title: "Test", tags: "veg" }).ok).toBe(false);
		expect(
			validateImportPayload({
				title: "Test",
				tags: Array.from(
					{ length: IMPORT_LIMITS.maxTags + 1 },
					(_, i) => `tag-${i}`,
				),
			}).ok,
		).toBe(false);
		expect(validateImportPayload({ title: "Test", tags: [""] }).ok).toBe(false);
		expect(validateImportPayload({ title: "Test", tags: [123] }).ok).toBe(false);
		expect(
			validateImportPayload({
				title: "Test",
				tags: ["t".repeat(IMPORT_LIMITS.maxTagLength + 1)],
			}).ok,
		).toBe(false);
	});

	it("enforces caps and types on steps", () => {
		expect(validateImportPayload({ title: "Test", steps: "step 1" }).ok).toBe(
			false,
		);
		expect(
			validateImportPayload({
				title: "Test",
				steps: Array.from({ length: IMPORT_LIMITS.maxSteps + 1 }, (_, i) => ({
					n: i + 1,
					body: "Step",
				})),
			}).ok,
		).toBe(false);
		expect(
			validateImportPayload({
				title: "Test",
				steps: [{ n: 0, body: "Zero step" }],
			}).ok,
		).toBe(false);
		expect(
			validateImportPayload({
				title: "Test",
				steps: [
					{ n: 1, body: "First" },
					{ n: 1, body: "Duplicate" },
				],
			}).ok,
		).toBe(false);
		expect(
			validateImportPayload({
				title: "Test",
				steps: [{ n: 1, body: "   " }],
			}).ok,
		).toBe(false);
		expect(
			validateImportPayload({
				title: "Test",
				steps: [
					{ n: 1, body: "x".repeat(IMPORT_LIMITS.maxStepBodyLength + 1) },
				],
			}).ok,
		).toBe(false);
	});

	it("enforces caps and types on ingredients", () => {
		expect(
			validateImportPayload({ title: "Test", ingredients: "salt" }).ok,
		).toBe(false);
		expect(
			validateImportPayload({
				title: "Test",
				ingredients: Array.from(
					{ length: IMPORT_LIMITS.maxIngredients + 1 },
					(_, i) => ({ name: `item-${i}` }),
				),
			}).ok,
		).toBe(false);
		expect(
			validateImportPayload({
				title: "Test",
				ingredients: [{ name: "" }],
			}).ok,
		).toBe(false);
		expect(
			validateImportPayload({
				title: "Test",
				ingredients: [
					{ name: "i".repeat(IMPORT_LIMITS.maxIngredientNameLength + 1) },
				],
			}).ok,
		).toBe(false);
		expect(
			validateImportPayload({
				title: "Test",
				ingredients: [{ name: "salt", qty: -5 }],
			}).ok,
		).toBe(false);
		expect(
			validateImportPayload({
				title: "Test",
				ingredients: [{ name: "salt", qty: "5" }],
			}).ok,
		).toBe(false);
		expect(
			validateImportPayload({
				title: "Test",
				ingredients: [
					{
						name: "salt",
						unit: "u".repeat(IMPORT_LIMITS.maxIngredientUnitLength + 1),
					},
				],
			}).ok,
		).toBe(false);
		expect(
			validateImportPayload({
				title: "Test",
				ingredients: [
					{
						name: "salt",
						altText: "a".repeat(IMPORT_LIMITS.maxIngredientAltTextLength + 1),
					},
				],
			}).ok,
		).toBe(false);
		expect(
			validateImportPayload({
				title: "Test",
				ingredients: [{ name: "salt", isPantry: "yes" }],
			}).ok,
		).toBe(false);
	});
});

describe("POST /api/import route", () => {
	let server: Server;
	let baseUrl: string;
	let mockPrisma: ReturnType<typeof createMockPrisma>;
	let indexRecipeSafe: ReturnType<typeof vi.fn>;
	let configuredSecret: string | undefined;

	beforeEach(async () => {
		mockPrisma = createMockPrisma();
		indexRecipeSafe = vi.fn(async () => undefined);
		configuredSecret = TEST_IMPORT_SECRET;

		const app = express();
		app.use(
			"/api/import",
			createImportRouter({
				prisma: mockPrisma as unknown as PrismaClient,
				indexRecipeSafe: indexRecipeSafe as unknown as (
					prisma: PrismaClient,
					recipeId: number,
				) => Promise<void>,
				getImportApiKey: () => configuredSecret,
			}),
		);
		// Mirror server.ts middleware order: global 2mb JSON parser comes after /api/import
		app.use(express.json({ limit: "2mb" }));

		await new Promise<void>((resolve) => {
			server = app.listen(0, "127.0.0.1", () => {
				const addr = server.address() as AddressInfo;
				baseUrl = `http://127.0.0.1:${addr.port}`;
				resolve();
			});
		});
	});

	afterEach(async () => {
		await new Promise<void>((resolve, reject) => {
			server.close((err) => (err ? reject(err) : resolve()));
		});
	});

	it("returns 503 when IMPORT_API_KEY is not configured", async () => {
		configuredSecret = undefined;

		const res = await fetch(`${baseUrl}/api/import`, {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				Authorization: `Bearer ${TEST_IMPORT_SECRET}`,
			},
			body: JSON.stringify({ title: "Blocked Recipe" }),
		});

		expect(res.status).toBe(503);
		expect(await res.json()).toEqual({
			ok: false,
			error: "Import endpoint is not configured",
		});
		expect(mockPrisma.recipe.create).not.toHaveBeenCalled();
		expect(indexRecipeSafe).not.toHaveBeenCalled();
	});

	it("returns 503 when IMPORT_API_KEY is blank whitespace", async () => {
		configuredSecret = "   ";

		const res = await fetch(`${baseUrl}/api/import`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ title: "Blocked Recipe" }),
		});

		expect(res.status).toBe(503);
		expect(mockPrisma.recipe.create).not.toHaveBeenCalled();
	});

	it("returns 401 when Authorization header is missing", async () => {
		const res = await fetch(`${baseUrl}/api/import`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ title: "Unauthorized Recipe" }),
		});

		expect(res.status).toBe(401);
		expect(await res.json()).toEqual({ ok: false, error: "Unauthorized" });
		expect(mockPrisma.recipe.create).not.toHaveBeenCalled();
		expect(indexRecipeSafe).not.toHaveBeenCalled();
	});

	it.each([
		"Basic dXNlcjpwYXNz",
		"Bearer",
		"Bearer ",
		"Bearer wrong-secret",
		`Bearer ${TEST_IMPORT_SECRET.slice(0, -1)}`,
		`Bearer ${TEST_IMPORT_SECRET} extra`,
	])("returns 401 for invalid Authorization header: %s", async (authHeader) => {
		const res = await fetch(`${baseUrl}/api/import`, {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				Authorization: authHeader,
			},
			body: JSON.stringify({ title: "Unauthorized Recipe" }),
		});

		expect(res.status).toBe(401);
		expect(mockPrisma.recipe.create).not.toHaveBeenCalled();
	});

	it("rejects unauthenticated requests with 401 before parsing oversized bodies", async () => {
		const hugeBody = JSON.stringify({
			title: "Huge",
			notes: "x".repeat(200_000),
		});

		const res = await fetch(`${baseUrl}/api/import`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: hugeBody,
		});

		expect(res.status).toBe(401);
		expect(mockPrisma.recipe.create).not.toHaveBeenCalled();
	});

	it("returns 413 when an authenticated request exceeds the route body limit", async () => {
		const oversizedBody = JSON.stringify({
			title: "Oversized Recipe",
			notes: "a".repeat(150_000),
		});

		const res = await fetch(`${baseUrl}/api/import`, {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				Authorization: `Bearer ${TEST_IMPORT_SECRET}`,
			},
			body: oversizedBody,
		});

		expect(res.status).toBe(413);
		expect(await res.json()).toEqual({
			ok: false,
			error: "Request body too large",
		});
		expect(mockPrisma.recipe.create).not.toHaveBeenCalled();
		expect(indexRecipeSafe).not.toHaveBeenCalled();
	});

	it("returns 400 on malformed JSON body", async () => {
		const res = await fetch(`${baseUrl}/api/import`, {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				Authorization: `Bearer ${TEST_IMPORT_SECRET}`,
			},
			body: "{not valid json",
		});

		expect(res.status).toBe(400);
		expect(await res.json()).toEqual({
			ok: false,
			error: "Invalid JSON body",
		});
		expect(mockPrisma.recipe.create).not.toHaveBeenCalled();
	});

	it("returns 400 on invalid URLs and does not write to database or Typesense", async () => {
		const res = await fetch(`${baseUrl}/api/import`, {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				Authorization: `Bearer ${TEST_IMPORT_SECRET}`,
			},
			body: JSON.stringify({
				title: "XSS Attempt",
				imageUrl: "javascript:alert(1)",
			}),
		});

		expect(res.status).toBe(400);
		const json = await res.json();
		expect(json.ok).toBe(false);
		expect(json.error).toContain("imageUrl");
		expect(mockPrisma.recipe.create).not.toHaveBeenCalled();
		expect(indexRecipeSafe).not.toHaveBeenCalled();
	});

	it("imports a valid recipe when authenticated and merges duplicate ingredients", async () => {
		const res = await fetch(`${baseUrl}/api/import`, {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				Authorization: `bearer ${TEST_IMPORT_SECRET}`,
			},
			body: JSON.stringify({
				title: "Garlic Mushroom Risotto",
				sourceUrl: "https://example.com/risotto",
				imageUrl: "https://cdn.example.com/risotto.jpg",
				tags: ["Veg", "Dinner"],
				servings: 2,
				cookMinutes: 35,
				steps: [{ n: 1, body: "Cook rice slowly with stock." }],
				ingredients: [
					{ name: "Butter", qty: 20, unit: "g", isPantry: true },
					{ name: "butter", qty: 10, unit: "g", isPantry: true },
					{ name: "Garlic", qty: 2, unit: "clove" },
					{ name: "garlic", qty: 1, unit: "tsp" },
				],
			}),
		});

		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({
			ok: true,
			recipeId: 42,
			title: "Garlic Mushroom Risotto",
		});

		expect(mockPrisma.tag.upsert).toHaveBeenCalledTimes(2);
		expect(mockPrisma.recipe.create).toHaveBeenCalledWith(
			expect.objectContaining({
				data: expect.objectContaining({
					title: "Garlic Mushroom Risotto",
					sourceUrl: "https://example.com/risotto",
					imageUrl: "https://cdn.example.com/risotto.jpg",
				}),
			}),
		);
		expect(mockPrisma.recipeTag.create).toHaveBeenCalledTimes(2);
		expect(mockPrisma.recipeIngredient.upsert).toHaveBeenCalledTimes(2);
		expect(mockPrisma.recipeIngredient.upsert).toHaveBeenNthCalledWith(
			1,
			expect.objectContaining({
				create: expect.objectContaining({
					qty: 30,
					unit: "g",
				}),
			}),
		);
		expect(mockPrisma.recipeIngredient.upsert).toHaveBeenNthCalledWith(
			2,
			expect.objectContaining({
				create: expect.objectContaining({
					qty: null,
					unit: null,
					altText: "2 clove garlic; 1 tsp garlic",
				}),
			}),
		);
		expect(indexRecipeSafe).toHaveBeenCalledWith(mockPrisma, 42);
	});

	it("returns generic 500 error without leaking internal error details", async () => {
		const consoleErrorSpy = vi
			.spyOn(console, "error")
			.mockImplementation(() => undefined);
		mockPrisma.recipe.create.mockRejectedValueOnce(
			new Error("SQLITE_BUSY: database is locked"),
		);

		try {
			const res = await fetch(`${baseUrl}/api/import`, {
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					Authorization: `Bearer ${TEST_IMPORT_SECRET}`,
				},
				body: JSON.stringify({ title: "DB Failure Case" }),
			});

			expect(res.status).toBe(500);
			expect(await res.json()).toEqual({ ok: false, error: "Server error" });
		} finally {
			consoleErrorSpy.mockRestore();
		}
	});
});
