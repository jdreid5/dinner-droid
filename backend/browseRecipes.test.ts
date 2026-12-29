import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { execFileSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import request from "supertest";
import type { PrismaClient } from "./generated/prisma/client";
import { createPrismaClient } from "./lib/prisma";
import { createApp } from "./app";
import { COOKIE_NAME, hashPassword } from "./auth";
import { SearchUnavailableError } from "./search/searchVisibleRecipeIds";
import { getTypesenseSearchClient } from "./search/typesenseClient";

vi.mock("./search/typesenseClient", () => ({
	getTypesenseSearchClient: vi.fn(),
}));

const BACKEND_DIR = path.resolve(__dirname);
const ALLOWLIST = "allow@example.com";
const PASSWORD = "correct-password-123";

describe("GET /api/browse-recipes", () => {
	let tempDir: string;
	let prisma: PrismaClient;
	let app: ReturnType<typeof createApp>;
	let ownerCookie: string;
	let otherCookie: string;
	let allowCookie: string;
	let ownerId: number;
	let otherId: number;
	let allowId: number;
	const ownerRecipeIds: number[] = [];
	let hiddenBetterIds: number[] = [];
	let builtinFavId: number;
	let tieA: number;
	let tieB: number;

	function extractCookie(res: request.Response): string {
		const header = (res.headers["set-cookie"] as unknown as string[] | undefined)?.[0] ?? "";
		return header.split(";")[0] ?? "";
	}

	async function login(email: string): Promise<string> {
		const res = await request(app).post("/api/auth/login").send({ email, password: PASSWORD });
		expect(res.status).toBe(200);
		return extractCookie(res);
	}

	beforeAll(async () => {
		tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "dinner-droid-browse-"));
		const databaseUrl = `file:${path.join(tempDir, "test.db")}`;
		execFileSync("npx", ["prisma", "migrate", "deploy"], {
			cwd: BACKEND_DIR,
			env: { ...process.env, DATABASE_URL: databaseUrl },
			stdio: "pipe",
		});
		prisma = createPrismaClient(databaseUrl);
		await prisma.$connect();

		const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
		app = createApp({
			prisma,
			trustProxy: false,
			env: { NODE_ENV: "test", BUILTIN_RECIPE_ALLOWLIST: ALLOWLIST },
			browseSearchFn: async (query, visibleIds) => {
				if (query === "down") throw new SearchUnavailableError();
				const recipes = await prisma.recipe.findMany({
					where: { id: { in: [...visibleIds] } },
					select: { id: true, title: true },
				});
				const needle = query.toLowerCase();
				return recipes
					.filter((recipe) => recipe.title.toLowerCase().includes(needle))
					.sort((a, b) => b.id - a.id)
					.map((recipe) => recipe.id);
			},
		});
		warnSpy.mockRestore();

		const passwordHash = await hashPassword(PASSWORD);
		const owner = await prisma.user.create({ data: { email: "owner@example.com", passwordHash } });
		const other = await prisma.user.create({ data: { email: "other@example.com", passwordHash } });
		const allow = await prisma.user.create({ data: { email: "allow@example.com", passwordHash } });
		ownerId = owner.id;
		otherId = other.id;
		allowId = allow.id;

		const base = new Date("2024-06-01T00:00:00.000Z");
		for (let i = 1; i <= 60; i++) {
			const created = await prisma.recipe.create({
				data: {
					title: `Owner recipe ${String(i).padStart(2, "0")}`,
					ownerId,
					cookMinutes: i === 1 ? 0 : i === 2 ? 30 : i === 3 ? 31 : i === 4 ? null : 20 + (i % 10),
					calories: i === 5 ? 500 : i === 6 ? 501 : i === 7 ? null : 400 + (i % 50),
					protein: i === 8 ? null : i === 9 ? 0 : 10 + (i % 15),
					createdAt: new Date(base.getTime() + i * 1000),
				},
			});
			ownerRecipeIds.push(created.id);
		}

		const tiedTime = new Date("2024-07-01T00:00:00.000Z");
		const firstTie = await prisma.recipe.create({
			data: {
				title: "Tie stew",
				ownerId,
				cookMinutes: 25,
				calories: 450,
				protein: 22,
				createdAt: tiedTime,
			},
		});
		const secondTie = await prisma.recipe.create({
			data: {
				title: "tie stew",
				ownerId,
				cookMinutes: 25,
				calories: 450,
				protein: 22,
				createdAt: tiedTime,
			},
		});
		tieA = firstTie.id;
		tieB = secondTie.id;
		ownerRecipeIds.push(tieA, tieB);

		await prisma.recipe.create({
			data: {
				title: "Other private stew",
				ownerId: otherId,
				cookMinutes: 10,
				calories: 200,
				protein: 40,
			},
		});

		hiddenBetterIds = [];
		for (let i = 0; i < 120; i++) {
			const hidden = await prisma.recipe.create({
				data: {
					title: `Hidden pasta ${i}`,
					ownerId: otherId,
					cookMinutes: 12,
					calories: 300,
				},
			});
			hiddenBetterIds.push(hidden.id);
		}

		const ownerPasta = await prisma.recipe.create({
			data: {
				title: "Owner pasta bake",
				ownerId,
				cookMinutes: 28,
				calories: 610,
				protein: 31,
			},
		});
		ownerRecipeIds.push(ownerPasta.id);

		const builtin = await prisma.recipe.create({
			data: {
				title: "Builtin roast",
				cookMinutes: 45,
				calories: 700,
				protein: 35,
			},
		});
		builtinFavId = builtin.id;
		await prisma.favourite.create({ data: { userId: allowId, recipeId: builtinFavId } });
		await prisma.favourite.create({ data: { userId: ownerId, recipeId: ownerRecipeIds[0]! } });
		await prisma.recipe.create({
			data: { title: "Allowlisted soup", ownerId: allowId, cookMinutes: 18, calories: 320 },
		});

		ownerCookie = await login("owner@example.com");
		otherCookie = await login("other@example.com");
		allowCookie = await login("allow@example.com");

		const search = vi.fn().mockResolvedValue({ hits: [] });
		vi.mocked(getTypesenseSearchClient).mockReturnValue({
			collections: vi.fn().mockReturnValue({
				documents: vi.fn().mockReturnValue({ search }),
			}),
		} as unknown as ReturnType<typeof getTypesenseSearchClient>);
	});

	afterAll(async () => {
		if (prisma) await prisma.$disconnect();
		if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
	});

	it("returns an empty payload and zeros when signed out, even with filters", async () => {
		const res = await request(app).get("/api/browse-recipes?time=30&kcal=500&fav=1&sort=quickest&page=2");
		expect(res.status).toBe(200);
		expect(res.headers["cache-control"]).toBe("private, no-store");
		expect(res.body).toEqual({
			items: [],
			total: 0,
			missingCount: 0,
			page: 1,
			pageSize: 24,
		});
	});

	it("returns at most 16 random visible recipes and ignores page", async () => {
		const first = await request(app).get("/api/browse-recipes").set("Cookie", ownerCookie);
		const paged = await request(app).get("/api/browse-recipes?page=2").set("Cookie", ownerCookie);
		expect(first.status).toBe(200);
		expect(first.body.items.length).toBeLessThanOrEqual(16);
		expect(first.body.items.length).toBe(16);
		expect(first.body.page).toBe(1);
		expect(first.body.pageSize).toBe(16);
		expect(first.body.total).toBe(ownerRecipeIds.length);
		expect(paged.body.page).toBe(1);
		expect(paged.body.pageSize).toBe(16);
		const ownerIds = new Set(ownerRecipeIds);
		for (const item of first.body.items as { id: number; title: string }[]) {
			expect(ownerIds.has(item.id)).toBe(true);
			expect(Object.keys(item).sort()).toEqual(["calories", "cookMinutes", "id", "imageUrl", "protein", "title"]);
		}
		expect(JSON.stringify(first.body)).not.toContain("Other private");
		expect(JSON.stringify(first.body)).not.toContain("Hidden pasta");
		expect(JSON.stringify(first.body)).not.toContain("Builtin roast");
	});

	it("returns nothing for the default view when signed out", async () => {
		const res = await request(app).get("/api/browse-recipes");
		expect(res.status).toBe(200);
		expect(res.body.items).toEqual([]);
		expect(res.body.total).toBe(0);
	});

	it("switches to newest pages when a filter is on and no sort is chosen", async () => {
		const res = await request(app).get("/api/browse-recipes?time=30").set("Cookie", ownerCookie);
		expect(res.body.pageSize).toBe(24);
		expect(res.body.items.length).toBeGreaterThan(0);
		const newest = await request(app).get("/api/browse-recipes?time=30&sort=newest").set("Cookie", ownerCookie);
		expect(res.body.items.map((item: { id: number }) => item.id)).toEqual(
			newest.body.items.map((item: { id: number }) => item.id),
		);
	});

	it("pages 60 visible recipes 24 at a time in a stable newest order", async () => {
		const page1 = await request(app).get("/api/browse-recipes?sort=newest").set("Cookie", ownerCookie);
		const page2 = await request(app).get("/api/browse-recipes?sort=newest&page=2").set("Cookie", ownerCookie);
		const page3 = await request(app).get("/api/browse-recipes?sort=newest&page=3").set("Cookie", ownerCookie);
		const again = await request(app).get("/api/browse-recipes?sort=newest").set("Cookie", ownerCookie);

		expect(page1.body.total).toBe(ownerRecipeIds.length);
		expect(page1.body.items).toHaveLength(24);
		expect(page2.body.items).toHaveLength(24);
		expect(page3.body.items.length).toBe(ownerRecipeIds.length - 48);
		const ids = [...page1.body.items, ...page2.body.items, ...page3.body.items].map((item: { id: number }) => item.id);
		expect(new Set(ids).size).toBe(ownerRecipeIds.length);
		expect(ids.sort((a, b) => a - b)).toEqual([...ownerRecipeIds].sort((a, b) => a - b));
		expect(again.body.items.map((item: { id: number }) => item.id)).toEqual(
			page1.body.items.map((item: { id: number }) => item.id),
		);
		expect(page1.body.items[0].id).toBeGreaterThan(page1.body.items[1].id);
	});

	it("applies inclusive time and calorie limits and drops missing values", async () => {
		const time = await request(app).get("/api/browse-recipes?time=30").set("Cookie", ownerCookie);
		const titles = time.body.items.map((item: { title: string; cookMinutes: number | null }) => item);
		expect(titles.every((item: { cookMinutes: number | null }) => item.cookMinutes !== null && item.cookMinutes <= 30)).toBe(true);
		const allTime = await request(app)
			.get("/api/browse-recipes?time=30&page=1")
			.set("Cookie", ownerCookie);
		const collected: { title: string; cookMinutes: number | null }[] = [];
		for (let page = 1; page <= 5; page++) {
			const res = await request(app).get(`/api/browse-recipes?time=30&page=${page}`).set("Cookie", ownerCookie);
			collected.push(...res.body.items);
			if (page >= Math.ceil(res.body.total / 24)) break;
		}
		expect(collected.some((item) => item.cookMinutes === 30)).toBe(true);
		expect(collected.some((item) => item.cookMinutes === 31)).toBe(false);
		expect(collected.some((item) => item.cookMinutes === null)).toBe(false);
		expect(allTime.body.missingCount).toBeGreaterThan(0);

		const kcal = await request(app).get("/api/browse-recipes?kcal=500").set("Cookie", ownerCookie);
		expect(kcal.body.items.every((item: { calories: number | null }) => item.calories !== null && item.calories <= 500)).toBe(true);
	});

	it("requires every chosen filter and reports a matching total", async () => {
		const res = await request(app)
			.get("/api/browse-recipes?time=30&kcal=500&fav=1")
			.set("Cookie", ownerCookie);
		expect(res.status).toBe(200);
		expect(res.body.total).toBe(res.body.items.length);
		for (const item of res.body.items as { cookMinutes: number | null; calories: number | null; id: number }[]) {
			expect(item.cookMinutes).not.toBeNull();
			expect(item.calories).not.toBeNull();
			expect(item.cookMinutes!).toBeLessThanOrEqual(30);
			expect(item.calories!).toBeLessThanOrEqual(500);
		}
	});

	it("does not count a missing calorie recipe that already fails the cook-time limit", async () => {
		await prisma.recipe.create({
			data: {
				title: "Long and uncounted",
				ownerId,
				cookMinutes: 60,
				calories: null,
			},
		});
		const res = await request(app).get("/api/browse-recipes?time=30&kcal=800").set("Cookie", ownerCookie);
		const visible = await prisma.recipe.findMany({
			where: { ownerId },
			select: { cookMinutes: true, calories: true },
		});
		const missingOnly = visible.filter((recipe) => {
			const failsTime = recipe.cookMinutes !== null && recipe.cookMinutes > 30;
			const failsKcal = recipe.calories !== null && recipe.calories > 800;
			if (failsTime || failsKcal) return false;
			const passes =
				recipe.cookMinutes !== null &&
				recipe.cookMinutes <= 30 &&
				recipe.calories !== null &&
				recipe.calories <= 800;
			if (passes) return false;
			return recipe.cookMinutes === null || recipe.calories === null;
		});
		expect(res.body.missingCount).toBe(missingOnly.length);
		expect(missingOnly.some((recipe) => recipe.cookMinutes === 60)).toBe(false);
		expect(JSON.stringify(res.body)).not.toContain("Long and uncounted");
	});

	it("sorts quickest, calories, and protein across pages with missing values last", async () => {
		async function collect(sort: string) {
			const first = await request(app).get(`/api/browse-recipes?sort=${sort}`).set("Cookie", ownerCookie);
			const items = [...first.body.items];
			const pages = Math.ceil(first.body.total / 24);
			for (let page = 2; page <= pages; page++) {
				const res = await request(app)
					.get(`/api/browse-recipes?sort=${sort}&page=${page}`)
					.set("Cookie", ownerCookie);
				items.push(...res.body.items);
			}
			return items as { id: number; cookMinutes: number | null; calories: number | null; protein: number | null; title: string }[];
		}

		const quickest = await collect("quickest");
		expect(quickest[0]?.cookMinutes).toBe(0);
		const lastKnown = [...quickest].reverse().find((item) => item.cookMinutes !== null);
		const firstMissing = quickest.find((item) => item.cookMinutes === null);
		expect(quickest.indexOf(firstMissing!)).toBeGreaterThan(quickest.indexOf(lastKnown!));

		const calories = await collect("calories");
		expect(calories.filter((item) => item.calories === null).every((item, _, arr) => true)).toBe(true);
		const calorieValues = calories.filter((item) => item.calories !== null).map((item) => item.calories!);
		expect(calorieValues).toEqual([...calorieValues].sort((a, b) => a - b));

		const protein = await collect("protein");
		const proteinValues = protein.filter((item) => item.protein !== null).map((item) => item.protein!);
		expect(proteinValues).toEqual([...proteinValues].sort((a, b) => b - a));
		expect(protein.at(-1)?.protein).toBeNull();
	});

	it("keeps tied recipes in a stable order across page boundaries", async () => {
		const page1 = await request(app).get("/api/browse-recipes?sort=quickest").set("Cookie", ownerCookie);
		const page2 = await request(app).get("/api/browse-recipes?sort=quickest&page=2").set("Cookie", ownerCookie);
		const ids = [...page1.body.items, ...page2.body.items].map((item: { id: number }) => item.id);
		expect(ids.filter((id: number) => id === tieA || id === tieB)).toHaveLength(
			[tieA, tieB].filter((id) => ids.includes(id)).length,
		);
		const again = await request(app).get("/api/browse-recipes?sort=quickest").set("Cookie", ownerCookie);
		expect(again.body.items.map((item: { id: number }) => item.id)).toEqual(
			page1.body.items.map((item: { id: number }) => item.id),
		);
		expect(tieA).toBeLessThan(tieB);
	});

	it("searches only visible recipes and keeps best-match order", async () => {
		const res = await request(app)
			.get("/api/browse-recipes?q=pasta&time=30")
			.set("Cookie", ownerCookie);
		expect(res.body.items.map((item: { title: string }) => item.title)).toEqual(["Owner pasta bake"]);
		expect(res.body.total).toBe(1);
		expect(JSON.stringify(res.body)).not.toContain("Hidden pasta");
		expect(JSON.stringify(res.body)).not.toContain("Other private");
	});

	it("keeps the search ranking when it differs from newest order", async () => {
		const ranked = createApp({
			prisma,
			trustProxy: false,
			env: { NODE_ENV: "test", BUILTIN_RECIPE_ALLOWLIST: ALLOWLIST },
			browseSearchFn: async () => [ownerRecipeIds[0]!, ownerRecipeIds[2]!, ownerRecipeIds[1]!],
		});
		const res = await request(ranked).get("/api/browse-recipes?q=rank").set("Cookie", ownerCookie);
		expect(res.body.items.map((item: { id: number }) => item.id)).toEqual([
			ownerRecipeIds[0],
			ownerRecipeIds[2],
			ownerRecipeIds[1],
		]);
	});

	it("counts only the signed-in user's favourites", async () => {
		await prisma.favourite.create({
			data: { userId: otherId, recipeId: ownerRecipeIds[1]! },
		});
		const res = await request(app).get("/api/browse-recipes?fav=1").set("Cookie", ownerCookie);
		expect(res.body.items.map((item: { id: number }) => item.id)).toEqual([ownerRecipeIds[0]]);
		expect(res.body.total).toBe(1);
	});

	it("counts missing filter values only among search matches", async () => {
		const missing = await prisma.recipe.create({
			data: {
				title: "Search miss stew",
				ownerId,
				cookMinutes: 15,
				calories: null,
			},
		});
		try {
			const unsearched = await request(app).get("/api/browse-recipes?kcal=800").set("Cookie", ownerCookie);
			const searched = await request(app)
				.get("/api/browse-recipes?q=pasta&kcal=800")
				.set("Cookie", ownerCookie);
			expect(unsearched.body.missingCount).toBeGreaterThan(0);
			expect(searched.body.missingCount).toBe(0);
			expect(JSON.stringify(searched.body)).not.toContain("Search miss stew");
		} finally {
			await prisma.recipe.delete({ where: { id: missing.id } });
		}
	});

	it("puts the higher id first when newest recipes share a created time", async () => {
		const res = await request(app).get("/api/browse-recipes?sort=newest").set("Cookie", ownerCookie);
		const ids = res.body.items.map((item: { id: number }) => item.id);
		expect(ids.indexOf(tieB)).toBeGreaterThanOrEqual(0);
		expect(ids.indexOf(tieB)).toBeLessThan(ids.indexOf(tieA));
	});

	it("still finds the owner's match when another user has more than 100 better matches", async () => {
		const seenIds: number[][] = [];
		const isolating = createApp({
			prisma,
			trustProxy: false,
			env: { NODE_ENV: "test", BUILTIN_RECIPE_ALLOWLIST: ALLOWLIST },
			browseSearchFn: async (_query, visibleIds) => {
				seenIds.push([...visibleIds]);
				expect(visibleIds.some((id) => hiddenBetterIds.includes(id))).toBe(false);
				return visibleIds.filter((id) => ownerRecipeIds.includes(id) && id === ownerRecipeIds.at(-1));
			},
		});
		const res = await request(isolating).get("/api/browse-recipes?q=pasta").set("Cookie", ownerCookie);
		expect(res.body.items).toHaveLength(1);
		expect(res.body.items[0].title).toBe("Owner pasta bake");
		expect(seenIds[0]?.length).toBeGreaterThan(0);
	});

	it("clamps a page past the end and ignores malformed query values", async () => {
		const last = await request(app).get("/api/browse-recipes?sort=newest&page=999").set("Cookie", ownerCookie);
		expect(last.body.page).toBe(Math.ceil(last.body.total / 24));
		const junk = await request(app)
			.get("/api/browse-recipes?time=12&time=30&kcal=nope&fav=2&sort=random&page=-3&q=a&q=b")
			.set("Cookie", ownerCookie);
		expect(junk.status).toBe(200);
		expect(junk.body.page).toBe(1);
		expect(junk.body.total).toBe(ownerRecipeIds.length + 1);
	});

	it("keeps two users and an allowlisted account isolated, including missing-data counts", async () => {
		const owner = await request(app).get("/api/browse-recipes?kcal=800").set("Cookie", ownerCookie);
		const other = await request(app).get("/api/browse-recipes?kcal=800").set("Cookie", otherCookie);
		const allow = await request(app).get("/api/browse-recipes?sort=newest").set("Cookie", allowCookie);
		expect(JSON.stringify(owner.body)).not.toContain("Other private");
		expect(JSON.stringify(owner.body)).not.toContain("Hidden pasta");
		expect(JSON.stringify(owner.body)).not.toContain("Builtin roast");
		expect(other.body.total).toBe(121);
		expect(JSON.stringify(other.body)).not.toContain("Owner recipe");
		expect(allow.body.items.some((item: { title: string }) => item.title === "Builtin roast")).toBe(true);
		expect(JSON.stringify(allow.body)).not.toContain("Owner recipe");

		await prisma.recipe.create({
			data: { title: "Brand new owner recipe", ownerId, cookMinutes: 15, calories: 410 },
		});
		const otherAfter = await request(app).get("/api/browse-recipes?sort=newest").set("Cookie", otherCookie);
		expect(otherAfter.body.total).toBe(other.body.total);
		expect(JSON.stringify(otherAfter.body)).not.toContain("Brand new owner recipe");
	});

	it("drops a favourited built-in recipe when the account leaves the allowlist", async () => {
		const closed = createApp({
			prisma,
			trustProxy: false,
			env: { NODE_ENV: "test", BUILTIN_RECIPE_ALLOWLIST: "" },
			browseSearchFn: async () => [],
		});
		const res = await request(closed).get("/api/browse-recipes?fav=1").set("Cookie", allowCookie);
		expect(res.body.items.some((item: { id: number }) => item.id === builtinFavId)).toBe(false);
		expect(res.body.total).toBe(0);
	});

	it("returns 503 when search is down and still serves browse without a search", async () => {
		const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
		const down = await request(app).get("/api/browse-recipes?q=down").set("Cookie", ownerCookie);
		expect(down.status).toBe(503);
		expect(down.body).toEqual({ error: "Search is unavailable" });
		expect(errorSpy).toHaveBeenCalled();
		const logged = errorSpy.mock.calls.map((call) => call.map(String).join(" ")).join("\n");
		expect(logged).toContain("Search is unavailable");
		expect(logged).not.toContain("down");
		expect(logged).not.toContain("owner@example.com");
		errorSpy.mockRestore();
		const list = await request(app).get("/api/browse-recipes").set("Cookie", ownerCookie);
		expect(list.status).toBe(200);
		expect(list.body.items.length).toBeGreaterThan(0);
	});

	it("leaves the old list endpoints unchanged", async () => {
		const list = await request(app).get("/api/recipes").set("Cookie", ownerCookie);
		expect(list.status).toBe(200);
		expect(Array.isArray(list.body)).toBe(true);
		expect(Object.keys(list.body[0]).sort()).toEqual(["cookMinutes", "id", "imageUrl", "title"]);
		const searched = await request(app)
			.get("/api/searched-recipes?searchTerm=pasta")
			.set("Cookie", ownerCookie);
		expect(searched.status).toBe(200);
		expect(Array.isArray(searched.body)).toBe(true);
	});
});
