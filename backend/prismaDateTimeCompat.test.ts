import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createHash } from "crypto";
import { execFileSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import request from "supertest";
import type { PrismaClient } from "./generated/prisma/client";
import { createApp } from "./app";
import { COOKIE_NAME } from "./auth";
import { createPrismaClient } from "./lib/prisma";

const BACKEND_DIR = path.resolve(__dirname);

function sha256(input: string): string {
	return createHash("sha256").update(input).digest("hex");
}

describe("Prisma 7 SQLite DateTime compatibility with legacy Prisma 6 epoch-ms INTEGER rows", () => {
	let tempDir: string;
	let dbPath: string;
	let prisma: PrismaClient;

	let userId: number;
	const now = new Date("2026-12-05T12:00:00.000Z");

	const legacyExpiredRawToken = "legacy-expired-session-raw-token";
	const legacyValidRawToken = "legacy-valid-session-raw-token";
	const v7ExpiredRawToken = "v7-expired-session-raw-token";
	const v7ValidRawToken = "v7-valid-session-raw-token";

	beforeAll(async () => {
		tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "dinner-droid-dt-compat-"));
		dbPath = path.join(tempDir, "compat.db");
		const databaseUrl = `file:${dbPath}`;

		execFileSync("npx", ["prisma", "migrate", "deploy"], {
			cwd: BACKEND_DIR,
			env: { ...process.env, DATABASE_URL: databaseUrl },
			stdio: "pipe",
		});

		prisma = createPrismaClient(databaseUrl);
		await prisma.$connect();
		await prisma.$executeRawUnsafe("PRAGMA foreign_keys = ON;");

		// Seed a legacy user using raw SQL with Prisma 6 epoch-ms INTEGER timestamps
		const userCreatedMs = new Date("2026-06-01T10:00:00.000Z").getTime();
		await prisma.$executeRawUnsafe(
			`INSERT INTO "User" ("email", "name", "createdAt", "updatedAt") VALUES (?, ?, ?, ?)`,
			"compat@example.com",
			"Compat User",
			userCreatedMs,
			userCreatedMs,
		);
		const user = await prisma.user.findUniqueOrThrow({
			where: { email: "compat@example.com" },
		});
		userId = user.id;

		// Seed legacy sessions (both expired and still-valid) as epoch-ms INTEGERs
		const legacyExpiredAt = new Date("2026-11-01T00:00:00.000Z").getTime();
		const legacyValidAt = new Date("2027-01-15T00:00:00.000Z").getTime();
		const legacyCreated1 = new Date("2026-10-01T00:00:00.000Z").getTime();
		const legacyCreated2 = new Date("2026-11-20T00:00:00.000Z").getTime();

		await prisma.$executeRawUnsafe(
			`INSERT INTO "Session" ("id", "userId", "tokenHash", "expiresAt", "createdAt", "updatedAt")
			 VALUES (?, ?, ?, ?, ?, ?)`,
			"sess_legacy_expired",
			userId,
			sha256(legacyExpiredRawToken),
			legacyExpiredAt,
			legacyCreated1,
			legacyCreated1,
		);
		await prisma.$executeRawUnsafe(
			`INSERT INTO "Session" ("id", "userId", "tokenHash", "expiresAt", "createdAt", "updatedAt")
			 VALUES (?, ?, ?, ?, ?, ?)`,
			"sess_legacy_valid",
			userId,
			sha256(legacyValidRawToken),
			legacyValidAt,
			legacyCreated2,
			legacyCreated2,
		);

		// Create new v7 sessions with interleaved expiresAt and createdAt values
		await prisma.session.create({
			data: {
				id: "sess_v7_expired",
				userId,
				tokenHash: sha256(v7ExpiredRawToken),
				expiresAt: new Date("2026-11-15T00:00:00.000Z"),
				createdAt: new Date("2026-10-15T00:00:00.000Z"),
			},
		});
		await prisma.session.create({
			data: {
				id: "sess_v7_valid",
				userId,
				tokenHash: sha256(v7ValidRawToken),
				expiresAt: new Date("2027-02-01T00:00:00.000Z"),
				createdAt: new Date("2026-12-01T00:00:00.000Z"),
			},
		});

		// Seed legacy PasswordResetToken rows (expired & still-valid) as INTEGERs
		await prisma.$executeRawUnsafe(
			`INSERT INTO "PasswordResetToken" ("id", "userId", "tokenHash", "expiresAt", "createdAt")
			 VALUES (?, ?, ?, ?, ?)`,
			"prt_legacy_expired",
			userId,
			sha256("prt-legacy-expired"),
			new Date("2026-12-01T00:00:00.000Z").getTime(),
			new Date("2026-11-30T00:00:00.000Z").getTime(),
		);
		await prisma.$executeRawUnsafe(
			`INSERT INTO "PasswordResetToken" ("id", "userId", "tokenHash", "expiresAt", "createdAt")
			 VALUES (?, ?, ?, ?, ?)`,
			"prt_legacy_valid",
			userId,
			sha256("prt-legacy-valid"),
			new Date("2026-12-10T00:00:00.000Z").getTime(),
			new Date("2026-12-04T00:00:00.000Z").getTime(),
		);

		// Create new v7 PasswordResetToken rows
		await prisma.passwordResetToken.create({
			data: {
				id: "prt_v7_expired",
				userId,
				tokenHash: sha256("prt-v7-expired"),
				expiresAt: new Date("2026-12-03T00:00:00.000Z"),
			},
		});
		await prisma.passwordResetToken.create({
			data: {
				id: "prt_v7_valid",
				userId,
				tokenHash: sha256("prt-v7-valid"),
				expiresAt: new Date("2026-12-20T00:00:00.000Z"),
			},
		});

		// Seed legacy EmailVerificationToken rows (expired & still-valid) as INTEGERs
		await prisma.$executeRawUnsafe(
			`INSERT INTO "EmailVerificationToken" ("id", "userId", "email", "tokenHash", "expiresAt", "createdAt")
			 VALUES (?, ?, ?, ?, ?, ?)`,
			"evt_legacy_expired",
			userId,
			"compat@example.com",
			sha256("evt-legacy-expired"),
			new Date("2026-11-25T00:00:00.000Z").getTime(),
			new Date("2026-11-24T00:00:00.000Z").getTime(),
		);
		await prisma.$executeRawUnsafe(
			`INSERT INTO "EmailVerificationToken" ("id", "userId", "email", "tokenHash", "expiresAt", "createdAt")
			 VALUES (?, ?, ?, ?, ?, ?)`,
			"evt_legacy_valid",
			userId,
			"compat@example.com",
			sha256("evt-legacy-valid"),
			new Date("2026-12-12T00:00:00.000Z").getTime(),
			new Date("2026-12-04T00:00:00.000Z").getTime(),
		);

		// Create new v7 EmailVerificationToken rows
		await prisma.emailVerificationToken.create({
			data: {
				id: "evt_v7_expired",
				userId,
				email: "compat@example.com",
				tokenHash: sha256("evt-v7-expired"),
				expiresAt: new Date("2026-12-02T00:00:00.000Z"),
			},
		});
		await prisma.emailVerificationToken.create({
			data: {
				id: "evt_v7_valid",
				userId,
				email: "compat@example.com",
				tokenHash: sha256("evt-v7-valid"),
				expiresAt: new Date("2026-12-25T00:00:00.000Z"),
			},
		});

		// Seed legacy Plan rows with interleaved startsOn and createdAt INTEGERs
		await prisma.$executeRawUnsafe(
			`INSERT INTO "Plan" ("ownerId", "startsOn", "notes", "createdAt", "updatedAt")
			 VALUES (?, ?, ?, ?, ?)`,
			userId,
			new Date("2026-11-01T00:00:00.000Z").getTime(),
			"plan_1_legacy",
			new Date("2026-10-01T00:00:00.000Z").getTime(),
			new Date("2026-10-01T00:00:00.000Z").getTime(),
		);
		await prisma.$executeRawUnsafe(
			`INSERT INTO "Plan" ("ownerId", "startsOn", "notes", "createdAt", "updatedAt")
			 VALUES (?, ?, ?, ?, ?)`,
			userId,
			new Date("2026-12-10T00:00:00.000Z").getTime(),
			"plan_3_legacy",
			new Date("2026-11-15T00:00:00.000Z").getTime(),
			new Date("2026-11-15T00:00:00.000Z").getTime(),
		);

		// Create new v7 Plan rows interleaving with legacy rows
		await prisma.plan.create({
			data: {
				ownerId: userId,
				startsOn: new Date("2026-11-20T00:00:00.000Z"),
				notes: "plan_2_v7",
				createdAt: new Date("2026-10-20T00:00:00.000Z"),
			},
		});
		await prisma.plan.create({
			data: {
				ownerId: userId,
				startsOn: new Date("2026-12-25T00:00:00.000Z"),
				notes: "plan_4_v7",
				createdAt: new Date("2026-12-01T00:00:00.000Z"),
			},
		});
	});

	afterAll(async () => {
		if (prisma) {
			await prisma.$disconnect();
		}
		if (tempDir && fs.existsSync(tempDir)) {
			fs.rmSync(tempDir, { recursive: true, force: true });
		}
	});

	it("stores all new Prisma 7 DateTime writes as SQLite INTEGER epoch-ms", async () => {
		const sessionTypes = await prisma.$queryRawUnsafe<
			Array<{
				id: string;
				expiresType: string;
				createdType: string;
				updatedType: string;
				expiresRaw: number | bigint;
			}>
		>(
			`SELECT "id", typeof("expiresAt") AS expiresType, typeof("createdAt") AS createdType, typeof("updatedAt") AS updatedType, CAST("expiresAt" AS INTEGER) AS expiresRaw
			 FROM "Session" WHERE "id" IN ('sess_v7_expired', 'sess_v7_valid') ORDER BY "id" ASC`,
		);

		expect(sessionTypes).toHaveLength(2);
		for (const row of sessionTypes) {
			expect(row.expiresType).toBe("integer");
			expect(row.createdType).toBe("integer");
			expect(row.updatedType).toBe("integer");
		}
		expect(Number(sessionTypes[0]!.expiresRaw)).toBe(
			new Date("2026-11-15T00:00:00.000Z").getTime(),
		);
		expect(Number(sessionTypes[1]!.expiresRaw)).toBe(
			new Date("2027-02-01T00:00:00.000Z").getTime(),
		);

		const prtTypes = await prisma.$queryRawUnsafe<
			Array<{ expiresType: string; createdType: string }>
		>(
			`SELECT typeof("expiresAt") AS expiresType, typeof("createdAt") AS createdType
			 FROM "PasswordResetToken" WHERE "id" IN ('prt_v7_expired', 'prt_v7_valid')`,
		);
		expect(prtTypes).toHaveLength(2);
		for (const row of prtTypes) {
			expect(row.expiresType).toBe("integer");
			expect(row.createdType).toBe("integer");
		}

		const evtTypes = await prisma.$queryRawUnsafe<
			Array<{ expiresType: string; createdType: string }>
		>(
			`SELECT typeof("expiresAt") AS expiresType, typeof("createdAt") AS createdType
			 FROM "EmailVerificationToken" WHERE "id" IN ('evt_v7_expired', 'evt_v7_valid')`,
		);
		expect(evtTypes).toHaveLength(2);
		for (const row of evtTypes) {
			expect(row.expiresType).toBe("integer");
			expect(row.createdType).toBe("integer");
		}

		const planTypes = await prisma.$queryRawUnsafe<
			Array<{ startsType: string; createdType: string; updatedType: string }>
		>(
			`SELECT typeof("startsOn") AS startsType, typeof("createdAt") AS createdType, typeof("updatedAt") AS updatedType
			 FROM "Plan" WHERE "notes" IN ('plan_2_v7', 'plan_4_v7')`,
		);
		expect(planTypes).toHaveLength(2);
		for (const row of planTypes) {
			expect(row.startsType).toBe("integer");
			expect(row.createdType).toBe("integer");
			expect(row.updatedType).toBe("integer");
		}
	});

	it("evaluates Session expiresAt > now and < now accurately across mixed legacy and v7 rows", async () => {
		const validSessions = await prisma.session.findMany({
			where: { expiresAt: { gt: now } },
			orderBy: { expiresAt: "asc" },
		});
		expect(validSessions.map((s) => s.id)).toEqual([
			"sess_legacy_valid",
			"sess_v7_valid",
		]);

		const expiredSessions = await prisma.session.findMany({
			where: { expiresAt: { lt: now } },
			orderBy: { expiresAt: "asc" },
		});
		expect(expiredSessions.map((s) => s.id)).toEqual([
			"sess_legacy_expired",
			"sess_v7_expired",
		]);
	});

	it("authenticates still-valid legacy sessions and rejects expired legacy sessions in auth middleware", async () => {
		const app = createApp({ prisma, trustProxy: false });

		const expiredRes = await request(app)
			.get("/api/auth/me")
			.set("Cookie", `${COOKIE_NAME}=${legacyExpiredRawToken}`);
		expect(expiredRes.status).toBe(401);

		const validRes = await request(app)
			.get("/api/auth/me")
			.set("Cookie", `${COOKIE_NAME}=${legacyValidRawToken}`);
		expect(validRes.status).toBe(200);
		expect(validRes.body.user.email).toBe("compat@example.com");

		// Confirm auth middleware's lastUsedAt update wrote an INTEGER
		const updatedTypes = await prisma.$queryRawUnsafe<
			Array<{ lastUsedType: string; updatedType: string }>
		>(
			`SELECT typeof("lastUsedAt") AS lastUsedType, typeof("updatedAt") AS updatedType
			 FROM "Session" WHERE "id" = 'sess_legacy_valid'`,
		);
		expect(updatedTypes[0]?.lastUsedType).toBe("integer");
		expect(updatedTypes[0]?.updatedType).toBe("integer");
	});

	it("evaluates PasswordResetToken and EmailVerificationToken expiry accurately across mixed rows", async () => {
		const validReset = await prisma.passwordResetToken.findMany({
			where: { expiresAt: { gt: now } },
			orderBy: { expiresAt: "asc" },
		});
		expect(validReset.map((t) => t.id)).toEqual([
			"prt_legacy_valid",
			"prt_v7_valid",
		]);

		const expiredReset = await prisma.passwordResetToken.findMany({
			where: { expiresAt: { lt: now } },
			orderBy: { expiresAt: "asc" },
		});
		expect(expiredReset.map((t) => t.id)).toEqual([
			"prt_legacy_expired",
			"prt_v7_expired",
		]);

		const validVerify = await prisma.emailVerificationToken.findMany({
			where: { expiresAt: { gt: now } },
			orderBy: { expiresAt: "asc" },
		});
		expect(validVerify.map((t) => t.id)).toEqual([
			"evt_legacy_valid",
			"evt_v7_valid",
		]);

		const expiredVerify = await prisma.emailVerificationToken.findMany({
			where: { expiresAt: { lt: now } },
			orderBy: { expiresAt: "asc" },
		});
		expect(expiredVerify.map((t) => t.id)).toEqual([
			"evt_legacy_expired",
			"evt_v7_expired",
		]);
	});

	it("evaluates createdAt range filters accurately across mixed legacy and v7 rows", async () => {
		const windowStart = new Date("2026-10-10T00:00:00.000Z");
		const windowEnd = new Date("2026-11-25T00:00:00.000Z");

		const sessionsInWindow = await prisma.session.findMany({
			where: {
				createdAt: {
					gte: windowStart,
					lte: windowEnd,
				},
			},
			orderBy: { createdAt: "asc" },
		});
		expect(sessionsInWindow.map((s) => s.id)).toEqual([
			"sess_v7_expired",
			"sess_legacy_valid",
		]);

		const plansInWindow = await prisma.plan.findMany({
			where: {
				createdAt: {
					gte: windowStart,
					lte: windowEnd,
				},
			},
			orderBy: { createdAt: "asc" },
		});
		expect(plansInWindow.map((p) => p.notes)).toEqual([
			"plan_2_v7",
			"plan_3_legacy",
		]);
	});

	it("evaluates Plan startsOn date comparisons and DateTime orderBy across interleaved legacy and v7 rows", async () => {
		const upcomingPlans = await prisma.plan.findMany({
			where: { startsOn: { gt: now } },
			orderBy: { startsOn: "asc" },
		});
		expect(upcomingPlans.map((p) => p.notes)).toEqual([
			"plan_3_legacy",
			"plan_4_v7",
		]);

		const pastPlans = await prisma.plan.findMany({
			where: { startsOn: { lte: now } },
			orderBy: { startsOn: "asc" },
		});
		expect(pastPlans.map((p) => p.notes)).toEqual([
			"plan_1_legacy",
			"plan_2_v7",
		]);

		// Interleaved chronological orderBy across legacy and v7 rows (asc & desc)
		const plansAsc = await prisma.plan.findMany({
			orderBy: { startsOn: "asc" },
		});
		expect(plansAsc.map((p) => p.notes)).toEqual([
			"plan_1_legacy",
			"plan_2_v7",
			"plan_3_legacy",
			"plan_4_v7",
		]);

		const plansDesc = await prisma.plan.findMany({
			orderBy: { startsOn: "desc" },
		});
		expect(plansDesc.map((p) => p.notes)).toEqual([
			"plan_4_v7",
			"plan_3_legacy",
			"plan_2_v7",
			"plan_1_legacy",
		]);

		const sessionsByExpiryDesc = await prisma.session.findMany({
			orderBy: { expiresAt: "desc" },
		});
		expect(sessionsByExpiryDesc.map((s) => s.id)).toEqual([
			"sess_v7_valid",
			"sess_legacy_valid",
			"sess_v7_expired",
			"sess_legacy_expired",
		]);
	});
});
