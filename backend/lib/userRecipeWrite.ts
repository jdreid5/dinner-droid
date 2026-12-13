/**
 * Create, replace, and delete recipes owned by the signed-in user.
 *
 * Ingredient lines are parsed and matched against the existing catalogue.
 * A line with no confident match is returned to the caller and is not stored.
 * RecipeIngredient.ingredientId is required, and there is no free-text
 * ingredient column that can stand without a catalogue row, so unmatched
 * lines cannot be saved. This module does not insert Ingredient rows.
 */

import { Prisma, type PrismaClient } from "../generated/prisma/client";
import { collectRecipePhotoFiles, deleteRecipeRows } from "./deleteRecipeRows";
import type { UserPhotoFileRef } from "./deleteUserPhotos";
import type { CatalogueIngredient } from "./ingredientMatcher";
import {
	MAX_INGREDIENT_PARSE_LINE_LENGTH,
	MAX_INGREDIENT_PARSE_LINES,
	parseIngredientLines,
} from "./ingredientParse";
import type { IngredientQuantity, ParsedIngredientLine } from "./ingredientParser";
import {
	canViewRecipe,
	isRecipeOwner,
	type RecipeViewer,
} from "./recipeVisibility";

export const USER_RECIPE_CAP = 200;

export const USER_RECIPE_CAP_ERROR =
	"Recipe limit reached. Each account can have at most 200 recipes.";

export const RECIPE_NOT_FOUND_ERROR = "Recipe not found";

export const RECIPE_OWNER_ONLY_ERROR = "Only the recipe owner can change this recipe.";

export const RECIPE_IN_PLANS_ERROR =
	"This recipe is in one or more of your plans. Confirm deletion to remove it from those plans and delete the recipe.";

export const UNMATCHED_INGREDIENTS_ERROR =
	"Some ingredient lines could not be matched to the catalogue. Nothing was saved.";

export const USER_RECIPE_LIMITS = {
	maxTitleLength: 200,
	maxUrlLength: 2048,
	maxTags: 30,
	maxTagLength: 50,
	maxSteps: 50,
	maxStepBodyLength: 2000,
	maxStepNumber: 500,
	maxServings: 100,
	maxCookMinutes: 10080,
	maxIngredientQty: 100000,
	maxUnitLength: 30,
	maxAltTextLength: 4000,
} as const;

export type UnmatchedIngredientLine = {
	index: number;
	line: string;
	name: string;
};

export type ValidatedUserRecipe = {
	title: string;
	servings: number;
	cookMinutes: number;
	imageUrl: string | null;
	steps: { n: number; body: string }[];
	ingredientLines: string[];
	tags: string[];
};

export type ResolvedRecipeIngredient = {
	ingredientId: number;
	qty: number | null;
	unit: string | null;
	altText: string | null;
};

export type AffectedPlan = {
	id: number;
	name: string;
};

export type UserRecipeWriteHooks = {
	beforeCommit?: () => Promise<void> | void;
};

export type UserRecipeWriteFailure = {
	ok: false;
	status: 400 | 403 | 404 | 409;
	error: string;
	unmatched?: UnmatchedIngredientLine[];
	plans?: AffectedPlan[];
};

export type UserRecipeSaveResult =
	| {
			ok: true;
			recipeId: number;
			removedPhotoFiles: UserPhotoFileRef[];
	  }
	| UserRecipeWriteFailure;

export type UserRecipeDeleteResult =
	| {
			ok: true;
			recipeId: number;
			photoFiles: UserPhotoFileRef[];
	  }
	| UserRecipeWriteFailure;

type ValidationResult<T> = { ok: true; data: T } | { ok: false; error: string };

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validateHttpUrl(
	value: unknown,
): { ok: true; value: string | null } | { ok: false; error: string } {
	if (value === undefined || value === null) {
		return { ok: true, value: null };
	}
	if (typeof value !== "string") {
		return { ok: false, error: "imageUrl must be a string" };
	}
	if (/[\u0000-\u001F\u007F]/.test(value)) {
		return { ok: false, error: "imageUrl must be a valid http or https URL" };
	}
	const trimmed = value.trim();
	if (trimmed.length === 0 || trimmed.length > USER_RECIPE_LIMITS.maxUrlLength) {
		return {
			ok: false,
			error: `imageUrl must be a valid http or https URL (max ${USER_RECIPE_LIMITS.maxUrlLength} characters)`,
		};
	}
	try {
		const parsed = new URL(trimmed);
		if (
			(parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
			parsed.hostname.length === 0 ||
			parsed.username !== "" ||
			parsed.password !== ""
		) {
			return { ok: false, error: "imageUrl must be a valid http or https URL" };
		}
		return { ok: true, value: trimmed };
	} catch {
		return { ok: false, error: "imageUrl must be a valid http or https URL" };
	}
}

function validateRequiredInt(
	value: unknown,
	fieldName: string,
	min: number,
	max: number,
): { ok: true; value: number } | { ok: false; error: string } {
	if (
		typeof value !== "number" ||
		!Number.isSafeInteger(value) ||
		value < min ||
		value > max
	) {
		return {
			ok: false,
			error: `${fieldName} must be an integer between ${min} and ${max}`,
		};
	}
	return { ok: true, value };
}

export function validateUserRecipeBody(body: unknown): ValidationResult<ValidatedUserRecipe> {
	if (!isPlainObject(body)) {
		return { ok: false, error: "Request body must be a JSON object" };
	}

	if (typeof body.title !== "string" || body.title.trim().length === 0) {
		return { ok: false, error: "title is required (non-empty string)" };
	}
	const title = body.title.trim();
	if (title.length > USER_RECIPE_LIMITS.maxTitleLength) {
		return {
			ok: false,
			error: `title must be at most ${USER_RECIPE_LIMITS.maxTitleLength} characters`,
		};
	}

	const servingsRes = validateRequiredInt(
		body.servings,
		"servings",
		1,
		USER_RECIPE_LIMITS.maxServings,
	);
	if (!servingsRes.ok) return servingsRes;

	const cookRes = validateRequiredInt(
		body.cookMinutes,
		"cookMinutes",
		0,
		USER_RECIPE_LIMITS.maxCookMinutes,
	);
	if (!cookRes.ok) return cookRes;

	const imageRes = validateHttpUrl(body.imageUrl);
	if (!imageRes.ok) return imageRes;

	if (!Array.isArray(body.steps)) {
		return { ok: false, error: "steps must be an array" };
	}
	if (body.steps.length === 0) {
		return { ok: false, error: "steps must contain at least 1 item" };
	}
	if (body.steps.length > USER_RECIPE_LIMITS.maxSteps) {
		return {
			ok: false,
			error: `steps must contain at most ${USER_RECIPE_LIMITS.maxSteps} items`,
		};
	}

	const steps: { n: number; body: string }[] = [];
	const seenStepNumbers = new Set<number>();
	for (const [idx, rawStep] of body.steps.entries()) {
		if (!isPlainObject(rawStep)) {
			return { ok: false, error: `steps[${idx}] must be an object` };
		}
		if (
			typeof rawStep.n !== "number" ||
			!Number.isSafeInteger(rawStep.n) ||
			rawStep.n < 1 ||
			rawStep.n > USER_RECIPE_LIMITS.maxStepNumber
		) {
			return {
				ok: false,
				error: `steps[${idx}].n must be an integer between 1 and ${USER_RECIPE_LIMITS.maxStepNumber}`,
			};
		}
		if (seenStepNumbers.has(rawStep.n)) {
			return {
				ok: false,
				error: `steps[${idx}].n duplicates step number ${rawStep.n}`,
			};
		}
		seenStepNumbers.add(rawStep.n);

		if (typeof rawStep.body !== "string" || rawStep.body.trim().length === 0) {
			return {
				ok: false,
				error: `steps[${idx}].body is required (non-empty string)`,
			};
		}
		const stepBody = rawStep.body.trim();
		if (stepBody.length > USER_RECIPE_LIMITS.maxStepBodyLength) {
			return {
				ok: false,
				error: `steps[${idx}].body must be at most ${USER_RECIPE_LIMITS.maxStepBodyLength} characters`,
			};
		}
		steps.push({ n: rawStep.n, body: stepBody });
	}

	if (!Array.isArray(body.ingredients)) {
		return { ok: false, error: "ingredients must be an array of strings" };
	}
	if (body.ingredients.length === 0) {
		return { ok: false, error: "ingredients must contain at least 1 item" };
	}
	if (body.ingredients.length > MAX_INGREDIENT_PARSE_LINES) {
		return {
			ok: false,
			error: `ingredients cannot exceed ${MAX_INGREDIENT_PARSE_LINES} items`,
		};
	}
	const ingredientLines: string[] = [];
	for (const [idx, line] of body.ingredients.entries()) {
		if (typeof line !== "string") {
			return { ok: false, error: `ingredients[${idx}] must be a string` };
		}
		if (line.length > MAX_INGREDIENT_PARSE_LINE_LENGTH) {
			return {
				ok: false,
				error: `ingredients[${idx}] must be at most ${MAX_INGREDIENT_PARSE_LINE_LENGTH} characters`,
			};
		}
		ingredientLines.push(line);
	}

	if (!Array.isArray(body.tags)) {
		return { ok: false, error: "tags must be an array of strings" };
	}
	if (body.tags.length > USER_RECIPE_LIMITS.maxTags) {
		return {
			ok: false,
			error: `tags must contain at most ${USER_RECIPE_LIMITS.maxTags} items`,
		};
	}
	const tags: string[] = [];
	const seenTags = new Set<string>();
	for (const [idx, rawTag] of body.tags.entries()) {
		if (typeof rawTag !== "string") {
			return { ok: false, error: `tags[${idx}] must be a string` };
		}
		const normalized = rawTag.trim().toLowerCase();
		if (normalized.length === 0) {
			return { ok: false, error: `tags[${idx}] must not be empty` };
		}
		if (normalized.length > USER_RECIPE_LIMITS.maxTagLength) {
			return {
				ok: false,
				error: `tags[${idx}] must be at most ${USER_RECIPE_LIMITS.maxTagLength} characters`,
			};
		}
		if (seenTags.has(normalized)) continue;
		seenTags.add(normalized);
		tags.push(normalized);
	}

	return {
		ok: true,
		data: {
			title,
			servings: servingsRes.value,
			cookMinutes: cookRes.value,
			imageUrl: imageRes.value,
			steps,
			ingredientLines,
			tags,
		},
	};
}

type PreparedLine = {
	index: number;
	ingredientId: number;
	matchedName: string;
	qty: number | null;
	unit: string | null;
	altText: string;
};

function quantityForLine(
	parsed: ParsedIngredientLine,
): { ok: true; qty: number | null; unit: string | null } | { ok: false; error: string } {
	const quantity: IngredientQuantity | null = parsed.quantity;
	// A min/max range does not fit RecipeIngredient.qty (a single float).
	// Keep the original line in altText and leave qty/unit empty.
	if (quantity !== null && typeof quantity !== "number") {
		return { ok: true, qty: null, unit: null };
	}
	if (typeof quantity === "number") {
		if (
			!Number.isFinite(quantity) ||
			quantity < 0 ||
			quantity > USER_RECIPE_LIMITS.maxIngredientQty
		) {
			return {
				ok: false,
				error: `ingredient quantity must be a finite number between 0 and ${USER_RECIPE_LIMITS.maxIngredientQty}`,
			};
		}
	}
	const unit = parsed.unit;
	if (unit !== null && unit.length > USER_RECIPE_LIMITS.maxUnitLength) {
		return {
			ok: false,
			error: `ingredient unit must be at most ${USER_RECIPE_LIMITS.maxUnitLength} characters`,
		};
	}
	return { ok: true, qty: quantity, unit };
}

function joinAltText(prev: string | null, next: string): string {
	const combined = prev ? `${prev}; ${next}` : next;
	if (combined.length <= USER_RECIPE_LIMITS.maxAltTextLength) return combined;
	return combined.slice(0, USER_RECIPE_LIMITS.maxAltTextLength);
}

function mergePreparedLines(
	lines: readonly PreparedLine[],
): { ok: true; ingredients: ResolvedRecipeIngredient[] } | { ok: false; error: string } {
	const byId = new Map<number, ResolvedRecipeIngredient & { name: string }>();
	const order: number[] = [];

	for (const line of lines) {
		const prev = byId.get(line.ingredientId);
		if (!prev) {
			order.push(line.ingredientId);
			byId.set(line.ingredientId, {
				ingredientId: line.ingredientId,
				name: line.matchedName,
				qty: line.qty,
				unit: line.unit,
				altText: line.altText,
			});
			continue;
		}

		// Null units are equal: "2 onions" and "1 onion" are both count-based.
		// A numbered quantity and a different unit, or a range with no quantity,
		// still cannot be added and fall through below.
		if (prev.unit === line.unit && prev.qty != null && line.qty != null) {
			const qty = prev.qty + line.qty;
			if (qty > USER_RECIPE_LIMITS.maxIngredientQty) {
				return {
					ok: false,
					error: `combined quantity for ${prev.name} must be at most ${USER_RECIPE_LIMITS.maxIngredientQty}`,
				};
			}
			prev.qty = qty;
			prev.altText = joinAltText(prev.altText, line.altText);
			continue;
		}

		prev.qty = null;
		prev.unit = null;
		prev.altText = joinAltText(prev.altText, line.altText);
	}

	return {
		ok: true,
		ingredients: order.map((id) => {
			const group = byId.get(id);
			if (!group) {
				throw new Error("merged ingredient group missing");
			}
			return {
				ingredientId: group.ingredientId,
				qty: group.qty,
				unit: group.unit,
				altText: group.altText,
			};
		}),
	};
}

/**
 * Turn ingredient lines into RecipeIngredient payloads.
 * Any line the matcher does not accept (including ambiguous names) is listed
 * in `unmatched` and nothing is considered saved.
 */
export function resolveIngredientLines(
	lines: readonly string[],
	catalogue: readonly CatalogueIngredient[],
):
	| { ok: true; ingredients: ResolvedRecipeIngredient[] }
	| { ok: false; error: string; unmatched?: UnmatchedIngredientLine[] } {
	const parsed = parseIngredientLines(lines, catalogue);
	const unmatched: UnmatchedIngredientLine[] = [];
	const prepared: PreparedLine[] = [];
	let quantityError: string | null = null;

	for (let index = 0; index < parsed.length; index++) {
		const result = parsed[index];
		const line = lines[index] ?? "";
		if (!result || result.match.ingredientId === null || result.match.matchType === "none") {
			unmatched.push({
				index,
				line,
				name: result?.parsed.name ?? "",
			});
			continue;
		}

		const qty = quantityForLine(result.parsed);
		if (!qty.ok) {
			quantityError ??= `ingredients[${index}] ${qty.error}`;
			continue;
		}

		prepared.push({
			index,
			ingredientId: result.match.ingredientId,
			matchedName: result.match.matchedName ?? result.parsed.name,
			qty: qty.qty,
			unit: qty.unit,
			altText: line,
		});
	}

	if (unmatched.length > 0) {
		return { ok: false, error: UNMATCHED_INGREDIENTS_ERROR, unmatched };
	}
	if (quantityError) {
		return { ok: false, error: quantityError };
	}
	return mergePreparedLines(prepared);
}

export function planConfirmationName(plan: { notes: string | null; startsOn: Date }): string {
	const notes = plan.notes?.trim() ?? "";
	if (notes.length > 0) return notes;
	return `Plan starting ${plan.startsOn.toISOString().slice(0, 10)}`;
}

/** True only for `{"confirm": true}` or `?confirm=true`. */
export function isRecipeDeleteConfirmed(body: unknown, confirmQuery: unknown): boolean {
	if (confirmQuery === "true") return true;
	if (!isPlainObject(body)) return false;
	return body.confirm === true;
}

async function loadCatalogue(tx: Prisma.TransactionClient): Promise<CatalogueIngredient[]> {
	return tx.ingredient.findMany({
		select: { id: true, name: true },
		orderBy: { id: "asc" },
	});
}

async function upsertTags(tx: Prisma.TransactionClient, slugs: readonly string[]): Promise<number[]> {
	const ids: number[] = [];
	for (const slug of slugs) {
		const tag = await tx.tag.upsert({
			where: { slug },
			update: {},
			create: { slug, label: slug },
			select: { id: true },
		});
		ids.push(tag.id);
	}
	return ids;
}

function removedPhotoFiles(
	userId: number,
	before: {
		id: number;
		imageUrl: string | null;
		steps: ReadonlyArray<{ imageUrl: string | null }>;
	},
	nextImageUrl: string | null,
): UserPhotoFileRef[] {
	const kept = new Set<string>();
	if (nextImageUrl) kept.add(`recipe:${nextImageUrl}`);
	return collectRecipePhotoFiles(userId, [before]).filter(
		(file) => !kept.has(`${file.source}:${file.imageUrl}`),
	);
}

async function resolveInTransaction(
	tx: Prisma.TransactionClient,
	lines: readonly string[],
): Promise<
	| { ok: true; ingredients: ResolvedRecipeIngredient[] }
	| UserRecipeWriteFailure
> {
	const catalogue = await loadCatalogue(tx);
	const resolved = resolveIngredientLines(lines, catalogue);
	if (!resolved.ok) {
		const failure: UserRecipeWriteFailure = {
			ok: false,
			status: 400,
			error: resolved.error,
		};
		if (resolved.unmatched) failure.unmatched = resolved.unmatched;
		return failure;
	}
	return resolved;
}

async function runBeforeCommit(hooks: UserRecipeWriteHooks): Promise<void> {
	if (hooks.beforeCommit) await hooks.beforeCommit();
}

export async function createUserRecipe(
	prisma: PrismaClient,
	userId: number,
	body: unknown,
	hooks: UserRecipeWriteHooks = {},
): Promise<UserRecipeSaveResult> {
	const validated = validateUserRecipeBody(body);
	if (!validated.ok) {
		return { ok: false, status: 400, error: validated.error };
	}
	const data = validated.data;

	return prisma.$transaction(async (tx) => {
		const resolved = await resolveInTransaction(tx, data.ingredientLines);
		if (!resolved.ok) return resolved;

		const owned = await tx.recipe.count({ where: { ownerId: userId } });
		if (owned >= USER_RECIPE_CAP) {
			return { ok: false, status: 409, error: USER_RECIPE_CAP_ERROR };
		}

		const tagIds = await upsertTags(tx, data.tags);
		const recipe = await tx.recipe.create({
			data: {
				ownerId: userId,
				title: data.title,
				imageUrl: data.imageUrl,
				servings: data.servings,
				cookMinutes: data.cookMinutes,
				steps: {
					create: data.steps.map((step) => ({ n: step.n, body: step.body })),
				},
				items: {
					create: resolved.ingredients.map((item) => ({
						ingredientId: item.ingredientId,
						qty: item.qty,
						unit: item.unit,
						altText: item.altText,
					})),
				},
				tags: {
					create: tagIds.map((tagId) => ({ tagId })),
				},
			},
			select: { id: true },
		});

		await runBeforeCommit(hooks);
		return { ok: true as const, recipeId: recipe.id, removedPhotoFiles: [] };
	});
}

async function loadEditableRecipe(tx: Prisma.TransactionClient, recipeId: number) {
	return tx.recipe.findUnique({
		where: { id: recipeId },
		select: {
			id: true,
			ownerId: true,
			imageUrl: true,
			steps: {
				orderBy: { n: "asc" },
				select: { imageUrl: true },
			},
		},
	});
}

function authorizeOwnedRecipe(
	viewer: RecipeViewer,
	recipe: { ownerId: number | null } | null,
	allowlist: ReadonlySet<string>,
): UserRecipeWriteFailure | null {
	if (!recipe || !canViewRecipe(viewer, recipe, allowlist)) {
		return { ok: false, status: 404, error: RECIPE_NOT_FOUND_ERROR };
	}
	if (!isRecipeOwner(viewer, recipe)) {
		return { ok: false, status: 403, error: RECIPE_OWNER_ONLY_ERROR };
	}
	return null;
}

export async function updateUserRecipe(
	prisma: PrismaClient,
	viewer: RecipeViewer,
	allowlist: ReadonlySet<string>,
	recipeId: number,
	body: unknown,
	hooks: UserRecipeWriteHooks = {},
): Promise<UserRecipeSaveResult> {
	return prisma.$transaction(async (tx) => {
		const existing = await loadEditableRecipe(tx, recipeId);
		const denied = authorizeOwnedRecipe(viewer, existing, allowlist);
		if (denied || !existing) return denied ?? { ok: false, status: 404, error: RECIPE_NOT_FOUND_ERROR };

		const validated = validateUserRecipeBody(body);
		if (!validated.ok) {
			return { ok: false, status: 400, error: validated.error };
		}
		const data = validated.data;

		const resolved = await resolveInTransaction(tx, data.ingredientLines);
		if (!resolved.ok) return resolved;

		const removed = removedPhotoFiles(viewer.id, existing, data.imageUrl);
		const tagIds = await upsertTags(tx, data.tags);

		await tx.step.deleteMany({ where: { recipeId } });
		await tx.recipeIngredient.deleteMany({ where: { recipeId } });
		await tx.recipeTag.deleteMany({ where: { recipeId } });
		await tx.recipe.update({
			where: { id: recipeId },
			data: {
				title: data.title,
				imageUrl: data.imageUrl,
				servings: data.servings,
				cookMinutes: data.cookMinutes,
				steps: {
					create: data.steps.map((step) => ({ n: step.n, body: step.body })),
				},
				items: {
					create: resolved.ingredients.map((item) => ({
						ingredientId: item.ingredientId,
						qty: item.qty,
						unit: item.unit,
						altText: item.altText,
					})),
				},
				tags: {
					create: tagIds.map((tagId) => ({ tagId })),
				},
			},
		});

		await runBeforeCommit(hooks);
		return { ok: true as const, recipeId, removedPhotoFiles: removed };
	});
}

export async function deleteUserRecipe(
	prisma: PrismaClient,
	viewer: RecipeViewer,
	allowlist: ReadonlySet<string>,
	recipeId: number,
	confirm: boolean,
	hooks: UserRecipeWriteHooks = {},
): Promise<UserRecipeDeleteResult> {
	return prisma.$transaction(async (tx) => {
		const existing = await loadEditableRecipe(tx, recipeId);
		const denied = authorizeOwnedRecipe(viewer, existing, allowlist);
		if (denied || !existing) return denied ?? { ok: false, status: 404, error: RECIPE_NOT_FOUND_ERROR };

		const plans = await tx.plan.findMany({
			where: {
				ownerId: viewer.id,
				items: { some: { recipeId } },
			},
			select: { id: true, notes: true, startsOn: true },
			orderBy: { id: "asc" },
		});

		if (plans.length > 0 && !confirm) {
			return {
				ok: false,
				status: 409,
				error: RECIPE_IN_PLANS_ERROR,
				plans: plans.map((plan) => ({
					id: plan.id,
					name: planConfirmationName(plan),
				})),
			};
		}

		const photoFiles = collectRecipePhotoFiles(viewer.id, [existing]);
		await deleteRecipeRows(tx, [recipeId]);
		await runBeforeCommit(hooks);
		return { ok: true as const, recipeId, photoFiles };
	});
}
