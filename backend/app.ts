import { createHash, timingSafeEqual } from "crypto";
import { isIP } from "net";
import express, { Express, NextFunction, Request, Response } from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import helmet from "helmet";
import rateLimit, { ipKeyGenerator } from "express-rate-limit";
import type { PrismaClient } from "./generated/prisma/client";
import { createPrismaClient } from "./lib/prisma";
import {
	hashPassword,
	verifyPassword,
	createSessionToken,
	setSessionCookie,
	clearSessionCookie,
	createAuthMiddleware,
	createOptionalAuthMiddleware,
} from "./auth";
import {
	canViewRecipe,
	findRandomVisibleRecipes,
	isRecipeOwner,
	readBuiltinRecipeAllowlist,
	visibleRecipeWhere,
	warnIfBuiltinRecipeAllowlistClosed,
	type RecipeViewer,
} from "./lib/recipeVisibility";
import { indexRecipeSafe, removeRecipesFromSearchIndex } from "./search/indexRecipe";
import {
	createUserRecipe,
	deleteUserRecipe,
	isRecipeDeleteConfirmed,
	RECIPE_NOT_FOUND_ERROR,
	RECIPE_PHOTO_IN_USE_ERROR,
	RECIPE_PHOTO_OWNER_ERROR,
	updateUserRecipe,
	type UserRecipeWriteFailure,
	type UserRecipeWriteHooks,
} from "./lib/userRecipeWrite";
import {
	deleteUserAccount,
	parseAccountDeletionConfirmation,
} from "./lib/deleteUserAccount";
import {
	deleteOwnedPhotoPrefix,
	deleteUserPhotoFiles,
	type UserPhotoFileRef,
} from "./lib/deleteUserPhotos";
import { searchRecipes } from "./search/searchRecipes";
import { browseRecipes, type SearchVisibleRecipeIdsFn } from "./lib/browseRecipes";
import { SearchUnavailableError } from "./search/searchVisibleRecipeIds";
import { createImportRouter } from "./import";
import { isValidRetailerSlug, type RetailerSlug } from "./lib/retailerUrlBuilder";
import { parseRetailerProductUrl, validateOptionalLabel } from "./lib/retailerProductUrl";
import { parseIngredientLines, validateIngredientParseBody } from "./lib/ingredientParse";
import {
	searchIngredientsForUser,
	validateIngredientSearchQuery,
} from "./lib/ingredientSearch";
import {
	summarisePlanNutrition,
	type RecipeNutrition,
} from "./lib/planNutrition";
import {
	draftFromExtracted,
	fetchAndParseRecipe,
	readRecipeImportRequest,
	RECIPE_IMPORT_MESSAGES,
} from "./lib/recipeImport";
import type { SafeFetchOptions } from "./lib/safeFetch";
import multer from "multer";
import {
	createRecipePhotoKey,
	parseRecipePhotoKey,
	recipePhotoOwnedBy,
	recipePhotoUrl,
	RECIPE_PHOTO_CONTENT_TYPE,
	RECIPE_PHOTO_MAX_BYTES,
} from "./lib/recipePhotoKeys";
import {
	processRecipePhoto,
	RecipePhotoValidationError,
	RECIPE_PHOTO_MISSING_ERROR,
	RECIPE_PHOTO_TOO_LARGE_ERROR,
} from "./lib/recipePhotoProcess";
import {
	createTigrisPhotoStorage,
	PHOTO_STORAGE_UNCONFIGURED_ERROR,
	type PhotoStorage,
} from "./lib/recipePhotoStorage";
import {
	EXTRA_DUPLICATE_ERROR,
	EXTRA_LIMIT_ERROR,
	EXTRA_NOT_FOUND_ERROR,
	MAX_PLAN_EXTRAS,
	serializePlanExtra,
	validatePlanExtraBody,
} from "./lib/planExtras";

export const GENERIC_SERVER_ERROR = "Internal server error";
export const SIGNUP_ACCEPTED_MESSAGE =
	"If an account with that email did not already exist, it has been created. You can now log in.";
export const PROXY_SECRET_HEADER = "x-proxy-secret";

export const PLACEHOLDER_FRONTEND_ORIGIN = "https://your-frontend.example.com";
const DEFAULT_DEV_FRONTEND_ORIGIN = "http://localhost:3000";

export const MIN_RECIPE_LIMIT = 1;
export const MAX_RECIPE_LIMIT = 100;
export const DEFAULT_RECIPE_LIMIT = 16;
export const MAX_PLAN_RECIPES = 50;
export const MIN_PLAN_ITEM_PORTIONS = 1;
export const MAX_PLAN_ITEM_PORTIONS = 20;
export const PLAN_ITEM_PORTIONS_ERROR = "portions must be an integer from 1 to 20, or null";
export const PLAN_ITEM_PORTIONS_ARRAY_ERROR =
	"portions must be an array of the same length as recipeIds";
export const PLAN_STARTS_ON_ERROR = "startsOn must be a valid date";
export const PLAN_NOTES_ERROR = "notes must be a string";
export const PLAN_UPDATE_EMPTY_ERROR = "startsOn or notes is required";
export const PLAN_ITEM_RECIPE_ID_ERROR = "recipeId is required (positive integer)";
export const PLAN_DUPLICATE_RECIPE_ERROR = "That recipe is already in this plan";
export const PLAN_LAST_RECIPE_ERROR =
	"A plan must keep at least one recipe. Delete the plan instead.";
export const PLAN_RECIPE_LIMIT_ERROR = `A plan cannot contain more than ${MAX_PLAN_RECIPES} recipes`;
export const PLAN_ITEM_NOT_FOUND_ERROR = "Plan item not found";

export const DEFAULT_LOGIN_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
export const DEFAULT_LOGIN_MAX = 15;
export const DEFAULT_SIGNUP_WINDOW_MS = 60 * 60 * 1000; // 1 hour
export const DEFAULT_SIGNUP_MAX = 10;
export const DEFAULT_PRODUCT_CHOICE_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
export const DEFAULT_PRODUCT_CHOICE_MAX = 120;
export const DEFAULT_INGREDIENT_PARSE_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
export const DEFAULT_INGREDIENT_PARSE_MAX = 60;
export const DEFAULT_RECIPE_WRITE_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
export const DEFAULT_RECIPE_WRITE_MAX = 30;
export const DEFAULT_INGREDIENT_SEARCH_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
export const DEFAULT_INGREDIENT_SEARCH_MAX = 60;
export const DEFAULT_RECIPE_IMPORT_WINDOW_MS = 60 * 60 * 1000; // 1 hour
export const DEFAULT_RECIPE_IMPORT_MAX = 20;
export const DEFAULT_RECIPE_PHOTO_WINDOW_MS = 60 * 60 * 1000; // 1 hour
export const DEFAULT_RECIPE_PHOTO_MAX = 20;
export const DEFAULT_PLAN_EXTRA_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
export const DEFAULT_PLAN_EXTRA_MAX = 60;
export const DEFAULT_PLAN_WIDE_PORTIONS = 2;
export const MAX_INGREDIENT_ID_FILTER = 200;

export type AuthRateLimitOptions = {
	loginWindowMs?: number;
	loginMax?: number;
	signupWindowMs?: number;
	signupMax?: number;
};

export type ProductChoiceRateLimitOptions = {
	windowMs?: number;
	max?: number;
};

export type IngredientParseRateLimitOptions = {
	windowMs?: number;
	max?: number;
};

export type RecipeWriteRateLimitOptions = {
	windowMs?: number;
	max?: number;
};

export type IngredientSearchRateLimitOptions = {
	windowMs?: number;
	max?: number;
};

export type RecipeImportRateLimitOptions = {
	windowMs?: number;
	max?: number;
};

export type RecipePhotoRateLimitOptions = {
	windowMs?: number;
	max?: number;
};

export type PlanExtraRateLimitOptions = {
	windowMs?: number;
	max?: number;
};

export type RecipeWriteOptions = UserRecipeWriteHooks & {
	indexRecipe?: (prisma: PrismaClient, recipeId: number) => Promise<void>;
	deleteUserPhotoFiles?: (files: UserPhotoFileRef[]) => Promise<void>;
	removeRecipesFromSearch?: (recipeIds: number[]) => Promise<void>;
};

export type AccountDeletionOptions = {
	/** Test seam. Runs inside the deletion transaction, after owned rows are removed and before commit. */
	beforeCommit?: () => Promise<void> | void;
	deleteUserPhotoFiles?: (files: UserPhotoFileRef[]) => Promise<void>;
	removeRecipesFromSearch?: (recipeIds: number[]) => Promise<void>;
};

export type CreateAppOptions = {
	prisma?: PrismaClient;
	env?: NodeJS.ProcessEnv;
	searchRecipesFn?: typeof searchRecipes;
	browseSearchFn?: SearchVisibleRecipeIdsFn;
	frontendOrigin?: string;
	trustProxy?: number | false;
	proxySharedSecret?: string | null;
	authRateLimit?: AuthRateLimitOptions;
	productChoiceRateLimit?: ProductChoiceRateLimitOptions;
	ingredientParseRateLimit?: IngredientParseRateLimitOptions;
	recipeWriteRateLimit?: RecipeWriteRateLimitOptions;
	ingredientSearchRateLimit?: IngredientSearchRateLimitOptions;
	recipeImportRateLimit?: RecipeImportRateLimitOptions;
	recipePhotoRateLimit?: RecipePhotoRateLimitOptions;
	planExtraRateLimit?: PlanExtraRateLimitOptions;
	/** Test seam. Replaces DNS and the socket for POST /api/recipes/import. */
	recipeImportFetch?: SafeFetchOptions;
	recipeWrites?: RecipeWriteOptions;
	accountDeletion?: AccountDeletionOptions;
	photoStorage?: PhotoStorage;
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
	| {
			ok: true;
			recipeIds: number[];
			startsOn: Date;
			notes: string | null;
			portions: (number | null)[];
	  }
	| { ok: false; error: string };

export type PlanItemPortionsValidation =
	| { ok: true; portions: number | null }
	| { ok: false; error: string };

/** A positive integer from 1 to 20, or null to clear a per-recipe override. */
export function validatePlanItemPortions(raw: unknown): PlanItemPortionsValidation {
	if (raw === null) {
		return { ok: true, portions: null };
	}
	if (
		typeof raw !== "number" ||
		!Number.isSafeInteger(raw) ||
		raw < MIN_PLAN_ITEM_PORTIONS ||
		raw > MAX_PLAN_ITEM_PORTIONS
	) {
		return { ok: false, error: PLAN_ITEM_PORTIONS_ERROR };
	}
	return { ok: true, portions: raw };
}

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
	} else {
		const parsedStartsOn = parsePlanStartsOn(b.startsOn);
		if (!parsedStartsOn.ok) return parsedStartsOn;
		startsOn = parsedStartsOn.startsOn;
	}

	let notes: string | null = null;
	if (b.notes !== undefined && b.notes !== null) {
		if (typeof b.notes !== "string") {
			return { ok: false, error: PLAN_NOTES_ERROR };
		}
		notes = b.notes;
	}

	let portions: (number | null)[];
	if (b.portions === undefined) {
		portions = recipeIds.map(() => null);
	} else if (!Array.isArray(b.portions) || b.portions.length !== recipeIds.length) {
		return { ok: false, error: PLAN_ITEM_PORTIONS_ARRAY_ERROR };
	} else {
		portions = [];
		for (const value of b.portions) {
			const parsed = validatePlanItemPortions(value);
			if (!parsed.ok) return parsed;
			portions.push(parsed.portions);
		}
	}

	return { ok: true, recipeIds, startsOn, notes, portions };
}

export type PlanStartsOnValidation =
	| { ok: true; startsOn: Date }
	| { ok: false; error: string };

/** Same date rules as plan creation. Null and blank values are rejected. */
export function parsePlanStartsOn(raw: unknown): PlanStartsOnValidation {
	if (
		(typeof raw === "string" && raw.trim() !== "") ||
		(typeof raw === "number" && Number.isFinite(raw))
	) {
		const rawDate = typeof raw === "string" ? raw.trim() : raw;
		const parsed = new Date(rawDate);
		if (Number.isNaN(parsed.getTime())) {
			return { ok: false, error: PLAN_STARTS_ON_ERROR };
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
					return { ok: false, error: PLAN_STARTS_ON_ERROR };
				}
			}
		}
		return { ok: true, startsOn: parsed };
	}
	return { ok: false, error: PLAN_STARTS_ON_ERROR };
}

export type UpdatePlanValidation =
	| { ok: true; startsOn?: Date; notes?: string | null }
	| { ok: false; error: string };

export function validateUpdatePlanBody(body: unknown): UpdatePlanValidation {
	if (!body || typeof body !== "object" || Array.isArray(body)) {
		return { ok: false, error: "Invalid request body" };
	}
	const b = body as Record<string, unknown>;
	const hasStartsOn = Object.prototype.hasOwnProperty.call(b, "startsOn");
	const hasNotes = Object.prototype.hasOwnProperty.call(b, "notes");
	if (!hasStartsOn && !hasNotes) {
		return { ok: false, error: PLAN_UPDATE_EMPTY_ERROR };
	}

	const result: { ok: true; startsOn?: Date; notes?: string | null } = { ok: true };
	if (hasStartsOn) {
		const parsed = parsePlanStartsOn(b.startsOn);
		if (!parsed.ok) return parsed;
		result.startsOn = parsed.startsOn;
	}
	if (hasNotes) {
		if (b.notes === null) {
			result.notes = null;
		} else if (typeof b.notes !== "string") {
			return { ok: false, error: PLAN_NOTES_ERROR };
		} else {
			result.notes = b.notes.trim() === "" ? null : b.notes;
		}
	}
	return result;
}

export type PlanRecipeIdValidation =
	| { ok: true; recipeId: number }
	| { ok: false; error: string };

export function validatePlanRecipeIdBody(body: unknown): PlanRecipeIdValidation {
	if (!body || typeof body !== "object" || Array.isArray(body)) {
		return { ok: false, error: "Invalid request body" };
	}
	const recipeId = parsePositiveInt((body as Record<string, unknown>).recipeId);
	if (recipeId === null) {
		return { ok: false, error: PLAN_ITEM_RECIPE_ID_ERROR };
	}
	return { ok: true, recipeId };
}

export type ShoppingListIngredientInput = {
	qty: number | null;
	unit: string | null;
	ingredient: {
		id: number;
		name: string;
		isPantry: boolean;
	};
};

export type ShoppingListPrivateIngredientInput = {
	qty: number | null;
	unit: string | null;
	userIngredient: {
		id: number;
		name: string;
	};
};

export type ShoppingListPlanItemInput = {
	portions: number | null;
	recipe: {
		servings: number | null;
		items: ShoppingListIngredientInput[];
		userItems?: ShoppingListPrivateIngredientInput[];
	};
};

export type AggregatedShoppingListItem = {
	ingredientId?: number;
	userIngredientId?: number;
	name: string;
	qty: number | null;
	unit: string | null;
	isPantry: boolean;
	private?: boolean;
};

/**
 * Scale each plan recipe by its own portions when set, otherwise by the
 * plan-wide portions value. Null per-recipe portions keep the previous
 * behaviour: `planWidePortions / (recipe.servings ?? 2)`.
 */
export function aggregateShoppingList(
	planItems: ShoppingListPlanItemInput[],
	planWidePortions: number,
): AggregatedShoppingListItem[] {
	const totals = new Map<
		string,
		{
			ingredientId?: number;
			userIngredientId?: number;
			name: string;
			qty: number;
			unit: string | null;
			isPantry: boolean;
			private?: boolean;
		}
	>();

	for (const planItem of planItems) {
		const portions = planItem.portions ?? planWidePortions;
		const baseServings = planItem.recipe.servings ?? 2;
		const scale = portions / baseServings;

		for (const ri of planItem.recipe.items) {
			const key = ri.ingredient.name + "|" + (ri.unit ?? "");
			const cur = totals.get(key) ?? {
				ingredientId: ri.ingredient.id,
				name: ri.ingredient.name,
				qty: 0,
				unit: ri.unit ?? null,
				isPantry: ri.ingredient.isPantry,
			};
			cur.qty += (ri.qty ?? 1) * scale;
			totals.set(key, cur);
		}

		for (const ri of planItem.recipe.userItems ?? []) {
			const key = `private:${ri.userIngredient.id}|${ri.unit ?? ""}`;
			const cur = totals.get(key) ?? {
				userIngredientId: ri.userIngredient.id,
				name: ri.userIngredient.name,
				qty: 0,
				unit: ri.unit ?? null,
				isPantry: false,
				private: true,
			};
			cur.qty += (ri.qty ?? 1) * scale;
			totals.set(key, cur);
		}
	}

	return [...totals.values()].map((v) => {
		const qty = v.qty > 0 ? Math.round(v.qty * 100) / 100 : null;
		if (v.private) {
			if (v.userIngredientId === undefined) {
				throw new Error("private shopping item is missing an id");
			}
			return {
				userIngredientId: v.userIngredientId,
				name: v.name,
				qty,
				unit: v.unit,
				isPantry: false as const,
				private: true as const,
			};
		}
		if (v.ingredientId === undefined) {
			throw new Error("shopping item is missing an id");
		}
		return {
			ingredientId: v.ingredientId,
			name: v.name,
			qty,
			unit: v.unit,
			isPantry: v.isPantry,
		};
	});
}

function normalizeIpCandidate(raw: string | undefined | null): string | null {
	if (!raw) return null;
	let candidate = raw.trim();
	if (!candidate) return null;

	if (candidate.startsWith("[")) {
		const closing = candidate.indexOf("]");
		if (closing > 1) {
			candidate = candidate.slice(1, closing);
		}
	} else if (
		candidate.includes(".") &&
		candidate.includes(":") &&
		!candidate.toLowerCase().startsWith("::ffff:")
	) {
		const lastColon = candidate.lastIndexOf(":");
		if (lastColon > 0) {
			candidate = candidate.slice(0, lastColon);
		}
	}

	if (candidate.toLowerCase().startsWith("::ffff:")) {
		const ipv4 = candidate.slice(7);
		if (isIP(ipv4) === 4) {
			return ipv4;
		}
	}

	return isIP(candidate) !== 0 ? candidate : null;
}

function getHeaderString(req: Request, name: string): string | undefined {
	const value = req.headers[name];
	if (typeof value === "string") return value;
	if (Array.isArray(value)) return value[0];
	return undefined;
}

function constantTimeSecretEqual(provided: string, expected: string): boolean {
	const providedHash = createHash("sha256").update(provided, "utf8").digest();
	const expectedHash = createHash("sha256").update(expected, "utf8").digest();
	return timingSafeEqual(providedHash, expectedHash);
}

export function isTrustedProxyRequest(
	req: Request,
	proxySharedSecret: string | undefined,
): boolean {
	if (!proxySharedSecret) return false;
	const provided = getHeaderString(req, PROXY_SECRET_HEADER);
	if (!provided) return false;
	return constantTimeSecretEqual(provided, proxySharedSecret);
}

export function resolveClientIp(
	req: Request,
	options: { proxySharedSecret?: string | undefined; trustProxy?: number | false } = {},
): string {
	const { proxySharedSecret, trustProxy = false } = options;

	if (isTrustedProxyRequest(req, proxySharedSecret)) {
		// 1. Prefer Vercel's dedicated client-IP header (overwritten at Vercel's edge,
		//    preserved through Fly's proxy).
		const vercelForwarded = getHeaderString(req, "x-vercel-forwarded-for");
		if (vercelForwarded) {
			const first = normalizeIpCandidate(vercelForwarded.split(",")[0]);
			if (first) return first;
		}

		// 2. Fallback to x-real-ip (set by Vercel Edge to the client IP).
		const realIp = normalizeIpCandidate(getHeaderString(req, "x-real-ip"));
		if (realIp) return realIp;

		// 3. Fallback to x-forwarded-for before Fly's appended proxy hop(s).
		const xff = getHeaderString(req, "x-forwarded-for");
		if (xff) {
			const parts = xff
				.split(",")
				.map((part) => part.trim())
				.filter(Boolean);
			const hopsToStrip = typeof trustProxy === "number" ? trustProxy : 0;
			const clientIndex = parts.length - 1 - hopsToStrip;
			if (clientIndex >= 0) {
				const candidate = normalizeIpCandidate(parts[clientIndex]);
				if (candidate) return candidate;
			}
			const first = normalizeIpCandidate(parts[0]);
			if (first) return first;
		}
	}

	// Direct / unverified requests: never trust client-supplied forwarding headers
	// beyond Express's `trust proxy` hop count (Fly appends the direct peer to
	// X-Forwarded-For / Fly-Client-IP, which Express exposes as req.ip).
	return (
		normalizeIpCandidate(req.ip) ??
		normalizeIpCandidate(req.socket?.remoteAddress) ??
		req.ip ??
		"unknown"
	);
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
	ingredientId: number;
	ingredient: { name: string; isPantry: boolean };
	qty: number | null;
	unit: string | null;
	altText: string | null;
};
type RecipeTagRow = { tag: { slug: string } };

type RecipeUserItemRow = {
	userIngredientId: number;
	userIngredient: { name: string };
	qty: number | null;
	unit: string | null;
	altText: string | null;
};

type RecipeDetailRecord = {
	id: number;
	ownerId: number | null;
	title: string;
	sourceUrl: string | null;
	imageUrl: string | null;
	imageKey: string | null;
	servings: number | null;
	cookMinutes: number | null;
	calories: number | null;
	protein: number | null;
	carbohydrate: number | null;
	fat: number | null;
	fibre: number | null;
	salt: number | null;
	notes: string | null;
	steps: StepOut[];
	items: RecipeItemRow[];
	userItems: RecipeUserItemRow[];
	tags: RecipeTagRow[];
};

const recipeDetailInclude = {
	steps: { orderBy: { n: "asc" as const } },
	items: { include: { ingredient: true } },
	userItems: {
		include: { userIngredient: true },
		orderBy: { userIngredientId: "asc" as const },
	},
	tags: { include: { tag: true } },
};

function nutritionFromRecipe(recipe: {
	calories?: number | null;
	protein?: number | null;
	carbohydrate?: number | null;
	fat?: number | null;
	fibre?: number | null;
	salt?: number | null;
}): RecipeNutrition {
	return {
		calories: recipe.calories ?? null,
		protein: recipe.protein ?? null,
		carbohydrate: recipe.carbohydrate ?? null,
		fat: recipe.fat ?? null,
		fibre: recipe.fibre ?? null,
		salt: recipe.salt ?? null,
	};
}

function serializeRecipeDetail(recipe: RecipeDetailRecord, viewer: RecipeViewer | null) {
	return {
		id: recipe.id,
		isOwner: isRecipeOwner(viewer, recipe),
		title: recipe.title,
		sourceUrl: recipe.sourceUrl,
		imageUrl: recipe.imageKey ? recipePhotoUrl(recipe.imageKey) : recipe.imageUrl,
		imageKey: recipe.imageKey,
		servings: recipe.servings,
		cookMinutes: recipe.cookMinutes,
		calories: recipe.calories,
		protein: recipe.protein,
		carbohydrate: recipe.carbohydrate,
		fat: recipe.fat,
		fibre: recipe.fibre,
		salt: recipe.salt,
		notes: recipe.notes,
		steps: recipe.steps.map((step) => ({
			n: step.n,
			body: step.body,
		})),
		ingredients: [
			...recipe.items.map((item) => ({
				name: item.ingredient.name,
				qty: item.qty,
				unit: item.unit,
				altText: item.altText,
				isPantry: item.ingredient.isPantry,
				catalogueIngredientId: item.ingredientId,
			})),
			...recipe.userItems.map((item) => ({
				name: item.userIngredient.name,
				qty: item.qty,
				unit: item.unit,
				altText: item.altText,
				isPantry: false,
				private: true as const,
				userIngredientId: item.userIngredientId,
			})),
		],
		tags: recipe.tags.map((tag) => tag.tag.slug),
	};
}

function recipeWriteErrorBody(failure: UserRecipeWriteFailure): {
	error: string;
	unmatched?: NonNullable<UserRecipeWriteFailure["unmatched"]>;
	plans?: NonNullable<UserRecipeWriteFailure["plans"]>;
} {
	return {
		error: failure.error,
		...(failure.unmatched ? { unmatched: failure.unmatched } : {}),
		...(failure.plans ? { plans: failure.plans } : {}),
	};
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const POSITIVE_INT_STRING_REGEX = /^\d+$/;

function parsePositiveInt(raw: unknown): number | null {
	if (typeof raw === "number") {
		return Number.isSafeInteger(raw) && raw > 0 ? raw : null;
	}
	if (typeof raw === "string") {
		const trimmed = raw.trim();
		if (!POSITIVE_INT_STRING_REGEX.test(trimmed)) return null;
		const parsed = Number(trimmed);
		return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
	}
	return null;
}

function parseIngredientIdsQuery(raw: unknown): { ok: true; ids: number[] | null } | { ok: false; error: string } {
	if (raw === undefined || raw === null || raw === "") {
		return { ok: true, ids: null };
	}
	if (typeof raw !== "string") {
		return { ok: false, error: "ingredientIds must be a comma-separated list of positive integers" };
	}
	const parts = raw
		.split(",")
		.map((part) => part.trim())
		.filter(Boolean);
	if (parts.length === 0) {
		return { ok: true, ids: null };
	}
	if (parts.length > MAX_INGREDIENT_ID_FILTER) {
		return {
			ok: false,
			error: `ingredientIds cannot exceed ${MAX_INGREDIENT_ID_FILTER} items`,
		};
	}
	const ids: number[] = [];
	const seen = new Set<number>();
	for (const part of parts) {
		const id = parsePositiveInt(part);
		if (id === null) {
			return {
				ok: false,
				error: "ingredientIds must be a comma-separated list of positive integers",
			};
		}
		if (!seen.has(id)) {
			seen.add(id);
			ids.push(id);
		}
	}
	return { ok: true, ids };
}

type ProductChoiceRecord = {
	ingredientId: number;
	label: string | null;
	updatedAt: Date;
	retailer: { slug: string; name: string };
	retailerProduct: {
		id: number;
		productId: string;
		name: string;
		productUrl: string | null;
	} | null;
};

function formatProductChoice(choice: ProductChoiceRecord) {
	if (!choice.retailerProduct || !choice.retailerProduct.productUrl) {
		return null;
	}
	return {
		ingredientId: choice.ingredientId,
		retailerSlug: choice.retailer.slug as RetailerSlug,
		label: choice.label,
		product: {
			id: choice.retailerProduct.id,
			productId: choice.retailerProduct.productId,
			name: choice.retailerProduct.name,
			productUrl: choice.retailerProduct.productUrl,
		},
		updatedAt: choice.updatedAt.toISOString(),
	};
}

function parseRouteId(raw: unknown): number | null {
	const value = Array.isArray(raw) ? raw[0] : raw;
	if (typeof value !== "string" && typeof value !== "number") return null;
	if (typeof value === "string" && !/^\d+$/.test(value)) return null;
	const parsed = typeof value === "number" ? value : Number(value);
	if (!Number.isSafeInteger(parsed) || parsed <= 0) return null;
	return parsed;
}

const planItemRecipeSelect = {
	id: true,
	ownerId: true,
	title: true,
	imageUrl: true,
	cookMinutes: true,
	servings: true,
	calories: true,
	protein: true,
	carbohydrate: true,
	fat: true,
	fibre: true,
	salt: true,
} as const;

export function parsePlanWidePortions(raw: unknown): number {
	const value = Array.isArray(raw) ? raw[0] : raw;
	if (typeof value !== "string" && typeof value !== "number") return DEFAULT_PLAN_WIDE_PORTIONS;
	const parsed = Number(value);
	if (!Number.isFinite(parsed) || parsed < 1) return DEFAULT_PLAN_WIDE_PORTIONS;
	return Math.min(100, parsed);
}

type PlanItemJsonSource = {
	recipeId: number;
	dayIndex: number | null;
	portions: number | null;
	recipe: {
		ownerId: number | null;
		title: string;
		imageUrl: string | null;
		cookMinutes: number | null;
		servings: number | null;
		calories: number | null;
		protein: number | null;
		carbohydrate: number | null;
		fat: number | null;
		fibre: number | null;
		salt: number | null;
	};
};

function serializePlanItem(item: PlanItemJsonSource) {
	return {
		recipeId: item.recipeId,
		title: item.recipe.title,
		imageUrl: item.recipe.imageUrl,
		cookMinutes: item.recipe.cookMinutes,
		dayIndex: item.dayIndex,
		portions: item.portions,
		servings: item.recipe.servings,
		nutrition: nutritionFromRecipe(item.recipe),
	};
}

function serializePlan(
	plan: {
		id: number;
		startsOn: Date;
		notes: string | null;
		createdAt: Date;
		items: PlanItemJsonSource[];
	},
	viewer: RecipeViewer | null,
	allowlist: ReadonlySet<string>,
	planWidePortions = DEFAULT_PLAN_WIDE_PORTIONS,
) {
	const visibleItems = plan.items.filter((item) =>
		canViewRecipe(viewer, item.recipe, allowlist),
	);
	return {
		id: plan.id,
		startsOn: plan.startsOn.toISOString(),
		notes: plan.notes,
		createdAt: plan.createdAt.toISOString(),
		items: visibleItems.map(serializePlanItem),
		nutritionSummary: summarisePlanNutrition(
			visibleItems.map((item) => ({
				nutrition: nutritionFromRecipe(item.recipe),
				portions: item.portions,
			})),
			planWidePortions,
		),
	};
}

const planWithItemsInclude = {
	items: {
		include: {
			recipe: {
				select: planItemRecipeSelect,
			},
		},
		orderBy: { dayIndex: "asc" as const },
	},
};

function searchUnavailableDetail(err: unknown): string | null {
	const seen = new Set<unknown>();
	let current: unknown = err;
	while (current && typeof current === "object" && !seen.has(current)) {
		seen.add(current);
		const record = current as {
			code?: unknown;
			httpStatus?: unknown;
			response?: { status?: unknown };
			cause?: unknown;
		};
		const status = record.httpStatus ?? record.response?.status;
		if (typeof status === "number" && Number.isFinite(status)) return String(status);
		if (typeof record.code === "string" && record.code.length > 0) return record.code;
		if (typeof record.code === "number" && Number.isFinite(record.code)) return String(record.code);
		current = record.cause;
	}
	return null;
}

export function createApp(options: CreateAppOptions = {}): Express {
	const env = options.env ?? process.env;
	const frontendOrigin = options.frontendOrigin ?? resolveFrontendOrigin(env);
	const trustProxy =
		options.trustProxy !== undefined ? options.trustProxy : resolveTrustProxy(env);

	const prisma = options.prisma ?? createPrismaClient();
	const search = options.searchRecipesFn ?? searchRecipes;
	const browseSearch = options.browseSearchFn ?? undefined;
	const app = express();
	const builtinRecipeAllowlist = readBuiltinRecipeAllowlist(env);
	warnIfBuiltinRecipeAllowlistClosed(builtinRecipeAllowlist);
	const authenticate = createAuthMiddleware(prisma);
	const optionalAuth = createOptionalAuthMiddleware(prisma);

	const recipeViewer = (req: Request): RecipeViewer | null => req.auth?.user ?? null;

	const proxySharedSecret =
		options.proxySharedSecret !== undefined
			? options.proxySharedSecret?.trim() || undefined
			: env.PROXY_SHARED_SECRET?.trim() || undefined;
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

	const authRateLimitKey = (req: Request): string =>
		ipKeyGenerator(resolveClientIp(req, { proxySharedSecret, trustProxy }));

	const loginLimiter = rateLimit({
		windowMs: options.authRateLimit?.loginWindowMs ?? DEFAULT_LOGIN_WINDOW_MS,
		limit: options.authRateLimit?.loginMax ?? DEFAULT_LOGIN_MAX,
		standardHeaders: "draft-8",
		legacyHeaders: false,
		keyGenerator: authRateLimitKey,
		message: { error: "Too many login attempts. Please try again later." },
	});

	const signupLimiter = rateLimit({
		windowMs: options.authRateLimit?.signupWindowMs ?? DEFAULT_SIGNUP_WINDOW_MS,
		limit: options.authRateLimit?.signupMax ?? DEFAULT_SIGNUP_MAX,
		standardHeaders: "draft-8",
		legacyHeaders: false,
		keyGenerator: authRateLimitKey,
		message: { error: "Too many signup attempts. Please try again later." },
	});

	const productChoiceLimiter = rateLimit({
		windowMs: options.productChoiceRateLimit?.windowMs ?? DEFAULT_PRODUCT_CHOICE_WINDOW_MS,
		limit: options.productChoiceRateLimit?.max ?? DEFAULT_PRODUCT_CHOICE_MAX,
		standardHeaders: "draft-8",
		legacyHeaders: false,
		keyGenerator: authRateLimitKey,
		message: { error: "Too many product choice requests. Please try again later." },
	});

	const ingredientParseLimiter = rateLimit({
		windowMs: options.ingredientParseRateLimit?.windowMs ?? DEFAULT_INGREDIENT_PARSE_WINDOW_MS,
		limit: options.ingredientParseRateLimit?.max ?? DEFAULT_INGREDIENT_PARSE_MAX,
		standardHeaders: "draft-8",
		legacyHeaders: false,
		keyGenerator: authRateLimitKey,
		message: { error: "Too many ingredient parse requests. Please try again later." },
	});

	// Authenticated writes are limited per user. ipKeyGenerator still runs so a
	// request that reaches this limiter without a session is limited per IP,
	// and express-rate-limit's IPv6 key check stays satisfied.
	const recipeWriteRateLimitKey = (req: Request): string => {
		const ip = ipKeyGenerator(resolveClientIp(req, { proxySharedSecret, trustProxy }));
		const userId = req.auth?.user.id;
		return userId !== undefined ? `user:${userId}` : ip;
	};

	const ingredientSearchRateLimitKey = (req: Request): string => {
		const ip = ipKeyGenerator(resolveClientIp(req, { proxySharedSecret, trustProxy }));
		const userId = req.auth?.user.id;
		return userId !== undefined ? `user:${userId}` : ip;
	};

	const ingredientSearchLimiter = rateLimit({
		windowMs: options.ingredientSearchRateLimit?.windowMs ?? DEFAULT_INGREDIENT_SEARCH_WINDOW_MS,
		limit: options.ingredientSearchRateLimit?.max ?? DEFAULT_INGREDIENT_SEARCH_MAX,
		standardHeaders: "draft-8",
		legacyHeaders: false,
		keyGenerator: ingredientSearchRateLimitKey,
		message: { error: "Too many ingredient searches. Please try again later." },
	});

	const recipeWriteLimiter = rateLimit({
		windowMs: options.recipeWriteRateLimit?.windowMs ?? DEFAULT_RECIPE_WRITE_WINDOW_MS,
		limit: options.recipeWriteRateLimit?.max ?? DEFAULT_RECIPE_WRITE_MAX,
		standardHeaders: "draft-8",
		legacyHeaders: false,
		keyGenerator: recipeWriteRateLimitKey,
		message: { error: "Too many recipe changes. Please try again later." },
	});

	const recipeImportLimiter = rateLimit({
		windowMs: options.recipeImportRateLimit?.windowMs ?? DEFAULT_RECIPE_IMPORT_WINDOW_MS,
		limit: options.recipeImportRateLimit?.max ?? DEFAULT_RECIPE_IMPORT_MAX,
		standardHeaders: "draft-8",
		legacyHeaders: false,
		keyGenerator: recipeWriteRateLimitKey,
		message: { error: RECIPE_IMPORT_MESSAGES.rateLimit },
	});

	const recipePhotoLimiter = rateLimit({
		windowMs: options.recipePhotoRateLimit?.windowMs ?? DEFAULT_RECIPE_PHOTO_WINDOW_MS,
		limit: options.recipePhotoRateLimit?.max ?? DEFAULT_RECIPE_PHOTO_MAX,
		standardHeaders: "draft-8",
		legacyHeaders: false,
		keyGenerator: recipeWriteRateLimitKey,
		message: { error: "Too many photo uploads. Please try again later." },
	});

	const planExtraLimiter = rateLimit({
		windowMs: options.planExtraRateLimit?.windowMs ?? DEFAULT_PLAN_EXTRA_WINDOW_MS,
		limit: options.planExtraRateLimit?.max ?? DEFAULT_PLAN_EXTRA_MAX,
		standardHeaders: "draft-8",
		legacyHeaders: false,
		keyGenerator: recipeWriteRateLimitKey,
		message: { error: "Too many shopping list extras. Please try again later." },
	});

	const photoStorage = options.photoStorage ?? createTigrisPhotoStorage(env);
	const photoUpload = multer({
		storage: multer.memoryStorage(),
		limits: { fileSize: RECIPE_PHOTO_MAX_BYTES, files: 1 },
	});

	const recipeWriteHooks = (): UserRecipeWriteHooks => {
		const beforeCommit = options.recipeWrites?.beforeCommit;
		return {
			photoStorage,
			...(beforeCommit ? { beforeCommit } : {}),
		};
	};

	const indexSavedRecipe = async (recipeId: number): Promise<void> => {
		try {
			await (options.recipeWrites?.indexRecipe ?? indexRecipeSafe)(prisma, recipeId);
		} catch (err: unknown) {
			console.error(`[recipe index ${recipeId}]`, err);
		}
	};

	const cleanupRecipePhotos = async (
		recipeId: number,
		files: UserPhotoFileRef[],
	): Promise<void> => {
		try {
			await (options.recipeWrites?.deleteUserPhotoFiles ??
				((photoFiles) => deleteUserPhotoFiles(photoFiles, photoStorage)))(files);
		} catch (err: unknown) {
			console.error(`[recipe photos ${recipeId}]`, err);
		}
	};

	const removeSavedRecipeFromSearch = async (recipeId: number): Promise<void> => {
		try {
			await (options.recipeWrites?.removeRecipesFromSearch ?? removeRecipesFromSearchIndex)([
				recipeId,
			]);
		} catch (err: unknown) {
			console.error(`[recipe search remove ${recipeId}]`, err);
		}
	};

	// ----- Routes -----
	app.get("/api/recipes", optionalAuth, async (req: Request, res: Response) => {
		try {
			const limit = parseRecipeLimit(req.query.limit);
			const randomRecipes = await findRandomVisibleRecipes(
				prisma,
				limit,
				recipeViewer(req),
				builtinRecipeAllowlist,
			);

			return res.json(randomRecipes);
		} catch (err: unknown) {
			return sendServerError(res, err, "GET /api/recipes", true);
		}
	});

	app.get("/api/searched-recipes", optionalAuth, async (req: Request, res: Response) => {
		try {
			const searchTerm = parseSearchTerm(req.query.searchTerm);
			if (!searchTerm) {
				return res.json([]);
			}
			const results = await search(prisma, searchTerm, {
				limit: 100,
				where: visibleRecipeWhere(recipeViewer(req), builtinRecipeAllowlist),
			});
			return res.json(results);
		} catch (err: unknown) {
			return sendServerError(res, err, "GET /api/searched-recipes", true);
		}
	});

	app.get("/api/browse-recipes", optionalAuth, async (req: Request, res: Response) => {
		res.setHeader("Cache-Control", "private, no-store");
		try {
			const result = await browseRecipes(
				prisma,
				recipeViewer(req),
				builtinRecipeAllowlist,
				{
					q: req.query.q,
					time: req.query.time,
					kcal: req.query.kcal,
					fav: req.query.fav,
					sort: req.query.sort,
					page: req.query.page,
				},
				browseSearch,
			);
			return res.json(result);
		} catch (err: unknown) {
			if (err instanceof SearchUnavailableError) {
				const detail = searchUnavailableDetail(err);
				console.error(
					detail
						? `[GET /api/browse-recipes] Search is unavailable (${detail})`
						: "[GET /api/browse-recipes] Search is unavailable",
				);
				return res.status(503).json({ error: "Search is unavailable" });
			}
			return sendServerError(res, err, "GET /api/browse-recipes", true);
		}
	});

	app.get("/api/recipes/:id", optionalAuth, async (req: Request, res: Response) => {
		try {
			const id = parseRouteId(req.params.id);
			if (id === null) {
				return res.status(400).json({ error: "Invalid recipe ID" });
			}

			const recipe = await prisma.recipe.findUnique({
				where: { id },
				include: recipeDetailInclude,
			});

			const viewer = recipeViewer(req);
			if (!recipe || !canViewRecipe(viewer, recipe, builtinRecipeAllowlist)) {
				return res.status(404).json({ error: RECIPE_NOT_FOUND_ERROR });
			}

			return res.json(serializeRecipeDetail(recipe, viewer));
		} catch (err: unknown) {
			return sendServerError(res, err, "GET /api/recipes/:id", true);
		}
	});

	const respondWithSavedRecipe = async (
		req: Request,
		res: Response,
		statusCode: number,
		recipeId: number,
		context: string,
	) => {
		const recipe = await prisma.recipe.findUnique({
			where: { id: recipeId },
			include: recipeDetailInclude,
		});
		const viewer = recipeViewer(req);
		if (!recipe || !canViewRecipe(viewer, recipe, builtinRecipeAllowlist)) {
			return sendServerError(res, new Error("Saved recipe was not visible"), context, true);
		}
		return res.status(statusCode).json(serializeRecipeDetail(recipe, viewer));
	};

	app.post(
		"/api/recipes/photos",
		authenticate,
		recipePhotoLimiter,
		(req: Request, res: Response, next: NextFunction) => {
			photoUpload.single("photo")(req, res, (err: unknown) => {
				if (!err) {
					next();
					return;
				}
				if (err instanceof multer.MulterError && err.code === "LIMIT_FILE_SIZE") {
					res.status(400).json({ error: RECIPE_PHOTO_TOO_LARGE_ERROR });
					return;
				}
				res.status(400).json({ error: RECIPE_PHOTO_MISSING_ERROR });
			});
		},
		async (req: Request, res: Response) => {
			try {
				if (!photoStorage.isConfigured()) {
					return res.status(503).json({ error: PHOTO_STORAGE_UNCONFIGURED_ERROR });
				}
				const file = req.file;
				if (!file?.buffer) {
					return res.status(400).json({ error: RECIPE_PHOTO_MISSING_ERROR });
				}
				const processed = await processRecipePhoto(file.buffer);
				const imageKey = createRecipePhotoKey(req.auth!.user.id);
				await photoStorage.put(imageKey, processed, RECIPE_PHOTO_CONTENT_TYPE);
				return res.status(201).json({
					imageKey,
					imageUrl: recipePhotoUrl(imageKey),
				});
			} catch (err: unknown) {
				if (err instanceof RecipePhotoValidationError) {
					return res.status(400).json({ error: err.message });
				}
				return sendServerError(res, err, "POST /api/recipes/photos", true);
			}
		},
	);

	app.delete("/api/recipes/photos", authenticate, async (req: Request, res: Response) => {
		try {
			const imageKey = parseRecipePhotoKey(
				req.body && typeof req.body === "object" ? (req.body as { imageKey?: unknown }).imageKey : undefined,
			);
			if (!imageKey) {
				return res.status(400).json({ error: "imageKey must be a photo uploaded by this account" });
			}
			if (!recipePhotoOwnedBy(imageKey, req.auth!.user.id)) {
				return res.status(403).json({ error: RECIPE_PHOTO_OWNER_ERROR });
			}
			if (!photoStorage.isConfigured()) {
				return res.status(503).json({ error: PHOTO_STORAGE_UNCONFIGURED_ERROR });
			}
			const attached = await prisma.recipe.findFirst({
				where: { imageKey },
				select: { id: true },
			});
			if (attached) {
				return res.status(400).json({ error: RECIPE_PHOTO_IN_USE_ERROR });
			}
			await photoStorage.delete(imageKey);
			return res.json({ ok: true });
		} catch (err: unknown) {
			return sendServerError(res, err, "DELETE /api/recipes/photos", true);
		}
	});

	app.get("/api/recipe-photos/*photoPath", optionalAuth, async (req: Request, res: Response) => {
		try {
			const rawPath = req.params.photoPath;
			const joined = Array.isArray(rawPath) ? rawPath.join("/") : rawPath;
			const imageKey = parseRecipePhotoKey(joined);
			if (!imageKey) {
				return res.status(404).json({ error: "Photo not found" });
			}
			if (!photoStorage.isConfigured()) {
				return res.status(503).json({ error: PHOTO_STORAGE_UNCONFIGURED_ERROR });
			}

			const recipe = await prisma.recipe.findFirst({
				where: { imageKey },
				select: { ownerId: true },
			});
			if (!recipe || !canViewRecipe(recipeViewer(req), recipe, builtinRecipeAllowlist)) {
				return res.status(404).json({ error: "Photo not found" });
			}

			const stored = await photoStorage.get(imageKey);
			if (!stored) {
				return res.status(404).json({ error: "Photo not found" });
			}

			res.setHeader("Content-Type", stored.contentType || RECIPE_PHOTO_CONTENT_TYPE);
			res.setHeader("Cache-Control", "private, max-age=3600");
			res.setHeader("X-Content-Type-Options", "nosniff");
			return res.send(stored.body);
		} catch (err: unknown) {
			return sendServerError(res, err, "GET /api/recipe-photos", true);
		}
	});

	// Read-only. The draft is not saved; the form posts it through POST /api/recipes.
	app.post(
		"/api/recipes/import",
		authenticate,
		recipeImportLimiter,
		async (req: Request, res: Response) => {
			try {
				const requestBody = readRecipeImportRequest(req.body);
				if (!requestBody.ok) {
					return res.status(400).json({ error: requestBody.error });
				}
				const parsed = await fetchAndParseRecipe(requestBody.url, options.recipeImportFetch ?? {});
				if (!parsed.ok) {
					return res.status(parsed.status).json({ error: parsed.error });
				}
				const catalogue = await prisma.ingredient.findMany({
					select: { id: true, name: true },
					orderBy: { id: "asc" },
				});
				return res.json(draftFromExtracted(parsed.extracted, catalogue, parsed.finalUrl));
			} catch (err: unknown) {
				return sendServerError(res, err, "POST /api/recipes/import", true);
			}
		},
	);

	app.post("/api/recipes", authenticate, recipeWriteLimiter, async (req: Request, res: Response) => {
		try {
			const result = await createUserRecipe(
				prisma,
				req.auth!.user.id,
				req.body,
				recipeWriteHooks(),
			);
			if (!result.ok) {
				return res.status(result.status).json(recipeWriteErrorBody(result));
			}
			// User recipes are indexed with the same document shape as built-in
			// recipes. searchRecipes already applies visibleRecipeWhere.
			await indexSavedRecipe(result.recipeId);
			return await respondWithSavedRecipe(req, res, 201, result.recipeId, "POST /api/recipes");
		} catch (err: unknown) {
			return sendServerError(res, err, "POST /api/recipes", true);
		}
	});

	const updateOwnedRecipe = async (req: Request, res: Response) => {
		const context = `${req.method} /api/recipes/:id`;
		try {
			const id = parseRouteId(req.params.id);
			if (id === null) {
				return res.status(400).json({ error: "Invalid recipe ID" });
			}
			const viewer = recipeViewer(req);
			if (!viewer) {
				return res.status(401).json({ error: "Authentication required" });
			}
			const result = await updateUserRecipe(
				prisma,
				viewer,
				builtinRecipeAllowlist,
				id,
				req.body,
				recipeWriteHooks(),
			);
			if (!result.ok) {
				return res.status(result.status).json(recipeWriteErrorBody(result));
			}
			await indexSavedRecipe(result.recipeId);
			if (result.removedPhotoFiles.length > 0) {
				await cleanupRecipePhotos(result.recipeId, result.removedPhotoFiles);
			}
			return await respondWithSavedRecipe(req, res, 200, result.recipeId, context);
		} catch (err: unknown) {
			return sendServerError(res, err, context, true);
		}
	};

	app.put("/api/recipes/:id", authenticate, recipeWriteLimiter, updateOwnedRecipe);
	app.patch("/api/recipes/:id", authenticate, recipeWriteLimiter, updateOwnedRecipe);

	app.delete(
		"/api/recipes/:id",
		authenticate,
		recipeWriteLimiter,
		async (req: Request, res: Response) => {
			try {
				const id = parseRouteId(req.params.id);
				if (id === null) {
					return res.status(400).json({ error: "Invalid recipe ID" });
				}
				const viewer = recipeViewer(req);
				if (!viewer) {
					return res.status(401).json({ error: "Authentication required" });
				}
				const result = await deleteUserRecipe(
					prisma,
					viewer,
					builtinRecipeAllowlist,
					id,
					isRecipeDeleteConfirmed(req.body, req.query.confirm),
					recipeWriteHooks(),
				);
				if (!result.ok) {
					return res.status(result.status).json(recipeWriteErrorBody(result));
				}
				await cleanupRecipePhotos(result.recipeId, result.photoFiles);
				await removeSavedRecipeFromSearch(result.recipeId);
				return res.json({ ok: true });
			} catch (err: unknown) {
				return sendServerError(res, err, "DELETE /api/recipes/:id", true);
			}
		},
	);

	app.get("/api/plans", authenticate, async (req: Request, res: Response) => {
		try {
			const plans = await prisma.plan.findMany({
				where: { ownerId: req.auth!.user.id },
				orderBy: { startsOn: "desc" },
				include: planWithItemsInclude,
			});

			return res.json(
				plans.map((plan) => serializePlan(plan, recipeViewer(req), builtinRecipeAllowlist)),
			);
		} catch (err: unknown) {
			return sendServerError(res, err, "GET /api/plans", true);
		}
	});

	app.get("/api/plans/:id", authenticate, async (req: Request, res: Response) => {
		try {
			const id = parseRouteId(req.params.id);
			if (id === null) {
				return res.status(400).json({ error: "Invalid plan ID" });
			}

			const plan = await prisma.plan.findUnique({
				where: { id },
				include: planWithItemsInclude,
			});

			if (!plan) {
				return res.status(404).json({ error: "Plan not found" });
			}

			if (plan.ownerId !== req.auth!.user.id) {
				return res.status(403).json({ error: "Forbidden" });
			}

			return res.json(
				serializePlan(
					plan,
					recipeViewer(req),
					builtinRecipeAllowlist,
					parsePlanWidePortions(req.query.portions),
				),
			);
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

			const { recipeIds, startsOn, notes, portions } = validated;
			const viewer = recipeViewer(req);

			const visibleRecipes = await prisma.recipe.findMany({
				where: {
					id: { in: recipeIds },
					AND: [visibleRecipeWhere(viewer, builtinRecipeAllowlist)],
				},
				select: { id: true },
			});
			if (visibleRecipes.length !== recipeIds.length) {
				return res.status(400).json({ error: "One or more recipeIds do not exist" });
			}

			const plan = await prisma.plan.create({
				data: {
					startsOn,
					notes,
					ownerId: req.auth!.user.id,
					items: {
						create: recipeIds.map((recipeId, i) => ({
							recipeId,
							dayIndex: i,
							portions: portions[i] ?? null,
						})),
					},
				},
				include: planWithItemsInclude,
			});

			return res.json(serializePlan(plan, viewer, builtinRecipeAllowlist));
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

	app.patch("/api/plans/:id/items/:recipeId", authenticate, async (req: Request, res: Response) => {
		try {
			const id = parseRouteId(req.params.id);
			if (id === null) {
				return res.status(400).json({ error: "Invalid plan ID" });
			}
			const recipeId = parseRouteId(req.params.recipeId);
			if (recipeId === null) {
				return res.status(400).json({ error: "Invalid recipe ID" });
			}

			if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)) {
				return res.status(400).json({ error: "Invalid request body" });
			}
			const body = req.body as Record<string, unknown>;
			if (!Object.prototype.hasOwnProperty.call(body, "portions")) {
				return res.status(400).json({ error: PLAN_ITEM_PORTIONS_ERROR });
			}
			const validated = validatePlanItemPortions(body.portions);
			if (!validated.ok) {
				return res.status(400).json({ error: validated.error });
			}

			const plan = await prisma.plan.findUnique({
				where: { id },
				select: { id: true, ownerId: true },
			});
			if (!plan) {
				return res.status(404).json({ error: "Plan not found" });
			}
			if (plan.ownerId !== req.auth!.user.id) {
				return res.status(403).json({ error: "Forbidden" });
			}

			const existing = await prisma.planItem.findUnique({
				where: { planId_recipeId: { planId: id, recipeId } },
				select: { planId: true, recipe: { select: { ownerId: true } } },
			});
			if (
				!existing ||
				!canViewRecipe(recipeViewer(req), existing.recipe, builtinRecipeAllowlist)
			) {
				return res.status(404).json({ error: "Plan item not found" });
			}

			const updated = await prisma.planItem.update({
				where: { planId_recipeId: { planId: id, recipeId } },
				data: { portions: validated.portions },
				include: {
					recipe: { select: planItemRecipeSelect },
				},
			});

			return res.json(serializePlanItem(updated));
		} catch (err: unknown) {
			return sendServerError(res, err, "PATCH /api/plans/:id/items/:recipeId", true);
		}
	});

	const loadOwnedPlan = async (
		id: number,
		userId: number,
	): Promise<
		| { ok: true; plan: { id: number; ownerId: number | null } }
		| { ok: false; status: 403 | 404; error: string }
	> => {
		const plan = await prisma.plan.findUnique({
			where: { id },
			select: { id: true, ownerId: true },
		});
		if (!plan) return { ok: false, status: 404, error: "Plan not found" };
		if (plan.ownerId !== userId) return { ok: false, status: 403, error: "Forbidden" };
		return { ok: true, plan };
	};

	const loadVisiblePlanItem = async (
		planId: number,
		recipeId: number,
		viewer: RecipeViewer | null,
	) => {
		const existing = await prisma.planItem.findUnique({
			where: { planId_recipeId: { planId, recipeId } },
			select: {
				planId: true,
				recipeId: true,
				dayIndex: true,
				portions: true,
				recipe: { select: { ownerId: true } },
			},
		});
		if (!existing || !canViewRecipe(viewer, existing.recipe, builtinRecipeAllowlist)) {
			return null;
		}
		return existing;
	};

	const findVisibleRecipeId = async (recipeId: number, viewer: RecipeViewer | null) => {
		const recipe = await prisma.recipe.findUnique({
			where: { id: recipeId },
			select: { id: true, ownerId: true },
		});
		if (!recipe || !canViewRecipe(viewer, recipe, builtinRecipeAllowlist)) {
			return null;
		}
		return recipe.id;
	};

	const respondWithPlan = async (
		req: Request,
		res: Response,
		planId: number,
		context: string,
	) => {
		const plan = await prisma.plan.findUnique({
			where: { id: planId },
			include: planWithItemsInclude,
		});
		if (!plan) {
			return res.status(404).json({ error: "Plan not found" });
		}
		return res.json(
			serializePlan(
				plan,
				recipeViewer(req),
				builtinRecipeAllowlist,
				parsePlanWidePortions(req.query.portions),
			),
		);
	};

	app.patch("/api/plans/:id", authenticate, async (req: Request, res: Response) => {
		try {
			const id = parseRouteId(req.params.id);
			if (id === null) {
				return res.status(400).json({ error: "Invalid plan ID" });
			}
			const validated = validateUpdatePlanBody(req.body);
			if (!validated.ok) {
				return res.status(400).json({ error: validated.error });
			}

			const owned = await loadOwnedPlan(id, req.auth!.user.id);
			if (!owned.ok) {
				return res.status(owned.status).json({ error: owned.error });
			}

			await prisma.plan.update({
				where: { id },
				data: {
					...(validated.startsOn !== undefined ? { startsOn: validated.startsOn } : {}),
					...(validated.notes !== undefined ? { notes: validated.notes } : {}),
				},
			});

			return await respondWithPlan(req, res, id, "PATCH /api/plans/:id");
		} catch (err: unknown) {
			return sendServerError(res, err, "PATCH /api/plans/:id", true);
		}
	});

	app.post("/api/plans/:id/items", authenticate, async (req: Request, res: Response) => {
		try {
			const id = parseRouteId(req.params.id);
			if (id === null) {
				return res.status(400).json({ error: "Invalid plan ID" });
			}
			const validated = validatePlanRecipeIdBody(req.body);
			if (!validated.ok) {
				return res.status(400).json({ error: validated.error });
			}

			const owned = await loadOwnedPlan(id, req.auth!.user.id);
			if (!owned.ok) {
				return res.status(owned.status).json({ error: owned.error });
			}

			const viewer = recipeViewer(req);
			const visibleId = await findVisibleRecipeId(validated.recipeId, viewer);
			if (visibleId === null) {
				return res.status(404).json({ error: RECIPE_NOT_FOUND_ERROR });
			}

			try {
				const outcome = await prisma.$transaction(async (tx) => {
					const existingItems = await tx.planItem.findMany({
						where: { planId: id },
						select: { recipeId: true, dayIndex: true },
					});
					if (existingItems.some((item) => item.recipeId === visibleId)) {
						return { ok: false as const, status: 409 as const, error: PLAN_DUPLICATE_RECIPE_ERROR };
					}
					if (existingItems.length >= MAX_PLAN_RECIPES) {
						return { ok: false as const, status: 400 as const, error: PLAN_RECIPE_LIMIT_ERROR };
					}

					const maxDay = existingItems.reduce(
						(max, item) => (item.dayIndex != null && item.dayIndex > max ? item.dayIndex : max),
						-1,
					);

					await tx.planItem.create({
						data: {
							planId: id,
							recipeId: visibleId,
							dayIndex: maxDay + 1,
							portions: null,
						},
					});
					return { ok: true as const };
				});
				if (!outcome.ok) {
					return res.status(outcome.status).json({ error: outcome.error });
				}
			} catch (createErr: unknown) {
				const code =
					typeof createErr === "object" && createErr !== null && "code" in createErr
						? (createErr as { code?: unknown }).code
						: undefined;
				if (code === "P2002") {
					return res.status(409).json({ error: PLAN_DUPLICATE_RECIPE_ERROR });
				}
				throw createErr;
			}

			return await respondWithPlan(req, res, id, "POST /api/plans/:id/items");
		} catch (err: unknown) {
			return sendServerError(res, err, "POST /api/plans/:id/items", true);
		}
	});

	app.delete("/api/plans/:id/items/:recipeId", authenticate, async (req: Request, res: Response) => {
		try {
			const id = parseRouteId(req.params.id);
			if (id === null) {
				return res.status(400).json({ error: "Invalid plan ID" });
			}
			const recipeId = parseRouteId(req.params.recipeId);
			if (recipeId === null) {
				return res.status(400).json({ error: "Invalid recipe ID" });
			}

			const owned = await loadOwnedPlan(id, req.auth!.user.id);
			if (!owned.ok) {
				return res.status(owned.status).json({ error: owned.error });
			}

			const existing = await loadVisiblePlanItem(id, recipeId, recipeViewer(req));
			if (!existing) {
				return res.status(404).json({ error: PLAN_ITEM_NOT_FOUND_ERROR });
			}

			try {
				const outcome = await prisma.$transaction(async (tx) => {
					const current = await tx.planItem.findUnique({
						where: { planId_recipeId: { planId: id, recipeId } },
						select: { recipeId: true },
					});
					if (!current) {
						return { ok: false as const, status: 404 as const, error: PLAN_ITEM_NOT_FOUND_ERROR };
					}

					const itemCount = await tx.planItem.count({ where: { planId: id } });
					if (itemCount <= 1) {
						return { ok: false as const, status: 400 as const, error: PLAN_LAST_RECIPE_ERROR };
					}

					await tx.planItem.delete({
						where: { planId_recipeId: { planId: id, recipeId } },
					});
					return { ok: true as const };
				});
				if (!outcome.ok) {
					return res.status(outcome.status).json({ error: outcome.error });
				}
			} catch (deleteErr: unknown) {
				const code =
					typeof deleteErr === "object" && deleteErr !== null && "code" in deleteErr
						? (deleteErr as { code?: unknown }).code
						: undefined;
				if (code === "P2025") {
					return res.status(404).json({ error: PLAN_ITEM_NOT_FOUND_ERROR });
				}
				throw deleteErr;
			}

			return await respondWithPlan(req, res, id, "DELETE /api/plans/:id/items/:recipeId");
		} catch (err: unknown) {
			return sendServerError(res, err, "DELETE /api/plans/:id/items/:recipeId", true);
		}
	});

	app.post(
		"/api/plans/:id/items/:recipeId/swap",
		authenticate,
		async (req: Request, res: Response) => {
			try {
				const id = parseRouteId(req.params.id);
				if (id === null) {
					return res.status(400).json({ error: "Invalid plan ID" });
				}
				const recipeId = parseRouteId(req.params.recipeId);
				if (recipeId === null) {
					return res.status(400).json({ error: "Invalid recipe ID" });
				}
				const validated = validatePlanRecipeIdBody(req.body);
				if (!validated.ok) {
					return res.status(400).json({ error: validated.error });
				}

				const owned = await loadOwnedPlan(id, req.auth!.user.id);
				if (!owned.ok) {
					return res.status(owned.status).json({ error: owned.error });
				}

				const viewer = recipeViewer(req);
				const existing = await loadVisiblePlanItem(id, recipeId, viewer);
				if (!existing) {
					return res.status(404).json({ error: PLAN_ITEM_NOT_FOUND_ERROR });
				}

				if (validated.recipeId === recipeId) {
					return res.status(409).json({ error: PLAN_DUPLICATE_RECIPE_ERROR });
				}

				const replacementId = await findVisibleRecipeId(validated.recipeId, viewer);
				if (replacementId === null) {
					return res.status(404).json({ error: RECIPE_NOT_FOUND_ERROR });
				}

				const duplicate = await prisma.planItem.findUnique({
					where: { planId_recipeId: { planId: id, recipeId: replacementId } },
					select: { recipeId: true },
				});
				if (duplicate) {
					return res.status(409).json({ error: PLAN_DUPLICATE_RECIPE_ERROR });
				}

				try {
					await prisma.$transaction(async (tx) => {
						const current = await tx.planItem.findUnique({
							where: { planId_recipeId: { planId: id, recipeId } },
							select: { dayIndex: true },
						});
						if (!current) {
							throw Object.assign(new Error(PLAN_ITEM_NOT_FOUND_ERROR), { status: 404 });
						}
						await tx.planItem.delete({
							where: { planId_recipeId: { planId: id, recipeId } },
						});
						await tx.planItem.create({
							data: {
								planId: id,
								recipeId: replacementId,
								dayIndex: current.dayIndex,
								portions: null,
							},
						});
					});
				} catch (swapErr: unknown) {
					const code =
						typeof swapErr === "object" && swapErr !== null && "code" in swapErr
							? (swapErr as { code?: unknown }).code
							: undefined;
					if (code === "P2002") {
						return res.status(409).json({ error: PLAN_DUPLICATE_RECIPE_ERROR });
					}
					const status =
						typeof swapErr === "object" && swapErr !== null && "status" in swapErr
							? Number((swapErr as { status?: unknown }).status)
							: undefined;
					if (status === 404) {
						return res.status(404).json({ error: PLAN_ITEM_NOT_FOUND_ERROR });
					}
					throw swapErr;
				}

				return await respondWithPlan(req, res, id, "POST /api/plans/:id/items/:recipeId/swap");
			} catch (err: unknown) {
				return sendServerError(res, err, "POST /api/plans/:id/items/:recipeId/swap", true);
			}
		},
	);

	app.delete("/api/plans/:id", authenticate, async (req: Request, res: Response) => {
		try {
			const id = parseRouteId(req.params.id);
			if (id === null) {
				return res.status(400).json({ error: "Invalid plan ID" });
			}

			const existing = await prisma.plan.findUnique({ where: { id } });
			if (!existing) {
				return res.status(404).json({ error: "Plan not found" });
			}
			if (existing.ownerId !== req.auth!.user.id) {
				return res.status(403).json({ error: "Forbidden" });
			}

			const deletedPlan = await prisma.$transaction(async (tx) => {
				await tx.planExtraItem.deleteMany({ where: { planId: id } });
				return tx.plan.delete({
					where: { id },
				});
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
			const id = parseRouteId(req.params.id);
			if (id === null) {
				return res.status(400).json({ error: "Invalid plan ID" });
			}

			const planWidePortions = parsePlanWidePortions(req.query.portions);

			const plan = await prisma.plan.findUnique({
				where: { id },
				include: {
					items: {
						include: {
							recipe: {
								include: {
									items: { include: { ingredient: true } },
									userItems: { include: { userIngredient: true } },
								},
							},
						},
					},
					extras: {
						orderBy: { createdAt: "asc" },
						select: { id: true, name: true, qtyText: true },
					},
				},
			});

			if (!plan) {
				return res.status(404).json({ error: "Plan not found" });
			}

			if (plan.ownerId !== req.auth!.user.id) {
				return res.status(403).json({ error: "Forbidden" });
			}

			const visibleItems = plan.items.filter((item) =>
				canViewRecipe(recipeViewer(req), item.recipe, builtinRecipeAllowlist),
			);
			return res.json({
				items: aggregateShoppingList(visibleItems, planWidePortions),
				extras: plan.extras.map(serializePlanExtra),
			});
		} catch (err: unknown) {
			return sendServerError(res, err, "GET /api/plans/:id/shopping-list", true);
		}
	});

	app.post(
		"/api/plans/:id/extras",
		authenticate,
		planExtraLimiter,
		async (req: Request, res: Response) => {
			try {
				const id = parseRouteId(req.params.id);
				if (id === null) {
					return res.status(400).json({ error: "Invalid plan ID" });
				}

				const owned = await loadOwnedPlan(id, req.auth!.user.id);
				if (!owned.ok) {
					return res.status(owned.status).json({ error: owned.error });
				}

				const validated = validatePlanExtraBody(req.body);
				if (!validated.ok) {
					return res.status(400).json({ error: validated.error });
				}

				try {
					const outcome = await prisma.$transaction(async (tx) => {
						const extraCount = await tx.planExtraItem.count({ where: { planId: id } });
						if (extraCount >= MAX_PLAN_EXTRAS) {
							return { ok: false as const, status: 400 as const, error: EXTRA_LIMIT_ERROR };
						}

						const created = await tx.planExtraItem.create({
							data: {
								planId: id,
								name: validated.extra.name,
								nameKey: validated.extra.nameKey,
								qtyText: validated.extra.qtyText,
							},
							select: { id: true, name: true, qtyText: true },
						});
						return { ok: true as const, extra: created };
					});
					if (!outcome.ok) {
						return res.status(outcome.status).json({ error: outcome.error });
					}
					return res.status(201).json({ extra: serializePlanExtra(outcome.extra) });
				} catch (createErr: unknown) {
					const code =
						typeof createErr === "object" && createErr !== null && "code" in createErr
							? (createErr as { code?: unknown }).code
							: undefined;
					if (code === "P2002") {
						return res.status(409).json({ error: EXTRA_DUPLICATE_ERROR });
					}
					throw createErr;
				}
			} catch (err: unknown) {
				return sendServerError(res, err, "POST /api/plans/:id/extras", true);
			}
		},
	);

	app.delete(
		"/api/plans/:id/extras/:extraId",
		authenticate,
		planExtraLimiter,
		async (req: Request, res: Response) => {
			try {
				const id = parseRouteId(req.params.id);
				if (id === null) {
					return res.status(400).json({ error: "Invalid plan ID" });
				}
				const extraId = parseRouteId(req.params.extraId);
				if (extraId === null) {
					return res.status(400).json({ error: "Invalid extra ID" });
				}

				const owned = await loadOwnedPlan(id, req.auth!.user.id);
				if (!owned.ok) {
					return res.status(owned.status).json({ error: owned.error });
				}

				const existing = await prisma.planExtraItem.findUnique({
					where: { id: extraId },
					select: { id: true, planId: true },
				});
				if (!existing || existing.planId !== id) {
					return res.status(404).json({ error: EXTRA_NOT_FOUND_ERROR });
				}

				try {
					await prisma.planExtraItem.delete({ where: { id: extraId } });
				} catch (deleteErr: unknown) {
					const code =
						typeof deleteErr === "object" && deleteErr !== null && "code" in deleteErr
							? (deleteErr as { code?: unknown }).code
							: undefined;
					if (code === "P2025") {
						return res.status(404).json({ error: EXTRA_NOT_FOUND_ERROR });
					}
					throw deleteErr;
				}

				return res.json({ ok: true, id: extraId });
			} catch (err: unknown) {
				return sendServerError(res, err, "DELETE /api/plans/:id/extras/:extraId", true);
			}
		},
	);

	// ----- Favourites Routes -----
	app.get("/api/favourites", authenticate, async (req: Request, res: Response) => {
		try {
			const favourites = await prisma.favourite.findMany({
				where: { userId: req.auth!.user.id },
				orderBy: { createdAt: "desc" },
				include: {
					recipe: {
						select: {
							id: true,
							ownerId: true,
							title: true,
							imageUrl: true,
							cookMinutes: true,
						},
					},
				},
			});

			return res.json(
				favourites
					.filter((fav) =>
						canViewRecipe(recipeViewer(req), fav.recipe, builtinRecipeAllowlist),
					)
					.map((fav) => ({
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
			const recipeId = parseRouteId(req.params.recipeId);
			if (recipeId === null) {
				return res.status(400).json({ error: "Invalid recipe ID" });
			}

			const recipe = await prisma.recipe.findUnique({
				where: { id: recipeId },
				select: { ownerId: true },
			});
			if (!recipe || !canViewRecipe(recipeViewer(req), recipe, builtinRecipeAllowlist)) {
				return res.json({ favourited: false });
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
			const recipeId = parsePositiveInt(req.body?.recipeId);
			if (recipeId === null) {
				return res.status(400).json({ error: "recipeId is required (number)" });
			}

			const recipe = await prisma.recipe.findUnique({
				where: { id: recipeId },
				select: { id: true, ownerId: true },
			});
			if (!recipe || !canViewRecipe(recipeViewer(req), recipe, builtinRecipeAllowlist)) {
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
			const recipeId = parseRouteId(req.params.recipeId);
			if (recipeId === null) {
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

	// ----- Product Choice Routes -----
	app.get("/api/product-choices", authenticate, async (req: Request, res: Response) => {
		try {
			const rawRetailer = req.query.retailer;
			let retailerSlug: RetailerSlug | null = null;
			if (rawRetailer !== undefined && rawRetailer !== "") {
				if (typeof rawRetailer !== "string" || !isValidRetailerSlug(rawRetailer)) {
					return res.status(400).json({ error: "Unsupported retailer" });
				}
				retailerSlug = rawRetailer;
			}

			const parsedIds = parseIngredientIdsQuery(req.query.ingredientIds);
			if (!parsedIds.ok) {
				return res.status(400).json({ error: parsedIds.error });
			}

			const rows = await prisma.userProductChoice.findMany({
				where: {
					userId: req.auth!.user.id,
					retailerProductId: { not: null },
					...(retailerSlug ? { retailer: { slug: retailerSlug } } : {}),
					...(parsedIds.ids ? { ingredientId: { in: parsedIds.ids } } : {}),
				},
				include: {
					retailer: { select: { slug: true, name: true } },
					retailerProduct: {
						select: { id: true, productId: true, name: true, productUrl: true },
					},
				},
				orderBy: { updatedAt: "desc" },
			});

			const choices = rows
				.map(formatProductChoice)
				.filter((choice): choice is NonNullable<typeof choice> => choice !== null);

			return res.json({ choices });
		} catch (err: unknown) {
			return sendServerError(res, err, "GET /api/product-choices", true);
		}
	});

	app.get(
		"/api/product-choices/:ingredientId/:retailerSlug",
		authenticate,
		async (req: Request, res: Response) => {
			try {
				const ingredientId = parsePositiveInt(req.params.ingredientId);
				if (ingredientId === null) {
					return res.status(400).json({ error: "Invalid ingredient ID" });
				}

				const retailerSlug = req.params.retailerSlug;
				if (typeof retailerSlug !== "string" || !isValidRetailerSlug(retailerSlug)) {
					return res.status(400).json({ error: "Unsupported retailer" });
				}

				const retailer = await prisma.retailer.findUnique({
					where: { slug: retailerSlug },
					select: { id: true },
				});
				if (!retailer) {
					return res.status(404).json({ error: "Retailer not found" });
				}

				const row = await prisma.userProductChoice.findUnique({
					where: {
						userId_ingredientId_retailerId: {
							userId: req.auth!.user.id,
							ingredientId,
							retailerId: retailer.id,
						},
					},
					include: {
						retailer: { select: { slug: true, name: true } },
						retailerProduct: {
							select: { id: true, productId: true, name: true, productUrl: true },
						},
					},
				});

				return res.json({ choice: row ? formatProductChoice(row) : null });
			} catch (err: unknown) {
				return sendServerError(
					res,
					err,
					"GET /api/product-choices/:ingredientId/:retailerSlug",
					true,
				);
			}
		},
	);

	app.put(
		"/api/product-choices",
		productChoiceLimiter,
		authenticate,
		async (req: Request, res: Response) => {
			try {
				if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)) {
					return res.status(400).json({ error: "Invalid request body" });
				}

				const body = req.body as Record<string, unknown>;
				const ingredientId = parsePositiveInt(body.ingredientId);
				if (ingredientId === null) {
					return res
						.status(400)
						.json({ error: "ingredientId must be a positive integer" });
				}

				const retailerSlug = body.retailerSlug;
				if (typeof retailerSlug !== "string" || !isValidRetailerSlug(retailerSlug)) {
					return res.status(400).json({ error: "Unsupported retailer" });
				}

				const parsedUrl = parseRetailerProductUrl(retailerSlug, body.productUrl);
				if (!parsedUrl.ok) {
					return res.status(400).json({ error: parsedUrl.error });
				}

				const labelResult = validateOptionalLabel(body.label);
				if (!labelResult.ok) {
					return res.status(400).json({ error: labelResult.error });
				}

				const [ingredient, retailer] = await Promise.all([
					prisma.ingredient.findUnique({
						where: { id: ingredientId },
						select: { id: true },
					}),
					prisma.retailer.findUnique({
						where: { slug: retailerSlug },
						select: { id: true },
					}),
				]);

				if (!ingredient) {
					return res.status(404).json({ error: "Ingredient not found" });
				}
				if (!retailer) {
					return res.status(404).json({ error: "Retailer not found" });
				}

				const product = await prisma.retailerProduct.upsert({
					where: {
						retailerId_productId: {
							retailerId: retailer.id,
							productId: parsedUrl.product.productId,
						},
					},
					update: {
						productUrl: parsedUrl.product.canonicalUrl,
					},
					create: {
						retailerId: retailer.id,
						productId: parsedUrl.product.productId,
						name: parsedUrl.product.derivedName,
						productUrl: parsedUrl.product.canonicalUrl,
					},
				});

				const choice = await prisma.userProductChoice.upsert({
					where: {
						userId_ingredientId_retailerId: {
							userId: req.auth!.user.id,
							ingredientId,
							retailerId: retailer.id,
						},
					},
					update: {
						retailerProductId: product.id,
						label: labelResult.label,
					},
					create: {
						userId: req.auth!.user.id,
						ingredientId,
						retailerId: retailer.id,
						retailerProductId: product.id,
						label: labelResult.label,
					},
					include: {
						retailer: { select: { slug: true, name: true } },
						retailerProduct: {
							select: { id: true, productId: true, name: true, productUrl: true },
						},
					},
				});

				return res.json({ choice: formatProductChoice(choice) });
			} catch (err: unknown) {
				return sendServerError(res, err, "PUT /api/product-choices", true);
			}
		},
	);

	app.delete(
		"/api/product-choices/:ingredientId/:retailerSlug",
		productChoiceLimiter,
		authenticate,
		async (req: Request, res: Response) => {
			try {
				const ingredientId = parsePositiveInt(req.params.ingredientId);
				if (ingredientId === null) {
					return res.status(400).json({ error: "Invalid ingredient ID" });
				}

				const retailerSlug = req.params.retailerSlug;
				if (typeof retailerSlug !== "string" || !isValidRetailerSlug(retailerSlug)) {
					return res.status(400).json({ error: "Unsupported retailer" });
				}

				const retailer = await prisma.retailer.findUnique({
					where: { slug: retailerSlug },
					select: { id: true },
				});
				if (!retailer) {
					return res.status(404).json({ error: "Retailer not found" });
				}

				const existing = await prisma.userProductChoice.findUnique({
					where: {
						userId_ingredientId_retailerId: {
							userId: req.auth!.user.id,
							ingredientId,
							retailerId: retailer.id,
						},
					},
					select: { userId: true },
				});

				if (!existing) {
					return res.status(404).json({ error: "Product choice not found" });
				}

				await prisma.userProductChoice.delete({
					where: {
						userId_ingredientId_retailerId: {
							userId: req.auth!.user.id,
							ingredientId,
							retailerId: retailer.id,
						},
					},
				});

				return res.json({ ok: true, ingredientId, retailerSlug });
			} catch (err: unknown) {
				return sendServerError(
					res,
					err,
					"DELETE /api/product-choices/:ingredientId/:retailerSlug",
					true,
				);
			}
		},
	);

	// Catalogue rows plus the caller's own private ingredients. Read-only.
	app.get(
		"/api/ingredients/search",
		authenticate,
		ingredientSearchLimiter,
		async (req: Request, res: Response) => {
			try {
				const validated = validateIngredientSearchQuery(req.query.q);
				if (!validated.ok) {
					return res.status(400).json({ error: validated.error });
				}
				const results = await searchIngredientsForUser(
					prisma,
					req.auth!.user.id,
					validated.query,
				);
				return res.json({ results });
			} catch (err: unknown) {
				return sendServerError(res, err, "GET /api/ingredients/search", true);
			}
		},
	);

	// Read-only: parses free-text lines and matches the shared catalogue. No writes.
	app.post(
		"/api/ingredients/parse",
		ingredientParseLimiter,
		authenticate,
		async (req: Request, res: Response) => {
			try {
				const validated = validateIngredientParseBody(req.body);
				if (!validated.ok) {
					return res.status(400).json({ error: validated.error });
				}

				const catalogue = await prisma.ingredient.findMany({
					select: { id: true, name: true },
					orderBy: { id: "asc" },
				});
				return res.json({ results: parseIngredientLines(validated.lines, catalogue) });
			} catch (err: unknown) {
				return sendServerError(res, err, "POST /api/ingredients/parse", true);
			}
		},
	);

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

			const clientIp = resolveClientIp(req, { proxySharedSecret, trustProxy });
			const token = await createSessionToken(prisma, user.id, req, clientIp);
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

	app.delete("/api/account", authenticate, async (req: Request, res: Response) => {
		try {
			const confirmation = parseAccountDeletionConfirmation(req.body);
			if (!confirmation.ok) {
				return res.status(400).json({ error: confirmation.error });
			}

			const deletion = options.accountDeletion;
			const result = await deleteUserAccount(
				prisma,
				req.auth!.user.id,
				deletion?.beforeCommit ? { beforeCommit: deletion.beforeCommit } : {},
			);

			clearSessionCookie(res);

			// Photo files and search documents are removed only after the
			// transaction commits. A failure here cannot put the account back.
			try {
				await (deletion?.deleteUserPhotoFiles ??
					((photoFiles) => deleteUserPhotoFiles(photoFiles, photoStorage)))(result.photoFiles);
				await deleteOwnedPhotoPrefix(result.userId, photoStorage);
			} catch (photoErr: unknown) {
				console.error("[DELETE /api/account] Failed to delete photo files", photoErr);
			}
			try {
				await (deletion?.removeRecipesFromSearch ?? removeRecipesFromSearchIndex)(
					result.recipeIds,
				);
			} catch (searchErr: unknown) {
				console.error(
					"[DELETE /api/account] Failed to remove recipes from search",
					searchErr,
				);
			}

			return res.json({ ok: true });
		} catch (err: unknown) {
			return sendServerError(res, err, "DELETE /api/account");
		}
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
