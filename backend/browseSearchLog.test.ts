import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { execFileSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { inspect } from "util";
import request from "supertest";
import type { PrismaClient } from "./generated/prisma/client";
import { createPrismaClient } from "./lib/prisma";
import { createApp } from "./app";
import { hashPassword } from "./auth";
import { resetTypesenseClients } from "./search/typesenseClient";

const BACKEND_DIR = path.resolve(__dirname);
const PASSWORD = "correct-password-123";
const QUERY = "secret-soup";

describe("browse search outage log", () => {
	let tempDir: string;
	let prisma: PrismaClient;
	let app: ReturnType<typeof createApp>;
	let ownerCookie: string;
	let recipeId: number;
	const previousHost = process.env.TYPESENSE_HOST;
	const previousPort = process.env.TYPESENSE_PORT;

	beforeAll(async () => {
		process.env.TYPESENSE_HOST = "127.0.0.1";
		process.env.TYPESENSE_PORT = "1";
		resetTypesenseClients();

		tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "dinner-droid-search-log-"));
		const databaseUrl = `file:${path.join(tempDir, "test.db")}`;
		execFileSync("npx", ["prisma", "migrate", "deploy"], {
			cwd: BACKEND_DIR,
			env: { ...process.env, DATABASE_URL: databaseUrl },
			stdio: "pipe",
		});
		prisma = createPrismaClient(databaseUrl);
		await prisma.$connect();

		app = createApp({
			prisma,
			trustProxy: false,
			env: { NODE_ENV: "test", BUILTIN_RECIPE_ALLOWLIST: "" },
		});

		const passwordHash = await hashPassword(PASSWORD);
		const owner = await prisma.user.create({ data: { email: "owner@example.com", passwordHash } });
		const recipe = await prisma.recipe.create({
			data: { title: "Hidden log stew", ownerId: owner.id, cookMinutes: 20, calories: 400, protein: 20 },
		});
		recipeId = recipe.id;
		const login = await request(app).post("/api/auth/login").send({ email: "owner@example.com", password: PASSWORD });
		expect(login.status).toBe(200);
		ownerCookie = ((login.headers["set-cookie"] as unknown as string[] | undefined)?.[0] ?? "").split(";")[0] ?? "";
	});

	afterAll(async () => {
		resetTypesenseClients();
		if (previousHost === undefined) delete process.env.TYPESENSE_HOST;
		else process.env.TYPESENSE_HOST = previousHost;
		if (previousPort === undefined) delete process.env.TYPESENSE_PORT;
		else process.env.TYPESENSE_PORT = previousPort;
		await prisma.$disconnect();
		fs.rmSync(tempDir, { recursive: true, force: true });
	});

	it("logs a refused Typesense connection without the search or visible recipe ids", async () => {
		const spies = (["log", "info", "warn", "error"] as const).map((method) =>
			vi.spyOn(console, method).mockImplementation(() => {}),
		);
		const res = await request(app).get(`/api/browse-recipes?q=${QUERY}`).set("Cookie", ownerCookie);
		expect(res.status).toBe(503);
		expect(res.body).toEqual({ error: "Search is unavailable" });

		const logged = spies
			.flatMap((spy) => spy.mock.calls)
			.map((call) => call.map((arg) => inspect(arg, { depth: null, getters: true })).join(" "))
			.join("\n");
		for (const spy of spies) spy.mockRestore();

		expect(logged).toContain("Search is unavailable");
		expect(logged).toMatch(/ECONNREFUSED|503|ECONN/);
		expect(logged).not.toContain(QUERY);
		expect(logged).not.toContain(`id:[${recipeId}]`);
		expect(logged).not.toContain("owner@example.com");
	});
});
