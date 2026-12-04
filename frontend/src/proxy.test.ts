import { afterEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { PROXY_SECRET_HEADER, config, proxy } from "./proxy";

describe("frontend API proxy", () => {
	const originalSecret = process.env.PROXY_SHARED_SECRET;

	afterEach(() => {
		if (originalSecret === undefined) {
			delete process.env.PROXY_SHARED_SECRET;
		} else {
			process.env.PROXY_SHARED_SECRET = originalSecret;
		}
	});

	it("matches /api/:path* routes", () => {
		expect(config.matcher).toBe("/api/:path*");
	});

	it("strips client-supplied x-proxy-secret when PROXY_SHARED_SECRET is unset", () => {
		delete process.env.PROXY_SHARED_SECRET;
		const request = new NextRequest("https://dinnerdroid.vercel.app/api/auth/login", {
			method: "POST",
			headers: {
				"content-type": "application/json",
				[PROXY_SECRET_HEADER]: "forged-secret",
				"x-vercel-forwarded-for": "203.0.113.50",
			},
		});

		const response = proxy(request);

		expect(response.headers.get(`x-middleware-request-${PROXY_SECRET_HEADER}`)).toBeNull();
		expect(response.headers.get(PROXY_SECRET_HEADER)).toBeNull();
		expect(response.headers.get("x-middleware-request-x-vercel-forwarded-for")).toBe(
			"203.0.113.50",
		);
	});

	it("overwrites any client-supplied x-proxy-secret with PROXY_SHARED_SECRET on upstream request only", () => {
		process.env.PROXY_SHARED_SECRET = "test-shared-secret";
		const request = new NextRequest("https://dinnerdroid.vercel.app/api/auth/login", {
			method: "POST",
			headers: {
				"content-type": "application/json",
				[PROXY_SECRET_HEADER]: "forged-secret",
				cookie: "dd_session=abc",
				"x-vercel-forwarded-for": "203.0.113.50",
			},
		});

		const response = proxy(request);

		// Forwarded upstream to the backend rewrite
		expect(response.headers.get(`x-middleware-request-${PROXY_SECRET_HEADER}`)).toBe(
			"test-shared-secret",
		);
		expect(response.headers.get("x-middleware-request-cookie")).toBe("dd_session=abc");
		expect(response.headers.get("x-middleware-request-x-vercel-forwarded-for")).toBe(
			"203.0.113.50",
		);
		// Never leaked in browser-facing response headers
		expect(response.headers.get(PROXY_SECRET_HEADER)).toBeNull();
	});
});
