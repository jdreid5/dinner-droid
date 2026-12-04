import { afterEach, describe, expect, it, vi } from "vitest";
import type { Response } from "express";
import {
	COOKIE_NAME,
	clearSessionCookie,
	hashPassword,
	setSessionCookie,
	verifyPassword,
} from "./auth";

describe("session cookie attributes", () => {
	const originalNodeEnv = process.env.NODE_ENV;

	afterEach(() => {
		if (originalNodeEnv === undefined) {
			delete process.env.NODE_ENV;
		} else {
			process.env.NODE_ENV = originalNodeEnv;
		}
	});

	it("sets SameSite=Lax, HttpOnly, and Secure=true in production", () => {
		process.env.NODE_ENV = "production";
		const cookie = vi.fn();
		const res = { cookie } as unknown as Response;

		setSessionCookie(res, "test-token");

		expect(cookie).toHaveBeenCalledWith(
			COOKIE_NAME,
			"test-token",
			expect.objectContaining({
				httpOnly: true,
				sameSite: "lax",
				path: "/",
				secure: true,
			}),
		);
	});

	it("sets SameSite=Lax, HttpOnly, and Secure=false outside production", () => {
		process.env.NODE_ENV = "development";
		const cookie = vi.fn();
		const res = { cookie } as unknown as Response;

		setSessionCookie(res, "test-token");

		expect(cookie).toHaveBeenCalledWith(
			COOKIE_NAME,
			"test-token",
			expect.objectContaining({
				httpOnly: true,
				sameSite: "lax",
				path: "/",
				secure: false,
			}),
		);
	});

	it("clears the session cookie with matching SameSite=Lax and Secure flags", () => {
		process.env.NODE_ENV = "production";
		const clearCookie = vi.fn();
		const res = { clearCookie } as unknown as Response;

		clearSessionCookie(res);

		expect(clearCookie).toHaveBeenCalledWith(COOKIE_NAME, {
			httpOnly: true,
			sameSite: "lax",
			path: "/",
			secure: true,
		});
	});
});

describe("password hashing", () => {
	it("hashes and verifies passwords with argon2", async () => {
		const hash = await hashPassword("correct-horse-battery-staple");
		expect(hash).not.toBe("correct-horse-battery-staple");
		expect(await verifyPassword(hash, "correct-horse-battery-staple")).toBe(true);
		expect(await verifyPassword(hash, "wrong-password")).toBe(false);
	});
});
