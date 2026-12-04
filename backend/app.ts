import express, { Express, NextFunction, Request, Response } from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import { PrismaClient } from "@prisma/client";
import {
	hashPassword,
	verifyPassword,
	createSessionToken,
	setSessionCookie,
	clearSessionCookie,
	createAuthMiddleware,
} from "./auth";
import { indexRecipeSafe } from "./search/indexRecipe";
import { searchRecipes } from "./search/searchRecipes";
import { createImportRouter } from "./import";

export const GENERIC_SERVER_ERROR = "Internal server error";
export const SIGNUP_ACCEPTED_MESSAGE =
	"If an account with that email did not already exist, it has been created. You can now log in.";

export const PLACEHOLDER_FRONTEND_ORIGIN = "https://your-frontend.example.com";
const DEFAULT_DEV_FRONTEND_ORIGIN = "http://localhost:3000";

export const MIN_RECIPE_LIMIT = 1;
export const MAX_RECIPE_LIMIT = 100;
export const DEFAULT_RECIPE_LIMIT = 16;
export const MAX_PLAN_RECIPES = 50;

export const DEFAULT_LOGIN_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
export const DEFAULT_LOGIN_MAX = 15;
export const DEFAULT_SIGNUP_WINDOW_MS = 60 * 60 * 1000; // 1 hour
export const DEFAULT_SIGNUP_MAX = 10;

export type AuthRateLimitOptions = {
	loginWindowMs?: number;
	loginMax?: number;
	signupWindowMs?: number;
	signupMax?: number;
};

export type CreateAppOptions = {
	prisma?: PrismaClient;
	env?: NodeJS.ProcessEnv;
	searchRecipesFn?: typeof searchRecipes;
	frontendOrigin?: string;
	trustProxy?: number | false;
	authRateLimit?: AuthRateLimitOptions;
};

export function resolveFrontendOrigin(env: NodeJS.ProcessEnv = process.env): string {
	const raw = env.FRONTEND_ORIGIN?.trim();
	const isProd = env.NODE_ENV === "production";

	if (!raw) {
		if (isProd) {
			throw new Error("FRONTEND_ORIGIN must be set in production");
		}
		return DEFAULT_DEV_FRONTEND_ORIGIN;
	}

	if (isProd) {
		const normalized = raw.replace(/\/+$/, "").toLowerCase();
		if (normalized === PLACEHOLDER_FRONTEND_ORIGIN) {
			throw new Error(
				`FRONTEND_ORIGIN must not use the placeholder value (${PLACEHOLDER_FRONTEND_ORIGIN}) in production`,
			);
		}

		let parsed: URL;
		try {
			parsed = new URL(raw);
		} catch {
			throw new Error("FRONTEND_ORIGIN must be a single valid http(s) origin in production");
		}

		if ((parsed.protocol !== "http:" && parsed.protocol !== "https:") || parsed.origin !== raw) {
			throw new Error(
				"FRONTEND_ORIGIN must be a single exact origin without a path or trailing slash in production",
			);
		}
	}

	return raw;
}

export function parseRecipeLimit(raw: unknown): number {
	if (raw === undefined || raw === null) return DEFAULT_RECIPE_LIMIT;
	if (typeof raw !== "string" && typeof raw !== "number") return DEFAULT_RECIPE_LIMIT;
	if (typeof raw === "string" && raw.trim() === "") return DEFAULT_RECIPE_LIMIT;

	const parsed = Number(raw);
	if (!Number.isFinite(parsed)) return DEFAULT_RECIPE_LIMIT;

	return Math.min(MAX_RECIPE_LIMIT, Math.max(MIN_RECIPE_LIMIT, Math.trunc(parsed)));
}

export function parseSearchTerm(raw: unknown): string {
	if (typeof raw !== "string") return "";
	return raw.trim();
}

export type CreatePlanValidationResult =
	| { ok: true; recipeIds: number[]; startsOn: Date; notes: string | null }
	| { ok: false; error: string };

const ISO_DATE_ONLY_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;

export function validateCreatePlanBody(body: unknown): CreatePlanValidationResult {
	if (!body || typeof body !== "object" || Array.isArray(body)) {
		return { ok: false, error: "recipeIds is required (non-empty array of positive integers)" };
	}

	const b = body as Record<string, unknown>;

	if (!Array.isArray(b.recipeIds) || b.recipeIds.length === 0) {
		return { ok: false, error: "recipeIds is required (non-empty array of positive integers)" };
	}

	if (b.recipeIds.length > MAX_PLAN_RECIPES) {
		return { ok: false, error: `recipeIds cannot exceed ${MAX_PLAN_RECIPES} items` };
	}

	const recipeIds: number[] = [];
	const seen = new Set<number>();
	for (const item of b.recipeIds) {
		if (typeof item !== "number" || !Number.isSafeInteger(item) || item <= 0) {
			return { ok: false, error: "recipeIds must contain only positive integers" };
		}
		if (seen.has(item)) {
			return { ok: false, error: "recipeIds must not contain duplicate values" };
		}
		seen.add(item);
		recipeIds.push(item);
	}

	let startsOn: Date;
	if (b.startsOn === undefined || b.startsOn === null) {
		startsOn = new Date();
	} else if (
		(typeof b.startsOn === "string" && b.startsOn.trim() !== "") ||
		(typeof b.startsOn === "number" && Number.isFinite(b.startsOn))
	) {
		const rawDate = typeof b.startsOn === "string" ? b.startsOn.trim() : b.startsOn;
		const parsed = new Date(rawDate);
		if (Number.isNaN(parsed.getTime())) {
			return { ok: false, error: "startsOn must be a valid date" };
		}
		if (typeof rawDate === "string") {
			const match = ISO_DATE_ONLY_REGEX.exec(rawDate);
			if (match) {
				const year = Number(match[1]);
				const month = Number(match[2]);
				const day = Number(match[3]);
				if (
					parsed.getUTCFullYear() !== year ||
					parsed.getUTCMonth() + 1 !== month ||
					parsed.getUTCDate() !== day
				) {
					return { ok: false, error: "startsOn must be a valid date" };
				}
			}
		}
		startsOn = parsed;
	} else {
		return { ok: false, error: "startsOn must be a valid date" };
	}

	let notes: string | null = null;
	if (b.notes !== undefined && b.notes !== null) {
		if (typeof b.notes !== "string") {
			return { ok: false, error: "notes must be a string" };
		}
		notes = b.notes;
	}

	return { ok: true, recipeIds, startsOn, notes };
}

export function resolveTrustProxy(env: NodeJS.ProcessEnv = process.env): number | false {
	const raw = env.TRUST_PROXY;
	if (raw !== undefined && raw.trim() !== "") {
		const parsed = Number(raw);
		if (Number.isInteger(parsed) && parsed >= 0) {
			return parsed === 0 ? false : parsed;
		}
		throw new Error(
			`Invalid TRUST_PROXY value "${raw}": expected a non-negative integer hop count`,
		);
	}
	// Fly.io terminates TLS and forwards through 1 reverse-proxy hop.
	// Using a numeric hop count (never boolean `true`) prevents clients from
	// spoofing X-Forwarded-For to bypass IP-based rate limits.
	return env.NODE_ENV === "production" || Boolean(env.FLY_APP_NAME) ? 1 : false;
}

function sendServerError(
	res: Response,
	err: unknown,
	context: string,
	includeOkFalse = false,
) {
	console.error(`[${context}]`, err);
	return res
		.status(500)
		.json(
			includeOkFalse
				? { ok: false, error: GENERIC_SERVER_ERROR }
				: { error: GENERIC_SERVER_ERROR },
		);
}

// ----- Types -----
type StepOut = { n: number; body: string };
type RecipeItemRow = {
	ingredient: { name: string; isPantry: boolean };
	qty: number | null;
	unit: string | null;
	altText: string | null;
};
type RecipeTagRow = { tag: { slug: string } };

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function createApp(options: CreateAppOptions = {}): Express {
	const env = options.env ?? process.env;
	const frontendOrigin = options.frontendOrigin ?? resolveFrontendOrigin(env);
	const trustProxy =
		options.trustProxy !== undefined ? options.trustProxy : resolveTrustProxy(env);

	const prisma = options.prisma ?? new PrismaClient();
	const search = options.searchRecipesFn ?? searchRecipes;
	const app = express();
	const authenticate = createAuthMiddleware(prisma);

	app.disable("x-powered-by");
	if (trustProxy !== false) {
		app.set("trust proxy", trustProxy);
	}

	app.use(helmet());
	app.use(cors({ origin: frontendOrigin, credentials: true }));
	app.use(cookieParser());

	// Mount /api/import before the global JSON body parser so it enforces shared-secret auth
	// before parsing and applies its own stricter body-size limit.
	app.use("/api/import", createImportRouter({ prisma, indexRecipeSafe }));

	app.use(express.json({ limit: "2mb" }));

	const loginLimiter = rateLimit({
		windowMs: options.authRateLimit?.loginWindowMs ?? DEFAULT_LOGIN_WINDOW_MS,
		limit: options.authRateLimit?.loginMax ?? DEFAULT_LOGIN_MAX,
		standardHeaders: "draft-8",
		legacyHeaders: false,
		message: { error: "Too many login attempts. Please try again later." },
	});

	const signupLimiter = rateLimit({
		windowMs: options.authRateLimit?.signupWindowMs ?? DEFAULT_SIGNUP_WINDOW_MS,
		limit: options.authRateLimit?.signupMax ?? DEFAULT_SIGNUP_MAX,
		standardHeaders: "draft-8",
		legacyHeaders: false,
		message: { error: "Too many signup attempts. Please try again later." },
	});

	// ----- Routes -----
	app.get("/api/recipes", async (req: Request, res: Response) => {
		try {
			const limit = parseRecipeLimit(req.query.limit);

			const randomRecipes = await prisma.$queryRaw<
				{ id: number; title: string; imageUrl: string | null; cookMinutes: number | null }[]
			>`SELECT id, title, imageUrl, cookMinutes FROM Recipe ORDER BY RANDOM() LIMIT ${limit}`;

			return res.json(randomRecipes);
		} catch (err: unknown) {
			return sendServerError(res, err, "GET /api/recipes", true);
		}
	});

	app.get("/api/searched-recipes", async (req: Request, res: Response) => {
		try {
			const searchTerm = parseSearchTerm(req.query.searchTerm);
			if (!searchTerm) {
				return res.json([]);
			}
			const results = await search(prisma, searchTerm, { limit: 100 });
			return res.json(results);
		} catch (err: unknown) {
			return sendServerError(res, err, "GET /api/searched-recipes", true);
		}
	});

	app.get("/api/recipes/:id", async (req: Request, res: Response) => {
		try {
			const id = Number(req.params.id);
			if (isNaN(id)) {
				return res.status(400).json({ error: "Invalid recipe ID" });
			}

			const recipe = await prisma.recipe.findUnique({
				where: { id: Number(id) },
				include: {
					steps: { orderBy: { n: "asc" } },
					items: { include: { ingredient: true } },
					tags: { include: { tag: true } },
				},
			});

			if (!recipe) {
				return res.status(404).json({ error: "Recipe not found" });
			}

			return res.json({
				id: recipe.id,
				title: recipe.title,
				sourceUrl: recipe.sourceUrl,
				imageUrl: recipe.imageUrl,
				servings: recipe.servings,
				cookMinutes: recipe.cookMinutes,
				calories: recipe.calories,
				protein: recipe.protein,
				carbohydrate: recipe.carbohydrate,
				fat: recipe.fat,
				fibre: recipe.fibre,
				salt: recipe.salt,
				notes: recipe.notes,
				steps: recipe.steps.map((step: StepOut) => ({
					n: step.n,
					body: step.body,
				})),
				ingredients: recipe.items.map((item: RecipeItemRow) => ({
					name: item.ingredient.name,
					qty: item.qty,
					unit: item.unit,
					altText: item.altText,
					isPantry: item.ingredient.isPantry,
				})),
				tags: recipe.tags.map((tag: RecipeTagRow) => tag.tag.slug),
			});
		} catch (err: unknown) {
			return sendServerError(res, err, "GET /api/recipes/:id", true);
		}
	});

	app.get("/api/plans", authenticate, async (req: Request, res: Response) => {
		try {
			const plans = await prisma.plan.findMany({
				where: { ownerId: req.auth!.user.id },
				orderBy: { startsOn: "desc" },
				include: {
					items: {
						include: {
							recipe: {
								select: { id: true, title: true, imageUrl: true, cookMinutes: true },
							},
						},
						orderBy: { dayIndex: "asc" },
					},
				},
			});

			return res.json(
				plans.map((plan) => ({
					id: plan.id,
					startsOn: plan.startsOn.toISOString(),
					notes: plan.notes,
					createdAt: plan.createdAt.toISOString(),
					items: plan.items.map((item) => ({
						recipeId: item.recipeId,
						title: item.recipe.title,
						imageUrl: item.recipe.imageUrl,
						cookMinutes: item.recipe.cookMinutes,
						dayIndex: item.dayIndex,
					})),
				})),
			);
		} catch (err: unknown) {
			return sendServerError(res, err, "GET /api/plans", true);
		}
	});

	app.get("/api/plans/:id", authenticate, async (req: Request, res: Response) => {
		try {
			const id = Number(req.params.id);

			if (isNaN(id)) {
				return res.status(400).json({ error: "Invalid plan ID" });
			}

			const plan = await prisma.plan.findUnique({
				where: { id },
				include: {
					items: {
						include: {
							recipe: {
								select: { id: true, title: true, imageUrl: true, cookMinutes: true },
							},
						},
						orderBy: { dayIndex: "asc" },
					},
				},
			});

			if (!plan) {
				return res.status(404).json({ error: "Plan not found" });
			}

			if (plan.ownerId !== req.auth!.user.id) {
				return res.status(403).json({ error: "Forbidden" });
			}

			return res.json({
				id: plan.id,
				startsOn: plan.startsOn.toISOString(),
				notes: plan.notes,
				createdAt: plan.createdAt.toISOString(),
				items: plan.items.map((item) => ({
					recipeId: item.recipeId,
					title: item.recipe.title,
					imageUrl: item.recipe.imageUrl,
					cookMinutes: item.recipe.cookMinutes,
					dayIndex: item.dayIndex,
				})),
			});
		} catch (err: unknown) {
			return sendServerError(res, err, "GET /api/plans/:id", true);
		}
	});

	app.post("/api/plans", authenticate, async (req: Request, res: Response) => {
		try {
			const validated = validateCreatePlanBody(req.body);
			if (!validated.ok) {
				return res.status(400).json({ error: validated.error });
			}

			const { recipeIds, startsOn, notes } = validated;

			const plan = await prisma.plan.create({
				data: {
					startsOn,
					notes,
					ownerId: req.auth!.user.id,
					items: {
						create: recipeIds.map((id, i) => ({ recipeId: id, dayIndex: i })),
					},
				},
				include: {
					items: {
						include: {
							recipe: {
								select: { id: true, title: true, imageUrl: true, cookMinutes: true },
							},
						},
						orderBy: { dayIndex: "asc" },
					},
				},
			});

			return res.json({
				id: plan.id,
				startsOn: plan.startsOn.toISOString(),
				notes: plan.notes,
				createdAt: plan.createdAt.toISOString(),
				items: plan.items.map((item) => ({
					recipeId: item.recipeId,
					title: item.recipe.title,
					imageUrl: item.recipe.imageUrl,
					cookMinutes: item.recipe.cookMinutes,
					dayIndex: item.dayIndex,
				})),
			});
		} catch (err: unknown) {
			const code =
				typeof err === "object" && err !== null && "code" in err
					? (err as { code?: unknown }).code
					: undefined;
			if (code === "P2003") {
				return res.status(400).json({ error: "One or more recipeIds do not exist" });
			}
			return sendServerError(res, err, "POST /api/plans", true);
		}
	});

	app.delete("/api/plans/:id", authenticate, async (req: Request, res: Response) => {
		try {
			const id = Number(req.params.id);

			if (isNaN(id)) {
				return res.status(400).json({ error: "Invalid plan ID" });
			}

			const existing = await prisma.plan.findUnique({ where: { id } });
			if (!existing) {
				return res.status(404).json({ error: "Plan not found" });
			}
			if (existing.ownerId !== req.auth!.user.id) {
				return res.status(403).json({ error: "Forbidden" });
			}

			const deletedPlan = await prisma.plan.delete({
				where: { id },
			});

			return res.json({ ok: true, id: deletedPlan.id });
		} catch (err: unknown) {
			const code =
				typeof err === "object" && err !== null && "code" in err
					? (err as { code?: unknown }).code
					: undefined;
			if (code === "P2025") {
				return res.status(404).json({ error: "Plan not found" });
			}

			return sendServerError(res, err, "DELETE /api/plans/:id", true);
		}
	});

	app.get("/api/plans/:id/shopping-list", authenticate, async (req: Request, res: Response) => {
		try {
			const id = Number(req.params.id);
			if (isNaN(id)) {
				return res.status(400).json({ error: "Invalid plan ID" });
			}

			const portions = Number(req.query.portions) || 2;

			const plan = await prisma.plan.findUnique({
				where: { id },
				include: {
					items: {
						include: {
							recipe: {
								include: {
									items: { include: { ingredient: true } },
								},
							},
						},
					},
				},
			});

			if (!plan) {
				return res.status(404).json({ error: "Plan not found" });
			}

			if (plan.ownerId !== req.auth!.user.id) {
				return res.status(403).json({ error: "Forbidden" });
			}

			const totals = new Map<string, { qty: number; unit: string | null; isPantry: boolean }>();

			for (const planItem of plan.items) {
				const baseServings = planItem.recipe.servings ?? 2;
				const scale = portions / baseServings;

				for (const ri of planItem.recipe.items) {
					const key = ri.ingredient.name + "|" + (ri.unit ?? "");
					const cur = totals.get(key) ?? {
						qty: 0,
						unit: ri.unit ?? null,
						isPantry: ri.ingredient.isPantry,
					};
					cur.qty += (ri.qty ?? 1) * scale;
					totals.set(key, cur);
				}
			}

			const items = [...totals.entries()].map(([key, v]) => {
				const [name] = key.split("|");
				return {
					name,
					qty: v.qty > 0 ? Math.round(v.qty * 100) / 100 : null,
					unit: v.unit,
					isPantry: v.isPantry,
				};
			});

			return res.json({ items });
		} catch (err: unknown) {
			return sendServerError(res, err, "GET /api/plans/:id/shopping-list", true);
		}
	});

	// ----- Favourites Routes -----
	app.get("/api/favourites", authenticate, async (req: Request, res: Response) => {
		try {
			const favourites = await prisma.favourite.findMany({
				where: { userId: req.auth!.user.id },
				orderBy: { createdAt: "desc" },
				include: {
					recipe: {
						select: { id: true, title: true, imageUrl: true, cookMinutes: true },
					},
				},
			});

			return res.json(
				favourites.map((fav) => ({
					id: fav.recipe.id,
					title: fav.recipe.title,
					imageUrl: fav.recipe.imageUrl,
					cookMinutes: fav.recipe.cookMinutes,
					favouritedAt: fav.createdAt.toISOString(),
				})),
			);
		} catch (err: unknown) {
			return sendServerError(res, err, "GET /api/favourites", true);
		}
	});

	app.get("/api/favourites/:recipeId", authenticate, async (req: Request, res: Response) => {
		try {
			const recipeId = Number(req.params.recipeId);

			if (isNaN(recipeId)) {
				return res.status(400).json({ error: "Invalid recipe ID" });
			}

			const favourite = await prisma.favourite.findUnique({
				where: {
					userId_recipeId: {
						userId: req.auth!.user.id,
						recipeId,
					},
				},
			});

			return res.json({ favourited: favourite !== null });
		} catch (err: unknown) {
			return sendServerError(res, err, "GET /api/favourites/:recipeId", true);
		}
	});

	app.post("/api/favourites", authenticate, async (req: Request, res: Response) => {
		try {
			const recipeId = Number(req.body?.recipeId);

			if (isNaN(recipeId)) {
				return res.status(400).json({ error: "recipeId is required (number)" });
			}

			const recipe = await prisma.recipe.findUnique({ where: { id: recipeId } });
			if (!recipe) {
				return res.status(404).json({ error: "Recipe not found" });
			}

			const existing = await prisma.favourite.findUnique({
				where: {
					userId_recipeId: {
						userId: req.auth!.user.id,
						recipeId,
					},
				},
			});

			if (existing) {
				return res.status(409).json({ error: "Recipe already favourited" });
			}

			const favourite = await prisma.favourite.create({
				data: {
					userId: req.auth!.user.id,
					recipeId,
				},
				include: {
					recipe: {
						select: { id: true, title: true, imageUrl: true, cookMinutes: true },
					},
				},
			});

			return res.status(201).json({
				id: favourite.recipe.id,
				title: favourite.recipe.title,
				imageUrl: favourite.recipe.imageUrl,
				cookMinutes: favourite.recipe.cookMinutes,
				favouritedAt: favourite.createdAt.toISOString(),
			});
		} catch (err: unknown) {
			return sendServerError(res, err, "POST /api/favourites", true);
		}
	});

	app.delete("/api/favourites/:recipeId", authenticate, async (req: Request, res: Response) => {
		try {
			const recipeId = Number(req.params.recipeId);

			if (isNaN(recipeId)) {
				return res.status(400).json({ error: "Invalid recipe ID" });
			}

			const existing = await prisma.favourite.findUnique({
				where: {
					userId_recipeId: {
						userId: req.auth!.user.id,
						recipeId,
					},
				},
			});

			if (!existing) {
				return res.status(404).json({ error: "Favourite not found" });
			}

			await prisma.favourite.delete({
				where: {
					userId_recipeId: {
						userId: req.auth!.user.id,
						recipeId,
					},
				},
			});

			return res.json({ ok: true, recipeId });
		} catch (err: unknown) {
			return sendServerError(res, err, "DELETE /api/favourites/:recipeId", true);
		}
	});

	// ----- Auth Routes -----
	app.post("/api/auth/signup", signupLimiter, async (req: Request, res: Response) => {
		try {
			const { email, password, name } = req.body ?? {};

			if (!email || typeof email !== "string" || !EMAIL_REGEX.test(email.trim())) {
				return res.status(400).json({ error: "A valid email is required" });
			}
			if (!password || typeof password !== "string" || password.length < 8) {
				return res.status(400).json({ error: "Password must be at least 8 characters" });
			}

			const normalizedEmail = email.trim().toLowerCase();
			// Always run Argon2 before checking uniqueness so response timing does
			// not reveal whether an account already exists for this email.
			const passwordHash = await hashPassword(password);

			try {
				await prisma.user.create({
					data: {
						email: normalizedEmail,
						name: typeof name === "string" ? name.trim() || null : null,
						passwordHash,
					},
					select: { id: true },
				});
			} catch (createErr: unknown) {
				const code =
					typeof createErr === "object" && createErr !== null && "code" in createErr
						? (createErr as { code?: unknown }).code
						: undefined;
				if (code !== "P2002") {
					throw createErr;
				}
				// Duplicate email: fall through to return the same 202 response without
				// issuing a session cookie, preventing account enumeration.
			}

			return res.status(202).json({
				ok: true,
				message: SIGNUP_ACCEPTED_MESSAGE,
			});
		} catch (err: unknown) {
			return sendServerError(res, err, "POST /api/auth/signup");
		}
	});

	app.post("/api/auth/login", loginLimiter, async (req: Request, res: Response) => {
		try {
			const { email, password } = req.body ?? {};

			if (!email || typeof email !== "string") {
				return res.status(400).json({ error: "Email is required" });
			}
			if (!password || typeof password !== "string") {
				return res.status(400).json({ error: "Password is required" });
			}

			const user = await prisma.user.findUnique({
				where: { email: email.trim().toLowerCase() },
				select: { id: true, email: true, name: true, passwordHash: true },
			});

			if (!user || !user.passwordHash) {
				return res.status(401).json({ error: "Invalid email or password" });
			}

			const valid = await verifyPassword(user.passwordHash, password);
			if (!valid) {
				return res.status(401).json({ error: "Invalid email or password" });
			}

			const token = await createSessionToken(prisma, user.id, req);
			setSessionCookie(res, token);

			return res.json({ user: { id: user.id, email: user.email, name: user.name } });
		} catch (err: unknown) {
			return sendServerError(res, err, "POST /api/auth/login");
		}
	});

	app.post("/api/auth/logout", authenticate, async (req: Request, res: Response) => {
		try {
			await prisma.session.update({
				where: { id: req.auth!.session.id },
				data: { revokedAt: new Date() },
			});

			clearSessionCookie(res);
			return res.json({ ok: true });
		} catch (err: unknown) {
			return sendServerError(res, err, "POST /api/auth/logout");
		}
	});

	app.get("/api/auth/me", authenticate, async (req: Request, res: Response) => {
		return res.json({ user: req.auth!.user });
	});

	// Catch-all error handler so middleware errors (e.g. malformed JSON or async
	// auth middleware failures) never leak internal details or stack traces.
	app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
		if (res.headersSent) {
			return;
		}
		const status =
			typeof err === "object" && err !== null && "status" in err
				? Number((err as { status?: unknown }).status)
				: undefined;
		const type =
			typeof err === "object" && err !== null && "type" in err
				? String((err as { type?: unknown }).type)
				: undefined;

		if (type === "entity.parse.failed" || (err instanceof SyntaxError && status === 400)) {
			res.status(400).json({ error: "Invalid JSON payload" });
			return;
		}
		if (type === "entity.too.large" || status === 413) {
			res.status(413).json({ error: "Request body too large" });
			return;
		}

		console.error(`[${req.method} ${req.path}] Unhandled error`, err);
		res.status(500).json({ error: GENERIC_SERVER_ERROR });
	});

	return app;
}
