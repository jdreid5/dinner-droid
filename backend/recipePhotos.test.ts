import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { execFileSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import request from "supertest";
import sharp from "sharp";
import type { PrismaClient } from "./generated/prisma/client";
import { createApp } from "./app";
import { COOKIE_NAME, hashPassword } from "./auth";
import { createPrismaClient } from "./lib/prisma";
import { recipePhotoUrl } from "./lib/recipePhotoKeys";
import {
	createMemoryPhotoStorage,
	createUnconfiguredPhotoStorage,
	PHOTO_STORAGE_UNCONFIGURED_ERROR,
} from "./lib/recipePhotoStorage";
import {
	RECIPE_PHOTO_TOO_LARGE_ERROR,
	RECIPE_PHOTO_UNSUPPORTED_ERROR,
} from "./lib/recipePhotoProcess";
import { RECIPE_PHOTO_MAX_BYTES } from "./lib/recipePhotoKeys";
import { RECIPE_PHOTO_OWNER_ERROR } from "./lib/userRecipeWrite";
import { deleteUserPhotoFiles } from "./lib/deleteUserPhotos";

const BACKEND_DIR = path.resolve(__dirname);
const PASSWORD = "correct-password-123";
const TEST_ENV = {
	NODE_ENV: "test",
	BUILTIN_RECIPE_ALLOWLIST: "",
};

async function jpegBytes(width = 48, height = 32): Promise<Buffer> {
	return sharp({
		create: { width, height, channels: 3, background: { r: 12, g: 90, b: 40 } },
	})
		.jpeg()
		.toBuffer();
}

function recipeBody(overrides: Record<string, unknown> = {}) {
	return {
		title: "Photo pasta",
		servings: 2,
		cookMinutes: 20,
		imageUrl: null,
		steps: [{ n: 1, body: "Boil the pasta." }],
		ingredients: ["1 tsp salt"],
		tags: [],
		...overrides,
	};
}

describe("recipe photo uploads (SQLite)", () => {
	let tempDir: string;
	let prisma: PrismaClient;
	let ownerCookie: string;
	let otherCookie: string;
	let ownerId: number;
	let storage: ReturnType<typeof createMemoryPhotoStorage>;

	function extractCookie(res: request.Response): string {
		const header = (res.headers["set-cookie"] as unknown as string[] | undefined)?.[0] ?? "";
		return header.split(";")[0] ?? "";
	}

	function appFor(
		overrides: {
			photoStorage?: ReturnType<typeof createMemoryPhotoStorage> | ReturnType<typeof createUnconfiguredPhotoStorage>;
			photoMax?: number;
		} = {},
	) {
		return createApp({
			prisma,
			trustProxy: false,
			env: TEST_ENV,
			authRateLimit: { loginMax: 1000, signupMax: 1000 },
			recipeWriteRateLimit: { max: 1000, windowMs: 60_000 },
			recipePhotoRateLimit: { max: overrides.photoMax ?? 1000, windowMs: 60_000 },
			photoStorage: overrides.photoStorage ?? storage,
			recipeWrites: {
				indexRecipe: async () => undefined,
				removeRecipesFromSearch: async () => undefined,
			},
			accountDeletion: {
				removeRecipesFromSearch: async () => undefined,
			},
		});
	}

	async function login(email: string): Promise<string> {
		const res = await request(appFor()).post("/api/auth/login").send({ email, password: PASSWORD });
		expect(res.status).toBe(200);
		const cookie = extractCookie(res);
		expect(cookie).toContain(`${COOKIE_NAME}=`);
		return cookie;
	}

	beforeAll(async () => {
		tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "dinner-droid-recipe-photos-"));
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
		const owner = await prisma.user.create({
			data: { email: "photo-owner@example.com", passwordHash },
		});
		await prisma.user.create({
			data: { email: "photo-other@example.com", passwordHash },
		});
		ownerId = owner.id;
		await prisma.ingredient.create({ data: { name: "salt", isPantry: true } });
	});

	beforeEach(() => {
		storage = createMemoryPhotoStorage();
	});

	afterAll(async () => {
		await prisma.$disconnect();
		fs.rmSync(tempDir, { recursive: true, force: true });
	});

	it("requires authentication to upload a photo", async () => {
		ownerCookie = await login("photo-owner@example.com");
		otherCookie = await login("photo-other@example.com");
		const res = await request(appFor())
			.post("/api/recipes/photos")
			.attach("photo", await jpegBytes(), { filename: "dish.jpg", contentType: "image/jpeg" });
		expect(res.status).toBe(401);
	});

	it("returns 503 when photo storage is not configured", async () => {
		ownerCookie = ownerCookie || (await login("photo-owner@example.com"));
		const res = await request(appFor({ photoStorage: createUnconfiguredPhotoStorage() }))
			.post("/api/recipes/photos")
			.set("Cookie", ownerCookie)
			.attach("photo", await jpegBytes(), { filename: "dish.jpg", contentType: "image/jpeg" });
		expect(res.status).toBe(503);
		expect(res.body).toEqual({ error: PHOTO_STORAGE_UNCONFIGURED_ERROR });
	});

	it("rate limits photo uploads per user", async () => {
		ownerCookie = ownerCookie || (await login("photo-owner@example.com"));
		const app = appFor({ photoMax: 2 });
		const photo = await jpegBytes();
		const first = await request(app)
			.post("/api/recipes/photos")
			.set("Cookie", ownerCookie)
			.attach("photo", photo, { filename: "a.jpg", contentType: "image/jpeg" });
		const second = await request(app)
			.post("/api/recipes/photos")
			.set("Cookie", ownerCookie)
			.attach("photo", photo, { filename: "b.jpg", contentType: "image/jpeg" });
		const third = await request(app)
			.post("/api/recipes/photos")
			.set("Cookie", ownerCookie)
			.attach("photo", photo, { filename: "c.jpg", contentType: "image/jpeg" });
		expect(first.status).toBe(201);
		expect(second.status).toBe(201);
		expect(third.status).toBe(429);
		expect(third.body.error).toMatch(/Too many photo uploads/);
	});

	it("rejects spoofed, invalid, and oversized files with 400", async () => {
		ownerCookie = ownerCookie || (await login("photo-owner@example.com"));
		const spoofed = await request(appFor())
			.post("/api/recipes/photos")
			.set("Cookie", ownerCookie)
			.attach("photo", Buffer.from("not-an-image"), {
				filename: "dish.jpg",
				contentType: "image/jpeg",
			});
		expect(spoofed.status).toBe(400);
		expect(spoofed.body.error).toBe(RECIPE_PHOTO_UNSUPPORTED_ERROR);

		const oversized = await request(appFor())
			.post("/api/recipes/photos")
			.set("Cookie", ownerCookie)
			.attach("photo", Buffer.alloc(RECIPE_PHOTO_MAX_BYTES + 1), {
				filename: "huge.jpg",
				contentType: "image/jpeg",
			});
		expect(oversized.status).toBe(400);
		expect(oversized.body.error).toBe(RECIPE_PHOTO_TOO_LARGE_ERROR);

		const fakeHeic = Buffer.alloc(32);
		fakeHeic.write("xxxxftypheic", 0, "ascii");
		const heic = await request(appFor())
			.post("/api/recipes/photos")
			.set("Cookie", ownerCookie)
			.attach("photo", fakeHeic, { filename: "IMG_0001.HEIC", contentType: "image/heic" });
		expect(heic.status).toBe(400);
		expect(heic.body.error).toBe(RECIPE_PHOTO_UNSUPPORTED_ERROR);
	});

	it("stores a processed WebP and serves it only to the recipe owner", async () => {
		ownerCookie = ownerCookie || (await login("photo-owner@example.com"));
		otherCookie = otherCookie || (await login("photo-other@example.com"));
		const uploaded = await request(appFor())
			.post("/api/recipes/photos")
			.set("Cookie", ownerCookie)
			.attach("photo", await jpegBytes(1800, 900), {
				filename: "dish.jpg",
				contentType: "image/jpeg",
			});
		expect(uploaded.status).toBe(201);
		expect(uploaded.body.imageKey).toMatch(new RegExp(`^users/${ownerId}/`));
		expect(uploaded.body.imageUrl).toBe(recipePhotoUrl(uploaded.body.imageKey));
		expect(storage.objects.has(uploaded.body.imageKey)).toBe(true);

		const stored = storage.objects.get(uploaded.body.imageKey);
		const meta = await sharp(stored!.body).metadata();
		expect(meta.format).toBe("webp");
		expect(Math.max(meta.width ?? 0, meta.height ?? 0)).toBeLessThanOrEqual(1600);

		const created = await request(appFor())
			.post("/api/recipes")
			.set("Cookie", ownerCookie)
			.send(recipeBody({ imageKey: uploaded.body.imageKey, imageUrl: uploaded.body.imageUrl }));
		expect(created.status).toBe(201);
		expect(created.body.imageKey).toBe(uploaded.body.imageKey);
		expect(created.body.imageUrl).toBe(uploaded.body.imageUrl);

		const ownerGet = await request(appFor())
			.get(uploaded.body.imageUrl)
			.set("Cookie", ownerCookie);
		expect(ownerGet.status).toBe(200);
		expect(ownerGet.headers["content-type"]).toMatch(/image\/webp/);
		expect(ownerGet.headers["cache-control"]).toMatch(/private/);

		const otherGet = await request(appFor())
			.get(uploaded.body.imageUrl)
			.set("Cookie", otherCookie);
		expect(otherGet.status).toBe(404);

		const signedOut = await request(appFor()).get(uploaded.body.imageUrl);
		expect(signedOut.status).toBe(404);
	});

	it("keeps external image URLs as links and does not delete them from storage", async () => {
		ownerCookie = ownerCookie || (await login("photo-owner@example.com"));
		const created = await request(appFor())
			.post("/api/recipes")
			.set("Cookie", ownerCookie)
			.send(recipeBody({ imageUrl: "https://cdn.example.com/imported.jpg" }));
		expect(created.status).toBe(201);
		expect(created.body.imageUrl).toBe("https://cdn.example.com/imported.jpg");
		expect(created.body.imageKey).toBeNull();

		const deleted = await request(appFor())
			.delete(`/api/recipes/${created.body.id}`)
			.set("Cookie", ownerCookie)
			.send({ confirm: true });
		expect(deleted.status).toBe(200);
		expect(storage.objects.size).toBe(0);
	});

	it("rejects attaching or reading another user's uploaded object", async () => {
		ownerCookie = ownerCookie || (await login("photo-owner@example.com"));
		otherCookie = otherCookie || (await login("photo-other@example.com"));
		const uploaded = await request(appFor())
			.post("/api/recipes/photos")
			.set("Cookie", ownerCookie)
			.attach("photo", await jpegBytes(), { filename: "dish.jpg", contentType: "image/jpeg" });
		expect(uploaded.status).toBe(201);

		const hijack = await request(appFor())
			.post("/api/recipes")
			.set("Cookie", otherCookie)
			.send(recipeBody({ imageKey: uploaded.body.imageKey }));
		expect(hijack.status).toBe(403);
		expect(hijack.body.error).toBe(RECIPE_PHOTO_OWNER_ERROR);

		const hijackUrl = await request(appFor())
			.post("/api/recipes")
			.set("Cookie", otherCookie)
			.send(recipeBody({ imageUrl: uploaded.body.imageUrl }));
		expect(hijackUrl.status).toBe(403);
	});

	it("does not keep a new private ingredient when photo validation fails", async () => {
		ownerCookie = ownerCookie || (await login("photo-owner@example.com"));
		const failed = await request(appFor())
			.post("/api/recipes")
			.set("Cookie", ownerCookie)
			.send(
				recipeBody({
					title: "Failed photo save",
					imageKey: `users/${ownerId}/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee.webp`,
					ingredients: [{ line: "1 tsp orphan spice", createPrivateName: "Orphan spice" }],
				}),
			);
		expect(failed.status).toBe(400);
		expect(
			await prisma.userIngredient.findFirst({
				where: { ownerId: ownerId, name: "Orphan spice" },
			}),
		).toBeNull();
	});

	it("deletes an unattached upload and refuses to delete an attached photo", async () => {
		ownerCookie = ownerCookie || (await login("photo-owner@example.com"));
		otherCookie = otherCookie || (await login("photo-other@example.com"));
		const uploaded = await request(appFor())
			.post("/api/recipes/photos")
			.set("Cookie", ownerCookie)
			.attach("photo", await jpegBytes(), { filename: "loose.jpg", contentType: "image/jpeg" });
		expect(uploaded.status).toBe(201);

		const stolen = await request(appFor())
			.delete("/api/recipes/photos")
			.set("Cookie", otherCookie)
			.send({ imageKey: uploaded.body.imageKey });
		expect(stolen.status).toBe(403);
		expect(storage.objects.has(uploaded.body.imageKey)).toBe(true);

		const removed = await request(appFor())
			.delete("/api/recipes/photos")
			.set("Cookie", ownerCookie)
			.send({ imageKey: uploaded.body.imageKey });
		expect(removed.status).toBe(200);
		expect(storage.objects.has(uploaded.body.imageKey)).toBe(false);

		const attachedUpload = await request(appFor())
			.post("/api/recipes/photos")
			.set("Cookie", ownerCookie)
			.attach("photo", await jpegBytes(), { filename: "kept.jpg", contentType: "image/jpeg" });
		const created = await request(appFor())
			.post("/api/recipes")
			.set("Cookie", ownerCookie)
			.send(recipeBody({ title: "Attached photo", imageKey: attachedUpload.body.imageKey }));
		expect(created.status).toBe(201);
		const blocked = await request(appFor())
			.delete("/api/recipes/photos")
			.set("Cookie", ownerCookie)
			.send({ imageKey: attachedUpload.body.imageKey });
		expect(blocked.status).toBe(400);
		expect(storage.objects.has(attachedUpload.body.imageKey)).toBe(true);
	});

	it("cleans up replaced and removed photos, recipe deletes, and account deletes", async () => {
		ownerCookie = ownerCookie || (await login("photo-owner@example.com"));
		const first = await request(appFor())
			.post("/api/recipes/photos")
			.set("Cookie", ownerCookie)
			.attach("photo", await jpegBytes(), { filename: "one.jpg", contentType: "image/jpeg" });
		const created = await request(appFor())
			.post("/api/recipes")
			.set("Cookie", ownerCookie)
			.send(recipeBody({ imageKey: first.body.imageKey }));
		expect(created.status).toBe(201);
		expect(storage.objects.has(first.body.imageKey)).toBe(true);

		const second = await request(appFor())
			.post("/api/recipes/photos")
			.set("Cookie", ownerCookie)
			.attach("photo", await jpegBytes(), { filename: "two.jpg", contentType: "image/jpeg" });
		const replaced = await request(appFor())
			.put(`/api/recipes/${created.body.id}`)
			.set("Cookie", ownerCookie)
			.send(recipeBody({ imageKey: second.body.imageKey }));
		expect(replaced.status).toBe(200);
		expect(storage.objects.has(first.body.imageKey)).toBe(false);
		expect(storage.objects.has(second.body.imageKey)).toBe(true);

		const removed = await request(appFor())
			.put(`/api/recipes/${created.body.id}`)
			.set("Cookie", ownerCookie)
			.send(recipeBody({ imageUrl: null, imageKey: null }));
		expect(removed.status).toBe(200);
		expect(removed.body.imageUrl).toBeNull();
		expect(removed.body.imageKey).toBeNull();
		expect(storage.objects.has(second.body.imageKey)).toBe(false);

		const third = await request(appFor())
			.post("/api/recipes/photos")
			.set("Cookie", ownerCookie)
			.attach("photo", await jpegBytes(), { filename: "three.jpg", contentType: "image/jpeg" });
		const again = await request(appFor())
			.put(`/api/recipes/${created.body.id}`)
			.set("Cookie", ownerCookie)
			.send(recipeBody({ imageKey: third.body.imageKey }));
		expect(again.status).toBe(200);

		const deleted = await request(appFor())
			.delete(`/api/recipes/${created.body.id}`)
			.set("Cookie", ownerCookie)
			.send({ confirm: true });
		expect(deleted.status).toBe(200);
		expect(storage.objects.has(third.body.imageKey)).toBe(false);

		const fourth = await request(appFor())
			.post("/api/recipes/photos")
			.set("Cookie", ownerCookie)
			.attach("photo", await jpegBytes(), { filename: "four.jpg", contentType: "image/jpeg" });
		const kept = await request(appFor())
			.post("/api/recipes")
			.set("Cookie", ownerCookie)
			.send(recipeBody({ title: "Account photo", imageKey: fourth.body.imageKey }));
		expect(kept.status).toBe(201);

		const orphan = await request(appFor())
			.post("/api/recipes/photos")
			.set("Cookie", ownerCookie)
			.attach("photo", await jpegBytes(), { filename: "orphan.jpg", contentType: "image/jpeg" });
		expect(orphan.status).toBe(201);
		expect(storage.objects.has(orphan.body.imageKey)).toBe(true);

		const account = await request(appFor())
			.delete("/api/account")
			.set("Cookie", ownerCookie)
			.send({ confirm: "DELETE" });
		expect(account.status).toBe(200);
		expect(storage.objects.has(fourth.body.imageKey)).toBe(false);
		expect(storage.objects.has(orphan.body.imageKey)).toBe(false);
	});

	it("does not throw when cleanup cannot find a stored object", async () => {
		await expect(
			deleteUserPhotoFiles(
				[
					{
						userId: 1,
						recipeId: 2,
						imageUrl: recipePhotoUrl("users/1/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee.webp"),
						imageKey: "users/1/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee.webp",
						source: "recipe",
					},
				],
				storage,
			),
		).resolves.toBeUndefined();
	});
});
