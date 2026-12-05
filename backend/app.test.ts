import { afterEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import type { PrismaClient } from "./generated/prisma/client";
import {
	GENERIC_SERVER_ERROR,
	PROXY_SECRET_HEADER,
	SIGNUP_ACCEPTED_MESSAGE,
	createApp,
	resolveClientIp,
	resolveTrustProxy,
} from "./app";
import { hashPassword } from "./auth";

function createMockPrisma(overrides: Record<string, unknown> = {}) {
	return {
		$queryRaw: vi.fn().mockResolvedValue([]),
		user: {
			create: vi.fn().mockResolvedValue({ id: 1 }),
			findUnique: vi.fn().mockResolvedValue(null),
		},
		session: {
			create: vi.fn().mockResolvedValue({ id: "sess_1" }),
			findUnique: vi.fn().mockResolvedValue(null),
			update: vi.fn().mockResolvedValue({ id: "sess_1" }),
		},
		plan: {
			findMany: vi.fn().mockResolvedValue([]),
		},
		tag: {
			upsert: vi.fn().mockResolvedValue({ id: 1 }),
		},
		ingredient: {
			upsert: vi.fn().mockResolvedValue({ id: 1 }),
		},
		recipe: {
			create: vi.fn().mockResolvedValue({ id: 1, title: "Test" }),
		},
		recipeTag: {
			create: vi.fn().mockResolvedValue({}),
		},
		recipeIngredient: {
			upsert: vi.fn().mockResolvedValue({}),
		},
		...overrides,
	} as unknown as PrismaClient;
}

describe("resolveTrustProxy", () => {
	it("defaults to 1 hop in production", () => {
		expect(resolveTrustProxy({ NODE_ENV: "production" })).toBe(1);
	});

	it("defaults to 1 hop when running on Fly.io", () => {
		expect(resolveTrustProxy({ FLY_APP_NAME: "dinner-droid" })).toBe(1);
	});

	it("defaults to false outside production and Fly.io", () => {
		expect(resolveTrustProxy({ NODE_ENV: "development" })).toBe(false);
		expect(resolveTrustProxy({})).toBe(false);
	});

	it("honors explicit non-negative integer TRUST_PROXY values", () => {
		expect(resolveTrustProxy({ NODE_ENV: "production", TRUST_PROXY: "0" })).toBe(false);
		expect(resolveTrustProxy({ TRUST_PROXY: "1" })).toBe(1);
		expect(resolveTrustProxy({ TRUST_PROXY: "2" })).toBe(2);
	});

	it("rejects non-integer or permissive boolean TRUST_PROXY values", () => {
		expect(() => resolveTrustProxy({ TRUST_PROXY: "true" })).toThrow(/Invalid TRUST_PROXY/);
		expect(() => resolveTrustProxy({ TRUST_PROXY: "-1" })).toThrow(/Invalid TRUST_PROXY/);
		expect(() => resolveTrustProxy({ TRUST_PROXY: "1.5" })).toThrow(/Invalid TRUST_PROXY/);
	});
});

describe("security headers", () => {
	it("disables x-powered-by and sets helmet security headers", async () => {
		const prisma = createMockPrisma();
		const app = createApp({ prisma, trustProxy: false });

		const res = await request(app).get("/api/recipes");

		expect(res.status).toBe(200);
		expect(res.headers["x-powered-by"]).toBeUndefined();
		expect(res.headers["x-content-type-options"]).toBe("nosniff");
		expect(res.headers["x-frame-options"]).toBe("SAMEORIGIN");
		expect(res.headers["referrer-policy"]).toBe("no-referrer");
		expect(res.headers["cross-origin-resource-policy"]).toBe("same-origin");
		expect(res.headers["content-security-policy"]).toBeDefined();
	});
});

describe("auth rate limiting & Fly proxy handling", () => {
	it("rate limits /api/auth/login and returns JSON 429", async () => {
		const prisma = createMockPrisma();
		const app = createApp({
			prisma,
			trustProxy: false,
			authRateLimit: { loginMax: 2, loginWindowMs: 60_000 },
		});

		const r1 = await request(app)
			.post("/api/auth/login")
			.send({ email: "nobody@example.com", password: "wrongpassword" });
		const r2 = await request(app)
			.post("/api/auth/login")
			.send({ email: "nobody@example.com", password: "wrongpassword" });
		const r3 = await request(app)
			.post("/api/auth/login")
			.send({ email: "nobody@example.com", password: "wrongpassword" });

		expect(r1.status).toBe(401);
		expect(r2.status).toBe(401);
		expect(r3.status).toBe(429);
		expect(r3.body).toEqual({ error: "Too many login attempts. Please try again later." });
		expect(r3.headers["ratelimit"]).toBeDefined();
	});

	it("rate limits /api/auth/signup and returns JSON 429", async () => {
		const prisma = createMockPrisma();
		const app = createApp({
			prisma,
			trustProxy: false,
			authRateLimit: { signupMax: 2, signupWindowMs: 60_000 },
		});

		const r1 = await request(app)
			.post("/api/auth/signup")
			.send({ email: "bad-email", password: "short" });
		const r2 = await request(app)
			.post("/api/auth/signup")
			.send({ email: "bad-email", password: "short" });
		const r3 = await request(app)
			.post("/api/auth/signup")
			.send({ email: "bad-email", password: "short" });

		expect(r1.status).toBe(400);
		expect(r2.status).toBe(400);
		expect(r3.status).toBe(429);
		expect(r3.body).toEqual({ error: "Too many signup attempts. Please try again later." });
	});

	it("uses the rightmost X-Forwarded-For IP with trust proxy=1 and ignores spoofed prefixes", async () => {
		const prisma = createMockPrisma();
		const app = createApp({
			prisma,
			trustProxy: 1,
			authRateLimit: { loginMax: 2, loginWindowMs: 60_000 },
		});

		// Same client IP appended by Fly (203.0.113.10), even with rotating spoofed prefixes
		const r1 = await request(app)
			.post("/api/auth/login")
			.set("X-Forwarded-For", "198.51.100.1, 203.0.113.10")
			.send({ email: "user@example.com", password: "wrongpassword" });
		const r2 = await request(app)
			.post("/api/auth/login")
			.set("X-Forwarded-For", "198.51.100.2, 203.0.113.10")
			.send({ email: "user@example.com", password: "wrongpassword" });
		const r3 = await request(app)
			.post("/api/auth/login")
			.set("X-Forwarded-For", "198.51.100.3, 203.0.113.10")
			.send({ email: "user@example.com", password: "wrongpassword" });

		expect(r1.status).toBe(401);
		expect(r2.status).toBe(401);
		expect(r3.status).toBe(429);

		// A different client IP behind Fly (203.0.113.20) is tracked independently
		const otherClient = await request(app)
			.post("/api/auth/login")
			.set("X-Forwarded-For", "203.0.113.20")
			.send({ email: "user@example.com", password: "wrongpassword" });
		expect(otherClient.status).toBe(401);
	});

	it("does not apply login/signup rate limits to /api/auth/me", async () => {
		const prisma = createMockPrisma();
		const app = createApp({
			prisma,
			trustProxy: false,
			authRateLimit: { loginMax: 1, signupMax: 1, loginWindowMs: 60_000, signupWindowMs: 60_000 },
		});

		for (let i = 0; i < 4; i++) {
			const res = await request(app).get("/api/auth/me");
			expect(res.status).toBe(401);
		}
	});

	it("keys verified Vercel-proxied requests by real client IP even when sharing a Vercel egress IP", async () => {
		const prisma = createMockPrisma();
		const app = createApp({
			prisma,
			trustProxy: 1,
			proxySharedSecret: "vercel-fly-shared-secret",
			authRateLimit: { loginMax: 2, loginWindowMs: 60_000 },
		});

		// Client A (203.0.113.10) proxied via Vercel egress 76.76.21.10 -> Fly
		const a1 = await request(app)
			.post("/api/auth/login")
			.set(PROXY_SECRET_HEADER, "vercel-fly-shared-secret")
			.set("X-Vercel-Forwarded-For", "203.0.113.10")
			.set("X-Real-IP", "203.0.113.10")
			.set("X-Forwarded-For", "203.0.113.10, 76.76.21.10")
			.send({ email: "user@example.com", password: "wrongpassword" });
		const a2 = await request(app)
			.post("/api/auth/login")
			.set(PROXY_SECRET_HEADER, "vercel-fly-shared-secret")
			.set("X-Vercel-Forwarded-For", "203.0.113.10")
			.set("X-Real-IP", "203.0.113.10")
			.set("X-Forwarded-For", "203.0.113.10, 76.76.21.10")
			.send({ email: "user@example.com", password: "wrongpassword" });
		const a3 = await request(app)
			.post("/api/auth/login")
			.set(PROXY_SECRET_HEADER, "vercel-fly-shared-secret")
			.set("X-Vercel-Forwarded-For", "203.0.113.10")
			.set("X-Real-IP", "203.0.113.10")
			.set("X-Forwarded-For", "203.0.113.10, 76.76.21.10")
			.send({ email: "user@example.com", password: "wrongpassword" });

		expect(a1.status).toBe(401);
		expect(a2.status).toBe(401);
		expect(a3.status).toBe(429);

		// Client B (203.0.113.20) arriving through the SAME Vercel egress IP 76.76.21.10 is NOT locked out
		const b1 = await request(app)
			.post("/api/auth/login")
			.set(PROXY_SECRET_HEADER, "vercel-fly-shared-secret")
			.set("X-Vercel-Forwarded-For", "203.0.113.20")
			.set("X-Real-IP", "203.0.113.20")
			.set("X-Forwarded-For", "203.0.113.20, 76.76.21.10")
			.send({ email: "user@example.com", password: "wrongpassword" });

		expect(b1.status).toBe(401);
	});

	it("rejects spoofed Vercel headers from direct-to-Fly callers without a valid proxy secret", async () => {
		const prisma = createMockPrisma();
		const app = createApp({
			prisma,
			trustProxy: 1,
			proxySharedSecret: "vercel-fly-shared-secret",
			authRateLimit: { loginMax: 2, loginWindowMs: 60_000 },
		});

		// Direct caller (198.51.100.99 appended by Fly) forging Vercel headers + wrong/missing secret
		const r1 = await request(app)
			.post("/api/auth/login")
			.set("X-Vercel-Forwarded-For", "203.0.113.1")
			.set("X-Real-IP", "203.0.113.1")
			.set("X-Forwarded-For", "203.0.113.1, 198.51.100.99")
			.send({ email: "user@example.com", password: "wrongpassword" });
		const r2 = await request(app)
			.post("/api/auth/login")
			.set(PROXY_SECRET_HEADER, "wrong-secret")
			.set("X-Vercel-Forwarded-For", "203.0.113.2")
			.set("X-Real-IP", "203.0.113.2")
			.set("X-Forwarded-For", "203.0.113.2, 198.51.100.99")
			.send({ email: "user@example.com", password: "wrongpassword" });
		const r3 = await request(app)
			.post("/api/auth/login")
			.set("X-Vercel-Forwarded-For", "203.0.113.3")
			.set("X-Real-IP", "203.0.113.3")
			.set("X-Forwarded-For", "203.0.113.3, 198.51.100.99")
			.send({ email: "user@example.com", password: "wrongpassword" });

		expect(r1.status).toBe(401);
		expect(r2.status).toBe(401);
		expect(r3.status).toBe(429);
	});

	it("groups proxied IPv6 addresses by /56 subnet so rotating host bits cannot bypass limits", async () => {
		const prisma = createMockPrisma();
		const app = createApp({
			prisma,
			trustProxy: 1,
			proxySharedSecret: "vercel-fly-shared-secret",
			authRateLimit: { loginMax: 2, loginWindowMs: 60_000 },
		});

		const r1 = await request(app)
			.post("/api/auth/login")
			.set(PROXY_SECRET_HEADER, "vercel-fly-shared-secret")
			.set("X-Vercel-Forwarded-For", "2001:db8:abcd:1234::1")
			.set("X-Forwarded-For", "2001:db8:abcd:1234::1, 76.76.21.10")
			.send({ email: "user@example.com", password: "wrongpassword" });
		const r2 = await request(app)
			.post("/api/auth/login")
			.set(PROXY_SECRET_HEADER, "vercel-fly-shared-secret")
			.set("X-Vercel-Forwarded-For", "2001:db8:abcd:1234::2")
			.set("X-Forwarded-For", "2001:db8:abcd:1234::2, 76.76.21.10")
			.send({ email: "user@example.com", password: "wrongpassword" });
		const r3 = await request(app)
			.post("/api/auth/login")
			.set(PROXY_SECRET_HEADER, "vercel-fly-shared-secret")
			.set("X-Vercel-Forwarded-For", "2001:db8:abcd:1234::3")
			.set("X-Forwarded-For", "2001:db8:abcd:1234::3, 76.76.21.10")
			.send({ email: "user@example.com", password: "wrongpassword" });

		expect(r1.status).toBe(401);
		expect(r2.status).toBe(401);
		expect(r3.status).toBe(429);

		// A different /56 subnet gets an independent bucket
		const otherSubnet = await request(app)
			.post("/api/auth/login")
			.set(PROXY_SECRET_HEADER, "vercel-fly-shared-secret")
			.set("X-Vercel-Forwarded-For", "2001:db8:abcd:5600::1")
			.set("X-Forwarded-For", "2001:db8:abcd:5600::1, 76.76.21.10")
			.send({ email: "user@example.com", password: "wrongpassword" });
		expect(otherSubnet.status).toBe(401);
	});
});

describe("resolveClientIp", () => {
	it("falls back through x-vercel-forwarded-for, x-real-ip, and pre-Fly x-forwarded-for when proxy secret matches", () => {
		const secret = "shared-secret";

		expect(
			resolveClientIp(
				{
					headers: {
						[PROXY_SECRET_HEADER]: secret,
						"x-vercel-forwarded-for": "203.0.113.11",
						"x-real-ip": "203.0.113.22",
						"x-forwarded-for": "203.0.113.33, 76.76.21.10",
					},
					ip: "76.76.21.10",
				} as never,
				{ proxySharedSecret: secret, trustProxy: 1 },
			),
		).toBe("203.0.113.11");

		expect(
			resolveClientIp(
				{
					headers: {
						[PROXY_SECRET_HEADER]: secret,
						"x-real-ip": "203.0.113.22",
						"x-forwarded-for": "203.0.113.33, 76.76.21.10",
					},
					ip: "76.76.21.10",
				} as never,
				{ proxySharedSecret: secret, trustProxy: 1 },
			),
		).toBe("203.0.113.22");

		expect(
			resolveClientIp(
				{
					headers: {
						[PROXY_SECRET_HEADER]: secret,
						"x-forwarded-for": "203.0.113.33, 76.76.21.10",
					},
					ip: "76.76.21.10",
				} as never,
				{ proxySharedSecret: secret, trustProxy: 1 },
			),
		).toBe("203.0.113.33");
	});

	it("ignores Vercel headers and uses req.ip when proxy secret is missing or wrong", () => {
		expect(
			resolveClientIp(
				{
					headers: {
						"x-vercel-forwarded-for": "203.0.113.11",
						"x-real-ip": "203.0.113.22",
						"x-forwarded-for": "203.0.113.33, 198.51.100.99",
					},
					ip: "::ffff:198.51.100.99",
				} as never,
				{ proxySharedSecret: "shared-secret", trustProxy: 1 },
			),
		).toBe("198.51.100.99");
	});
});

describe("generic 500 error responses", () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	it("returns generic 500 without leaking err.message on /api/recipes and logs server-side", async () => {
		const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
		const dbError = new Error("SQLITE_BUSY: database is locked at /data/dev.db");
		const prisma = createMockPrisma({
			$queryRaw: vi.fn().mockRejectedValue(dbError),
		});
		const app = createApp({ prisma, trustProxy: false });

		const res = await request(app).get("/api/recipes");

		expect(res.status).toBe(500);
		expect(res.body).toEqual({ ok: false, error: GENERIC_SERVER_ERROR });
		expect(JSON.stringify(res.body)).not.toContain("SQLITE_BUSY");
		expect(JSON.stringify(res.body)).not.toContain("/data/dev.db");
		expect(errorSpy).toHaveBeenCalledWith("[GET /api/recipes]", dbError);
	});

	it("mounts /api/import with bearer auth and returns generic 500 without leaking err.message", async () => {
		const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
		const originalImportKey = process.env.IMPORT_API_KEY;
		const dbError = new Error("Unique constraint failed on secret column");
		const prisma = createMockPrisma({
			recipe: { create: vi.fn().mockRejectedValue(dbError) },
		});
		const app = createApp({ prisma, trustProxy: false });

		try {
			delete process.env.IMPORT_API_KEY;
			const disabledRes = await request(app)
				.post("/api/import")
				.send({ title: "Pasta", ingredients: [], steps: [] });
			expect(disabledRes.status).toBe(503);

			process.env.IMPORT_API_KEY = "test-import-secret";
			const unauthRes = await request(app)
				.post("/api/import")
				.send({ title: "Pasta", ingredients: [], steps: [] });
			expect(unauthRes.status).toBe(401);

			const res = await request(app)
				.post("/api/import")
				.set("Authorization", "Bearer test-import-secret")
				.send({ title: "Pasta", ingredients: [], steps: [] });

			expect(res.status).toBe(500);
			expect(res.body).toEqual({ ok: false, error: "Server error" });
			expect(JSON.stringify(res.body)).not.toContain("secret column");
			expect(errorSpy).toHaveBeenCalledWith(dbError);
		} finally {
			if (originalImportKey === undefined) {
				delete process.env.IMPORT_API_KEY;
			} else {
				process.env.IMPORT_API_KEY = originalImportKey;
			}
		}
	});

	it("returns generic 500 without leaking err.message on /api/auth/signup", async () => {
		const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
		const dbError = new Error("Prisma internal table error");
		const prisma = createMockPrisma({
			user: { create: vi.fn().mockRejectedValue(dbError) },
		});
		const app = createApp({ prisma, trustProxy: false });

		const res = await request(app)
			.post("/api/auth/signup")
			.send({ email: "new@example.com", password: "password123" });

		expect(res.status).toBe(500);
		expect(res.body).toEqual({ error: GENERIC_SERVER_ERROR });
		expect(JSON.stringify(res.body)).not.toContain("Prisma internal");
		expect(errorSpy).toHaveBeenCalledWith("[POST /api/auth/signup]", dbError);
	});

	it("returns generic 500 without leaking err.message on /api/auth/login", async () => {
		const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
		const dbError = new Error("Connection refused to sqlite engine");
		const prisma = createMockPrisma({
			user: { findUnique: vi.fn().mockRejectedValue(dbError) },
		});
		const app = createApp({ prisma, trustProxy: false });

		const res = await request(app)
			.post("/api/auth/login")
			.send({ email: "user@example.com", password: "password123" });

		expect(res.status).toBe(500);
		expect(res.body).toEqual({ error: GENERIC_SERVER_ERROR });
		expect(JSON.stringify(res.body)).not.toContain("sqlite engine");
		expect(errorSpy).toHaveBeenCalledWith("[POST /api/auth/login]", dbError);
	});

	it("handles async auth middleware errors via catch-all without leaking err.message", async () => {
		const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
		const dbError = new Error("Sensitive session table crash");
		const prisma = createMockPrisma({
			session: { findUnique: vi.fn().mockRejectedValue(dbError) },
		});
		const app = createApp({ prisma, trustProxy: false });

		const res = await request(app)
			.get("/api/auth/me")
			.set("Cookie", "dd_session=some-token");

		expect(res.status).toBe(500);
		expect(res.body).toEqual({ error: GENERIC_SERVER_ERROR });
		expect(JSON.stringify(res.body)).not.toContain("Sensitive session");
		expect(errorSpy).toHaveBeenCalled();
	});

	it("returns generic 400 on malformed JSON bodies without leaking parser internals", async () => {
		const prisma = createMockPrisma();
		const app = createApp({ prisma, trustProxy: false });

		const res = await request(app)
			.post("/api/auth/login")
			.set("Content-Type", "application/json")
			.send("{bad json");

		expect(res.status).toBe(400);
		expect(res.body).toEqual({ error: "Invalid JSON payload" });
	});
});

describe("signup anti-enumeration", () => {
	it("returns identical 202 response and no session cookie for new and existing emails", async () => {
		const createUser = vi
			.fn()
			.mockResolvedValueOnce({ id: 1 })
			.mockRejectedValueOnce(Object.assign(new Error("Unique constraint failed"), { code: "P2002" }));

		const prisma = createMockPrisma({
			user: { create: createUser },
		});
		const app = createApp({ prisma, trustProxy: false });

		const firstRes = await request(app)
			.post("/api/auth/signup")
			.send({ email: "test@example.com", password: "password123", name: "Test" });

		const secondRes = await request(app)
			.post("/api/auth/signup")
			.send({ email: "test@example.com", password: "password123", name: "Test" });

		expect(firstRes.status).toBe(202);
		expect(secondRes.status).toBe(202);
		expect(firstRes.body).toEqual({ ok: true, message: SIGNUP_ACCEPTED_MESSAGE });
		expect(secondRes.body).toEqual(firstRes.body);
		expect(firstRes.headers["set-cookie"]).toBeUndefined();
		expect(secondRes.headers["set-cookie"]).toBeUndefined();

		// Password hashing occurred on both calls (each call passes an argon2 hash to create)
		expect(createUser).toHaveBeenCalledTimes(2);
		expect(createUser.mock.calls[0]?.[0]?.data?.passwordHash).toMatch(/^\$argon2/);
		expect(createUser.mock.calls[1]?.[0]?.data?.passwordHash).toMatch(/^\$argon2/);
	});

	it("still validates email format and password length with 400", async () => {
		const prisma = createMockPrisma();
		const app = createApp({ prisma, trustProxy: false });

		const badEmail = await request(app)
			.post("/api/auth/signup")
			.send({ email: "not-an-email", password: "password123" });
		expect(badEmail.status).toBe(400);
		expect(badEmail.body).toEqual({ error: "A valid email is required" });

		const shortPass = await request(app)
			.post("/api/auth/signup")
			.send({ email: "valid@example.com", password: "short" });
		expect(shortPass.status).toBe(400);
		expect(shortPass.body).toEqual({ error: "Password must be at least 8 characters" });
	});
});

describe("login session cookie", () => {
	const originalNodeEnv = process.env.NODE_ENV;

	afterEach(() => {
		if (originalNodeEnv === undefined) {
			delete process.env.NODE_ENV;
		} else {
			process.env.NODE_ENV = originalNodeEnv;
		}
	});

	it("sets SameSite=Lax, HttpOnly, and Secure on login in production", async () => {
		process.env.NODE_ENV = "production";
		const passwordHash = await hashPassword("correct-password");
		const prisma = createMockPrisma({
			user: {
				findUnique: vi.fn().mockResolvedValue({
					id: 7,
					email: "cook@example.com",
					name: "Cook",
					passwordHash,
				}),
			},
		});
		const app = createApp({
			prisma,
			env: {
				...process.env,
				NODE_ENV: "production",
				FRONTEND_ORIGIN: "https://dinnerdroid.vercel.app",
			},
			trustProxy: 1,
			proxySharedSecret: "vercel-fly-shared-secret",
		});

		const res = await request(app)
			.post("/api/auth/login")
			.set(PROXY_SECRET_HEADER, "vercel-fly-shared-secret")
			.set("X-Vercel-Forwarded-For", "203.0.113.50")
			.set("X-Forwarded-For", "203.0.113.50, 76.76.21.10")
			.send({ email: "cook@example.com", password: "correct-password" });

		expect(res.status).toBe(200);
		expect(res.body).toEqual({
			user: { id: 7, email: "cook@example.com", name: "Cook" },
		});
		expect(prisma.session.create).toHaveBeenCalledWith(
			expect.objectContaining({
				data: expect.objectContaining({
					ipAddress: "203.0.113.50",
				}),
			}),
		);
		const setCookie = res.headers["set-cookie"] as unknown as string[] | undefined;
		expect(setCookie).toBeDefined();
		const cookieHeader = setCookie?.[0] ?? "";
		expect(cookieHeader).toContain("dd_session=");
		expect(cookieHeader).toContain("HttpOnly");
		expect(cookieHeader).toContain("SameSite=Lax");
		expect(cookieHeader).toContain("Secure");
		expect(cookieHeader).not.toContain("SameSite=None");
	});
});
