import { randomBytes, createHash } from "crypto";
import argon2 from "argon2";
import { Request, Response, NextFunction } from "express";
import type { PrismaClient } from "./generated/prisma/client";

declare global {
	namespace Express {
		interface Request {
			auth?: {
				user: { id: number; email: string; name: string | null };
				session: { id: string };
			};
		}
	}
}

const SESSION_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
export const COOKIE_NAME = "dd_session";

// Browser requests reach /api/* through Next.js rewrites on the frontend origin,
// so the session cookie is same-origin in both development and production.
const COOKIE_SAME_SITE = "lax" as const;

function isProduction(): boolean {
	return process.env.NODE_ENV === "production";
}

export function hashPassword(plain: string): Promise<string> {
	return argon2.hash(plain);
}

export function verifyPassword(hash: string, plain: string): Promise<boolean> {
	return argon2.verify(hash, plain);
}

function sha256(input: string): string {
	return createHash("sha256").update(input).digest("hex");
}

export async function createSessionToken(
	prisma: PrismaClient,
	userId: number,
	req: Request,
	clientIp?: string | null,
): Promise<string> {
	const rawToken = randomBytes(32).toString("hex");
	const tokenHash = sha256(rawToken);

	await prisma.session.create({
		data: {
			userId,
			tokenHash,
			expiresAt: new Date(Date.now() + SESSION_MAX_AGE_MS),
			userAgent: req.headers["user-agent"] ?? null,
			ipAddress: clientIp ?? req.ip ?? null,
		},
	});

	return rawToken;
}

export function setSessionCookie(res: Response, token: string): void {
	res.cookie(COOKIE_NAME, token, {
		httpOnly: true,
		sameSite: COOKIE_SAME_SITE,
		path: "/",
		maxAge: SESSION_MAX_AGE_MS,
		secure: isProduction(),
	});
}

export function clearSessionCookie(res: Response): void {
	res.clearCookie(COOKIE_NAME, {
		httpOnly: true,
		sameSite: COOKIE_SAME_SITE,
		path: "/",
		secure: isProduction(),
	});
}

type ResolvedAuth =
	| { status: "missing" }
	| { status: "invalid" }
	| {
			status: "ok";
			auth: NonNullable<Request["auth"]>;
	  };

async function resolveRequestAuth(
	prisma: PrismaClient,
	req: Request,
): Promise<ResolvedAuth> {
	const token: string | undefined = req.cookies?.[COOKIE_NAME];
	if (!token) return { status: "missing" };

	const tokenHash = sha256(token);
	const session = await prisma.session.findUnique({
		where: { tokenHash },
		include: {
			user: { select: { id: true, email: true, name: true } },
		},
	});

	if (!session || session.expiresAt < new Date() || session.revokedAt !== null) {
		return { status: "invalid" };
	}

	await prisma.session.update({
		where: { id: session.id },
		data: { lastUsedAt: new Date() },
	});

	return {
		status: "ok",
		auth: {
			user: session.user,
			session: { id: session.id },
		},
	};
}

export function createAuthMiddleware(prisma: PrismaClient) {
	return async (req: Request, res: Response, next: NextFunction) => {
		const result = await resolveRequestAuth(prisma, req);

		if (result.status === "missing") {
			res.status(401).json({ error: "Authentication required" });
			return;
		}
		if (result.status === "invalid") {
			res.status(401).json({ error: "Session expired or invalid" });
			return;
		}

		req.auth = result.auth;
		next();
	};
}

/**
 * Attaches req.auth when the session cookie is valid.
 * Missing or unusable cookies continue as signed-out instead of rejecting the request,
 * so public recipe routes can apply visibility without requiring login.
 */
export function createOptionalAuthMiddleware(prisma: PrismaClient) {
	return async (req: Request, _res: Response, next: NextFunction) => {
		const result = await resolveRequestAuth(prisma, req);
		if (result.status === "ok") {
			req.auth = result.auth;
		}
		next();
	};
}
