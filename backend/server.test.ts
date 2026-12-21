import type { AddressInfo } from "net";
import type { Server } from "http";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "./generated/prisma/client";
import {
	createApp,
	DEFAULT_RECIPE_LIMIT,
	MAX_PLAN_ITEM_PORTIONS,
	MAX_PLAN_RECIPES,
	MAX_RECIPE_LIMIT,
	MIN_PLAN_ITEM_PORTIONS,
	MIN_RECIPE_LIMIT,
	PLAN_ITEM_PORTIONS_ARRAY_ERROR,
	PLAN_ITEM_PORTIONS_ERROR,
	parsePlanWidePortions,
	parseRecipeLimit,
	parseSearchTerm,
	PLACEHOLDER_FRONTEND_ORIGIN,
	resolveFrontendOrigin,
	validateCreatePlanBody,
	validatePlanItemPortions,
} from "./server";

describe("resolveFrontendOrigin", () => {
	it("defaults to localhost in development when unset", () => {
		expect(resolveFrontendOrigin({ NODE_ENV: "development" })).toBe("http://localhost:3000");
		expect(resolveFrontendOrigin({})).toBe("http://localhost:3000");
	});

	it("accepts a custom origin in development", () => {
		expect(
			resolveFrontendOrigin({
				NODE_ENV: "development",
				FRONTEND_ORIGIN: "http://localhost:4000",
			}),
		).toBe("http://localhost:4000");
	});

	it("accepts a single valid origin in production", () => {
		expect(
			resolveFrontendOrigin({
				NODE_ENV: "production",
				FRONTEND_ORIGIN: "https://dinnerdroid.vercel.app",
			}),
		).toBe("https://dinnerdroid.vercel.app");
	});

	it("throws in production when FRONTEND_ORIGIN is missing or blank", () => {
		expect(() => resolveFrontendOrigin({ NODE_ENV: "production" })).toThrow(
			/FRONTEND_ORIGIN must be set in production/,
		);
		expect(() =>
			resolveFrontendOrigin({ NODE_ENV: "production", FRONTEND_ORIGIN: "   " }),
		).toThrow(/FRONTEND_ORIGIN must be set in production/);
	});

	it("throws in production when FRONTEND_ORIGIN is still the placeholder", () => {
		expect(() =>
			resolveFrontendOrigin({
				NODE_ENV: "production",
				FRONTEND_ORIGIN: PLACEHOLDER_FRONTEND_ORIGIN,
			}),
		).toThrow(/placeholder/);
		expect(() =>
			resolveFrontendOrigin({
				NODE_ENV: "production",
				FRONTEND_ORIGIN: `${PLACEHOLDER_FRONTEND_ORIGIN}/`,
			}),
		).toThrow(/placeholder/);
	});

	it("throws in production for wildcard, multiple origins, or origins with paths", () => {
		for (const bad of [
			"*",
			"https://dinnerdroid.vercel.app,https://other.example.com",
			"https://dinnerdroid.vercel.app/",
			"https://dinnerdroid.vercel.app/recipes",
			"ftp://dinnerdroid.vercel.app",
			"not-a-url",
		]) {
			expect(() =>
				resolveFrontendOrigin({ NODE_ENV: "production", FRONTEND_ORIGIN: bad }),
			).toThrow(/FRONTEND_ORIGIN/);
		}
	});
});

describe("parseRecipeLimit", () => {
	it("returns default when missing, blank, non-numeric, or non-string", () => {
		expect(parseRecipeLimit(undefined)).toBe(DEFAULT_RECIPE_LIMIT);
		expect(parseRecipeLimit("")).toBe(DEFAULT_RECIPE_LIMIT);
		expect(parseRecipeLimit("   ")).toBe(DEFAULT_RECIPE_LIMIT);
		expect(parseRecipeLimit("abc")).toBe(DEFAULT_RECIPE_LIMIT);
		expect(parseRecipeLimit("Infinity")).toBe(DEFAULT_RECIPE_LIMIT);
		expect(parseRecipeLimit("-Infinity")).toBe(DEFAULT_RECIPE_LIMIT);
		expect(parseRecipeLimit(["10", "20"])).toBe(DEFAULT_RECIPE_LIMIT);
	});

	it("clamps negative and zero values to the minimum limit", () => {
		expect(parseRecipeLimit("-1")).toBe(MIN_RECIPE_LIMIT);
		expect(parseRecipeLimit("-999")).toBe(MIN_RECIPE_LIMIT);
		expect(parseRecipeLimit("0")).toBe(MIN_RECIPE_LIMIT);
	});

	it("clamps values above the maximum limit", () => {
		expect(parseRecipeLimit("101")).toBe(MAX_RECIPE_LIMIT);
		expect(parseRecipeLimit("999999")).toBe(MAX_RECIPE_LIMIT);
	});

	it("accepts valid values and truncates floats", () => {
		expect(parseRecipeLimit("1")).toBe(1);
		expect(parseRecipeLimit("25")).toBe(25);
		expect(parseRecipeLimit("100")).toBe(100);
		expect(parseRecipeLimit("12.9")).toBe(12);
	});
});

describe("parsePlanWidePortions", () => {
	it("returns the default for missing, non-numeric, or below-range values", () => {
		expect(parsePlanWidePortions(undefined)).toBe(2);
		expect(parsePlanWidePortions("")).toBe(2);
		expect(parsePlanWidePortions("abc")).toBe(2);
		expect(parsePlanWidePortions("Infinity")).toBe(2);
		expect(parsePlanWidePortions("-3")).toBe(2);
		expect(parsePlanWidePortions("0")).toBe(2);
		expect(parsePlanWidePortions(["4", "8"])).toBe(4);
	});

	it("accepts values from 1 and caps oversized portions at 100", () => {
		expect(parsePlanWidePortions("1")).toBe(1);
		expect(parsePlanWidePortions("4")).toBe(4);
		expect(parsePlanWidePortions("1.5")).toBe(1.5);
		expect(parsePlanWidePortions("100")).toBe(100);
		expect(parsePlanWidePortions("1000")).toBe(100);
	});
});

describe("parseSearchTerm", () => {
	it("returns empty string for missing or non-string inputs", () => {
		expect(parseSearchTerm(undefined)).toBe("");
		expect(parseSearchTerm(null)).toBe("");
		expect(parseSearchTerm(["pasta", "curry"])).toBe("");
		expect(parseSearchTerm({ q: "pasta" })).toBe("");
		expect(parseSearchTerm("   ")).toBe("");
	});

	it("trims valid search terms", () => {
		expect(parseSearchTerm("  pasta  ")).toBe("pasta");
	});
});

describe("validateCreatePlanBody", () => {
	it("rejects missing or empty recipeIds", () => {
		expect(validateCreatePlanBody(null).ok).toBe(false);
		expect(validateCreatePlanBody({}).ok).toBe(false);
		expect(validateCreatePlanBody({ recipeIds: [] }).ok).toBe(false);
		expect(validateCreatePlanBody({ recipeIds: "1" }).ok).toBe(false);
	});

	it("rejects non-integer, non-positive, or duplicate recipeIds", () => {
		for (const recipeIds of [
			[1.5],
			["1"],
			[0],
			[-2],
			[Number.NaN],
			[Number.POSITIVE_INFINITY],
			[null],
			[true],
			[1, 1],
		]) {
			const result = validateCreatePlanBody({ recipeIds });
			expect(result.ok).toBe(false);
		}
	});

	it("rejects recipeIds exceeding MAX_PLAN_RECIPES", () => {
		const tooMany = Array.from({ length: MAX_PLAN_RECIPES + 1 }, (_, i) => i + 1);
		const result = validateCreatePlanBody({ recipeIds: tooMany });
		expect(result.ok).toBe(false);
	});

	it("rejects invalid startsOn values", () => {
		for (const startsOn of ["not-a-date", "", "   ", "2026-02-30", true, {}, Number.NaN]) {
			const result = validateCreatePlanBody({ recipeIds: [1], startsOn });
			expect(result.ok).toBe(false);
		}
	});

	it("rejects non-string notes", () => {
		const result = validateCreatePlanBody({ recipeIds: [1], notes: 123 });
		expect(result.ok).toBe(false);
	});

	it("accepts valid payloads with or without startsOn", () => {
		const withDate = validateCreatePlanBody({
			recipeIds: [1, 2, 3],
			startsOn: "2026-12-04",
			notes: "Weeknight meals",
		});
		expect(withDate.ok).toBe(true);
		if (withDate.ok) {
			expect(withDate.recipeIds).toEqual([1, 2, 3]);
			expect(withDate.startsOn.toISOString()).toBe("2026-12-04T00:00:00.000Z");
			expect(withDate.notes).toBe("Weeknight meals");
		}

		const withoutDate = validateCreatePlanBody({ recipeIds: [42] });
		expect(withoutDate.ok).toBe(true);
		if (withoutDate.ok) {
			expect(withoutDate.recipeIds).toEqual([42]);
			expect(withoutDate.startsOn).toBeInstanceOf(Date);
			expect(withoutDate.notes).toBeNull();
			expect(withoutDate.portions).toEqual([null]);
		}
	});

	it("accepts per-recipe portions of 1, 20, and null", () => {
		const result = validateCreatePlanBody({
			recipeIds: [1, 2, 3],
			portions: [MIN_PLAN_ITEM_PORTIONS, null, MAX_PLAN_ITEM_PORTIONS],
		});
		expect(result.ok).toBe(true);
		if (result.ok) {
			expect(result.portions).toEqual([1, null, 20]);
		}
	});

	it("rejects out-of-range, non-integer, and mis-shaped portions", () => {
		for (const portions of [
			[0],
			[-1],
			[21],
			[1.5],
			[Number.NaN],
			[Number.POSITIVE_INFINITY],
			["4"],
			[true],
			[undefined],
			[[]],
			[{}],
		]) {
			const result = validateCreatePlanBody({ recipeIds: [1], portions });
			expect(result.ok).toBe(false);
			if (!result.ok) {
				expect(result.error).toBe(PLAN_ITEM_PORTIONS_ERROR);
			}
		}

		for (const portions of [null, 4, "4", { "1": 4 }, [1], [1, null, 2]]) {
			const result = validateCreatePlanBody({ recipeIds: [1, 2], portions });
			expect(result.ok).toBe(false);
			if (!result.ok) {
				expect(result.error).toBe(PLAN_ITEM_PORTIONS_ARRAY_ERROR);
			}
		}
	});
});

describe("validatePlanItemPortions", () => {
	it("accepts integers from 1 to 20 and null", () => {
		expect(validatePlanItemPortions(null)).toEqual({ ok: true, portions: null });
		expect(validatePlanItemPortions(1)).toEqual({ ok: true, portions: 1 });
		expect(validatePlanItemPortions(20)).toEqual({ ok: true, portions: 20 });
		expect(validatePlanItemPortions(8)).toEqual({ ok: true, portions: 8 });
	});

	it("rejects out-of-range and non-integer values", () => {
		for (const raw of [
			undefined,
			0,
			-1,
			21,
			1.5,
			4.0 + 0.2,
			Number.NaN,
			Number.POSITIVE_INFINITY,
			"4",
			"1",
			true,
			false,
			[],
			{},
			[4],
		]) {
			const result = validatePlanItemPortions(raw);
			expect(result.ok).toBe(false);
			if (!result.ok) {
				expect(result.error).toBe(PLAN_ITEM_PORTIONS_ERROR);
			}
		}
	});
});

describe("HTTP endpoints and CORS", () => {
	let server: Server | null = null;

	afterEach(async () => {
		if (server) {
			await new Promise<void>((resolve, reject) => {
				server!.close((err) => (err ? reject(err) : resolve()));
			});
			server = null;
		}
	});

	function createMockPrisma() {
		const queryRaw = vi.fn().mockResolvedValue([]);
		const sessionFindUnique = vi.fn().mockResolvedValue({
			id: "sess_1",
			expiresAt: new Date(Date.now() + 60_000),
			revokedAt: null,
			user: { id: 7, email: "test@example.com", name: "Test" },
		});
		const sessionUpdate = vi.fn().mockResolvedValue({});
		const planCreate = vi.fn().mockImplementation(async ({ data }) => ({
			id: 101,
			startsOn: data.startsOn,
			notes: data.notes,
			createdAt: new Date("2026-12-04T00:00:00.000Z"),
			items: data.items.create.map(
				(item: { recipeId: number; dayIndex: number; portions?: number | null }) => ({
					recipeId: item.recipeId,
					dayIndex: item.dayIndex,
					portions: item.portions ?? null,
					recipe: {
						id: item.recipeId,
						ownerId: null,
						title: `Recipe ${item.recipeId}`,
						imageUrl: null,
						cookMinutes: 20,
						servings: 4,
					},
				}),
			),
		}));
		const recipeFindMany = vi.fn().mockImplementation(async (args: { where?: { id?: { in?: number[] } } }) => {
			const ids = args.where?.id?.in ?? [];
			return ids.map((id) => ({ id }));
		});

		const prisma = {
			$queryRaw: queryRaw,
			session: { findUnique: sessionFindUnique, update: sessionUpdate },
			plan: { create: planCreate },
			recipe: { findMany: recipeFindMany },
		} as unknown as PrismaClient;

		return { prisma, queryRaw, planCreate };
	}

	async function startTestServer(options?: {
		env?: NodeJS.ProcessEnv;
		searchRecipesFn?: ReturnType<typeof vi.fn>;
	}) {
		const mocks = createMockPrisma();
		const searchRecipesFn = options?.searchRecipesFn ?? vi.fn().mockResolvedValue([]);
		const app = createApp({
			prisma: mocks.prisma,
			env: options?.env ?? {
				NODE_ENV: "production",
				FRONTEND_ORIGIN: "https://dinnerdroid.vercel.app",
				BUILTIN_RECIPE_ALLOWLIST: "test@example.com",
			},
			searchRecipesFn,
		});
		server = await new Promise<Server>((resolve) => {
			const s = app.listen(0, "127.0.0.1", () => resolve(s));
		});
		const { port } = server.address() as AddressInfo;
		return { baseUrl: `http://127.0.0.1:${port}`, searchRecipesFn, ...mocks };
	}

	it("fails fast on createApp in production if FRONTEND_ORIGIN is missing or placeholder", () => {
		expect(() => createApp({ env: { NODE_ENV: "production" } })).toThrow(/FRONTEND_ORIGIN/);
		expect(() =>
			createApp({
				env: { NODE_ENV: "production", FRONTEND_ORIGIN: PLACEHOLDER_FRONTEND_ORIGIN },
			}),
		).toThrow(/placeholder/);
	});

	it("sets single exact CORS origin with credentials and never echoes untrusted origins", async () => {
		const { baseUrl } = await startTestServer();

		const allowed = await fetch(`${baseUrl}/api/recipes`, {
			headers: { Origin: "https://dinnerdroid.vercel.app" },
		});
		expect(allowed.headers.get("access-control-allow-origin")).toBe(
			"https://dinnerdroid.vercel.app",
		);
		expect(allowed.headers.get("access-control-allow-credentials")).toBe("true");

		const untrusted = await fetch(`${baseUrl}/api/recipes`, {
			headers: { Origin: "https://evil.example.com" },
		});
		expect(untrusted.headers.get("access-control-allow-origin")).toBe(
			"https://dinnerdroid.vercel.app",
		);
		expect(untrusted.headers.get("access-control-allow-origin")).not.toBe(
			"https://evil.example.com",
		);
		expect(untrusted.headers.get("access-control-allow-origin")).not.toBe("*");
	});

	it("clamps GET /api/recipes ?limit= to 1-100", async () => {
		const { baseUrl, queryRaw } = await startTestServer();

		await fetch(`${baseUrl}/api/recipes?limit=-1`);
		expect(queryRaw.mock.calls[0]?.[1]).toBe(1);

		await fetch(`${baseUrl}/api/recipes?limit=999`);
		expect(queryRaw.mock.calls[1]?.[1]).toBe(100);

		await fetch(`${baseUrl}/api/recipes`);
		expect(queryRaw.mock.calls[2]?.[1]).toBe(16);

		await fetch(`${baseUrl}/api/recipes?limit=25`);
		expect(queryRaw.mock.calls[3]?.[1]).toBe(25);
	});

	it("handles missing or blank searchTerm in GET /api/searched-recipes without searching for 'undefined'", async () => {
		const { baseUrl, searchRecipesFn } = await startTestServer();

		const missingRes = await fetch(`${baseUrl}/api/searched-recipes`);
		expect(missingRes.status).toBe(200);
		expect(await missingRes.json()).toEqual([]);
		expect(searchRecipesFn).not.toHaveBeenCalled();

		const blankRes = await fetch(`${baseUrl}/api/searched-recipes?searchTerm=%20%20`);
		expect(blankRes.status).toBe(200);
		expect(await blankRes.json()).toEqual([]);
		expect(searchRecipesFn).not.toHaveBeenCalled();

		const arrayRes = await fetch(`${baseUrl}/api/searched-recipes?searchTerm=a&searchTerm=b`);
		expect(arrayRes.status).toBe(200);
		expect(await arrayRes.json()).toEqual([]);
		expect(searchRecipesFn).not.toHaveBeenCalled();

		const validRes = await fetch(`${baseUrl}/api/searched-recipes?searchTerm=%20pasta%20`);
		expect(validRes.status).toBe(200);
		expect(searchRecipesFn).toHaveBeenCalledTimes(1);
		expect(searchRecipesFn.mock.calls[0]?.[1]).toBe("pasta");
	});

	it("validates POST /api/plans input and returns 400 on invalid payloads", async () => {
		const { baseUrl, planCreate } = await startTestServer();
		const headers = {
			"Content-Type": "application/json",
			Cookie: "dd_session=test-token",
		};

		const badIds = await fetch(`${baseUrl}/api/plans`, {
			method: "POST",
			headers,
			body: JSON.stringify({ recipeIds: [1, "two"] }),
		});
		expect(badIds.status).toBe(400);

		const badDate = await fetch(`${baseUrl}/api/plans`, {
			method: "POST",
			headers,
			body: JSON.stringify({ recipeIds: [1], startsOn: "not-a-date" }),
		});
		expect(badDate.status).toBe(400);

		const tooMany = await fetch(`${baseUrl}/api/plans`, {
			method: "POST",
			headers,
			body: JSON.stringify({
				recipeIds: Array.from({ length: MAX_PLAN_RECIPES + 1 }, (_, i) => i + 1),
			}),
		});
		expect(tooMany.status).toBe(400);
		expect(planCreate).not.toHaveBeenCalled();

		for (const portions of [[0, 1], [21, 1], [1.5, 1], ["4", 1], [true, 1], [1], null]) {
			const badPortions = await fetch(`${baseUrl}/api/plans`, {
				method: "POST",
				headers,
				body: JSON.stringify({ recipeIds: [1, 2], portions }),
			});
			expect(badPortions.status).toBe(400);
			expect(await badPortions.json()).toEqual({
				error: expect.stringContaining("portions"),
			});
		}
		expect(planCreate).not.toHaveBeenCalled();

		const valid = await fetch(`${baseUrl}/api/plans`, {
			method: "POST",
			headers,
			body: JSON.stringify({ recipeIds: [1, 2], startsOn: "2026-12-04", notes: "Dinner" }),
		});
		expect(valid.status).toBe(200);
		expect(planCreate).toHaveBeenCalledTimes(1);
		expect(planCreate.mock.calls[0]?.[0].data.items.create).toEqual([
			{ recipeId: 1, dayIndex: 0, portions: null },
			{ recipeId: 2, dayIndex: 1, portions: null },
		]);

		const withPortions = await fetch(`${baseUrl}/api/plans`, {
			method: "POST",
			headers,
			body: JSON.stringify({
				recipeIds: [1, 2],
				startsOn: "2026-12-04",
				portions: [3, null],
			}),
		});
		expect(withPortions.status).toBe(200);
		expect(await withPortions.json()).toEqual({
			id: 101,
			startsOn: "2026-12-04T00:00:00.000Z",
			notes: null,
			createdAt: "2026-12-04T00:00:00.000Z",
			items: [
				{
					recipeId: 1,
					title: "Recipe 1",
					imageUrl: null,
					cookMinutes: 20,
					dayIndex: 0,
					portions: 3,
					servings: 4,
					nutrition: {
						calories: null,
						protein: null,
						carbohydrate: null,
						fat: null,
						fibre: null,
						salt: null,
					},
				},
				{
					recipeId: 2,
					title: "Recipe 2",
					imageUrl: null,
					cookMinutes: 20,
					dayIndex: 1,
					portions: null,
					servings: 4,
					nutrition: {
						calories: null,
						protein: null,
						carbohydrate: null,
						fat: null,
						fibre: null,
						salt: null,
					},
				},
			],
			nutritionSummary: {
				calories: null,
				protein: null,
				carbohydrate: null,
				fat: null,
				fibre: null,
				salt: null,
				includedRecipeCount: 0,
				excludedRecipeCount: 2,
				omittedFieldCounts: {
					calories: 0,
					protein: 0,
					carbohydrate: 0,
					fat: 0,
					fibre: 0,
					salt: 0,
				},
			},
		});
		expect(planCreate.mock.calls[1]?.[0].data.items.create).toEqual([
			{ recipeId: 1, dayIndex: 0, portions: 3 },
			{ recipeId: 2, dayIndex: 1, portions: null },
		]);

		planCreate.mockRejectedValueOnce({ code: "P2003" });
		const missingRecipe = await fetch(`${baseUrl}/api/plans`, {
			method: "POST",
			headers,
			body: JSON.stringify({ recipeIds: [999999] }),
		});
		expect(missingRecipe.status).toBe(400);
	});
});
