/**
 * Create, replace, and delete recipes owned by the signed-in user.
 *
 * Ingredient lines are parsed and matched against the existing catalogue.
 * A line with no confident match, and no explicit catalogue or private
 * choice, is returned to the caller and is not stored. An explicit private
 * choice writes a UserIngredient owned by the caller. This module does not
 * insert shared Ingredient rows.
 */

import { Prisma, type PrismaClient } from "../generated/prisma/client";
import {
	collectRecipePhotoFiles,
	deleteRecipeRows,
	deleteUnreferencedUserIngredients,
} from "./deleteRecipeRows";
import type { UserPhotoFileRef } from "./deleteUserPhotos";
import { normalisedIngredientKey, type CatalogueIngredient } from "./ingredientMatcher";
import {
	EMPTY_RECIPE_NUTRITION,
	type RecipeNutrition,
} from "./planNutrition";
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
import { isBlockedHostname } from "./safeUrl";
import {
	isRecipePhotoPath,
	parseRecipePhotoKey,
	recipePhotoKeyFromUrl,
	recipePhotoOwnedBy,
	recipePhotoUrl,
} from "./recipePhotoKeys";
import {
	PHOTO_STORAGE_UNCONFIGURED_ERROR,
	type PhotoStorage,
} from "./recipePhotoStorage";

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
	maxPrivateIngredientNameLength: 150,
	maxCalories: 50000,
	maxMacro: 10000,
} as const;

export type IngredientLineChoice =
	| { kind: "match" }
	| { kind: "catalogue"; ingredientId: number }
	| { kind: "private"; userIngredientId: number }
	| { kind: "createPrivate"; name: string };

export type IngredientLineDraft = {
	line: string;
	choice: IngredientLineChoice;
};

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
	imageKey: string | null;
	sourceUrl: string | null;
	steps: { n: number; body: string }[];
	ingredientLines: IngredientLineDraft[];
	tags: string[];
	nutrition: RecipeNutrition;
};

export type ResolvedRecipeIngredient = {
	ingredientId: number;
	qty: number | null;
	unit: string | null;
	altText: string | null;
};

export type ResolvedPrivateIngredient = {
	userIngredientId: number;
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
	photoStorage?: PhotoStorage;
};

export type UserRecipeWriteFailure = {
	ok: false;
	status: 400 | 403 | 404 | 409 | 503;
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
	if (isRecipePhotoPath(trimmed)) {
		return { ok: true, value: trimmed };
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

function validateImageKey(
	value: unknown,
): { ok: true; value: string | null } | { ok: false; error: string } {
	if (value === undefined || value === null || value === "") {
		return { ok: true, value: null };
	}
	const parsed = parseRecipePhotoKey(value);
	if (!parsed) {
		return { ok: false, error: "imageKey must be a photo uploaded by this account" };
	}
	return { ok: true, value: parsed };
}

/**
 * Optional original-recipe link. Empty values clear the stored URL.
 * The backend does not fetch this URL on save, so validation is syntactic:
 * http(s) only, no credentials, length bound, and blocked host literals.
 */
function validateSourceUrl(
	value: unknown,
): { ok: true; value: string | null } | { ok: false; error: string } {
	if (value === undefined || value === null) {
		return { ok: true, value: null };
	}
	if (typeof value !== "string") {
		return { ok: false, error: "sourceUrl must be a string" };
	}
	if (/[\u0000-\u001F\u007F]/.test(value)) {
		return { ok: false, error: "sourceUrl must be a valid http or https URL" };
	}
	const trimmed = value.trim();
	if (trimmed.length === 0) {
		return { ok: true, value: null };
	}
	if (trimmed.length > USER_RECIPE_LIMITS.maxUrlLength) {
		return {
			ok: false,
			error: `sourceUrl must be a valid http or https URL (max ${USER_RECIPE_LIMITS.maxUrlLength} characters)`,
		};
	}
	try {
		const parsed = new URL(trimmed);
		if (
			(parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
			parsed.hostname.length === 0 ||
			parsed.username !== "" ||
			parsed.password !== "" ||
			isBlockedHostname(parsed.hostname)
		) {
			return { ok: false, error: "sourceUrl must be a valid http or https URL" };
		}
		return { ok: true, value: trimmed };
	} catch {
		return { ok: false, error: "sourceUrl must be a valid http or https URL" };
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

	const imageKeyRes = validateImageKey(body.imageKey);
	if (!imageKeyRes.ok) return imageKeyRes;

	const sourceRes = validateSourceUrl(body.sourceUrl);
	if (!sourceRes.ok) return sourceRes;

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
	const ingredientLines: IngredientLineDraft[] = [];
	for (const [idx, line] of body.ingredients.entries()) {
		const parsedLine = parseIngredientDraft(line, idx);
		if (!parsedLine.ok) return parsedLine;
		ingredientLines.push(parsedLine.draft);
	}

	const nutrition = parseNutrition(body);
	if (!nutrition.ok) return nutrition;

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
			imageKey: imageKeyRes.value,
			sourceUrl: sourceRes.value,
			steps,
			ingredientLines,
			tags,
			nutrition: nutrition.value,
		},
	};
}

function parsePositiveId(value: unknown): number | null {
	if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0) return null;
	return value;
}

function parseIngredientDraft(
	raw: unknown,
	idx: number,
): { ok: true; draft: IngredientLineDraft } | { ok: false; error: string } {
	if (typeof raw === "string") {
		if (raw.length > MAX_INGREDIENT_PARSE_LINE_LENGTH) {
			return {
				ok: false,
				error: `ingredients[${idx}] must be at most ${MAX_INGREDIENT_PARSE_LINE_LENGTH} characters`,
			};
		}
		return { ok: true, draft: { line: raw, choice: { kind: "match" } } };
	}
	if (!isPlainObject(raw)) {
		return { ok: false, error: `ingredients[${idx}] must be a string or an object with a line` };
	}
	if (typeof raw.line !== "string") {
		return { ok: false, error: `ingredients[${idx}].line must be a string` };
	}
	if (raw.line.length > MAX_INGREDIENT_PARSE_LINE_LENGTH) {
		return {
			ok: false,
			error: `ingredients[${idx}].line must be at most ${MAX_INGREDIENT_PARSE_LINE_LENGTH} characters`,
		};
	}

	const hasCatalogue = Object.prototype.hasOwnProperty.call(raw, "catalogueIngredientId");
	const hasPrivate = Object.prototype.hasOwnProperty.call(raw, "userIngredientId");
	const hasCreate = Object.prototype.hasOwnProperty.call(raw, "createPrivateName");
	const choiceCount = Number(hasCatalogue) + Number(hasPrivate) + Number(hasCreate);
	if (choiceCount > 1) {
		return {
			ok: false,
			error: `ingredients[${idx}] must include at most one of catalogueIngredientId, userIngredientId, and createPrivateName`,
		};
	}

	if (hasCatalogue) {
		const ingredientId = parsePositiveId(raw.catalogueIngredientId);
		if (ingredientId === null) {
			return {
				ok: false,
				error: `ingredients[${idx}].catalogueIngredientId must be a positive integer`,
			};
		}
		return { ok: true, draft: { line: raw.line, choice: { kind: "catalogue", ingredientId } } };
	}

	if (hasPrivate) {
		const userIngredientId = parsePositiveId(raw.userIngredientId);
		if (userIngredientId === null) {
			return {
				ok: false,
				error: `ingredients[${idx}].userIngredientId must be a positive integer`,
			};
		}
		return { ok: true, draft: { line: raw.line, choice: { kind: "private", userIngredientId } } };
	}

	if (hasCreate) {
		if (typeof raw.createPrivateName !== "string") {
			return {
				ok: false,
				error: `ingredients[${idx}].createPrivateName must be a non-empty string of at most ${USER_RECIPE_LIMITS.maxPrivateIngredientNameLength} characters`,
			};
		}
		const name = raw.createPrivateName.trim();
		if (name.length === 0 || name.length > USER_RECIPE_LIMITS.maxPrivateIngredientNameLength) {
			return {
				ok: false,
				error: `ingredients[${idx}].createPrivateName must be a non-empty string of at most ${USER_RECIPE_LIMITS.maxPrivateIngredientNameLength} characters`,
			};
		}
		return { ok: true, draft: { line: raw.line, choice: { kind: "createPrivate", name } } };
	}

	return { ok: true, draft: { line: raw.line, choice: { kind: "match" } } };
}

function parseNutritionValue(
	value: unknown,
	fieldName: string,
	integer: boolean,
	max: number,
): { ok: true; value: number | null } | { ok: false; error: string } {
	if (value === undefined || value === null) return { ok: true, value: null };
	if (typeof value === "string" && value.trim() === "") return { ok: true, value: null };
	if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > max) {
		const kind = integer ? "an integer" : "a finite number";
		return { ok: false, error: `${fieldName} must be ${kind} between 0 and ${max}` };
	}
	if (integer && !Number.isSafeInteger(value)) {
		return { ok: false, error: `${fieldName} must be an integer between 0 and ${max}` };
	}
	return { ok: true, value };
}

function parseNutrition(
	body: Record<string, unknown>,
): { ok: true; value: RecipeNutrition } | { ok: false; error: string } {
	const calories = parseNutritionValue(
		body.calories,
		"calories",
		true,
		USER_RECIPE_LIMITS.maxCalories,
	);
	if (!calories.ok) return calories;
	const fields = ["protein", "carbohydrate", "fat", "fibre", "salt"] as const;
	const nutrition: RecipeNutrition = { ...EMPTY_RECIPE_NUTRITION, calories: calories.value };
	for (const field of fields) {
		const parsed = parseNutritionValue(body[field], field, false, USER_RECIPE_LIMITS.maxMacro);
		if (!parsed.ok) return parsed;
		nutrition[field] = parsed.value;
	}
	return { ok: true, value: nutrition };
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
	nextImageKey: string | null,
): UserPhotoFileRef[] {
	const kept = new Set<string>();
	if (nextImageUrl) kept.add(`recipe:${nextImageUrl}`);
	if (nextImageKey) kept.add(`recipe-key:${nextImageKey}`);
	return collectRecipePhotoFiles(userId, [before]).filter((file) => {
		if (file.source !== "recipe") return true;
		if (file.imageKey && kept.has(`recipe-key:${file.imageKey}`)) return false;
		return !kept.has(`${file.source}:${file.imageUrl}`);
	});
}

export const RECIPE_PHOTO_OWNER_ERROR = "You can only attach a photo you uploaded.";
export const RECIPE_PHOTO_MISSING_OBJECT_ERROR = "Uploaded photo was not found";
export const RECIPE_PHOTO_IN_USE_ERROR = "That photo is already attached to another recipe.";

async function resolveOwnedRecipePhoto(
	tx: Prisma.TransactionClient,
	userId: number,
	recipeId: number | null,
	imageKey: string | null,
	imageUrl: string | null,
	storage: PhotoStorage | undefined,
): Promise<
	| { ok: true; imageKey: string | null; imageUrl: string | null }
	| UserRecipeWriteFailure
> {
	const keyFromUrl = imageUrl ? recipePhotoKeyFromUrl(imageUrl) : null;
	const resolvedKey = imageKey ?? keyFromUrl;

	if (!resolvedKey) {
		if (imageUrl && isRecipePhotoPath(imageUrl)) {
			return { ok: false, status: 400, error: "imageUrl must be a valid http or https URL" };
		}
		return { ok: true, imageKey: null, imageUrl };
	}

	if (imageKey && keyFromUrl && imageKey !== keyFromUrl) {
		return { ok: false, status: 400, error: RECIPE_PHOTO_OWNER_ERROR };
	}
	if (!recipePhotoOwnedBy(resolvedKey, userId)) {
		return { ok: false, status: 403, error: RECIPE_PHOTO_OWNER_ERROR };
	}
	if (!storage?.isConfigured()) {
		return { ok: false, status: 503, error: PHOTO_STORAGE_UNCONFIGURED_ERROR };
	}
	if (!(await storage.exists(resolvedKey))) {
		return { ok: false, status: 400, error: RECIPE_PHOTO_MISSING_OBJECT_ERROR };
	}

	const attached = await tx.recipe.findFirst({
		where: { imageKey: resolvedKey },
		select: { id: true },
	});
	if (attached && attached.id !== recipeId) {
		return { ok: false, status: 400, error: RECIPE_PHOTO_IN_USE_ERROR };
	}

	return { ok: true, imageKey: resolvedKey, imageUrl: recipePhotoUrl(resolvedKey) };
}

type PlannedPrivateLine = {
	/** Negative ids are private ingredients that still need to be created. */
	userIngredientId: number;
	normalisedName: string | null;
	displayName: string;
	qty: number | null;
	unit: string | null;
	altText: string | null;
};

type IngredientWritePlan = {
	ingredients: ResolvedRecipeIngredient[];
	privateLines: PlannedPrivateLine[];
};

function failureFromResolve(
	resolved: { ok: false; error: string; unmatched?: UnmatchedIngredientLine[] },
): UserRecipeWriteFailure {
	const failure: UserRecipeWriteFailure = {
		ok: false,
		status: 400,
		error: resolved.error,
	};
	if (resolved.unmatched) failure.unmatched = resolved.unmatched;
	return failure;
}

function isUniqueConstraint(err: unknown): boolean {
	return (
		typeof err === "object" &&
		err !== null &&
		"code" in err &&
		(err as { code?: unknown }).code === "P2002"
	);
}

/**
 * Read-only plan. Private ingredients are not inserted here, so a later
 * validation or cap failure does not leave rows behind when the transaction
 * returns without throwing.
 */
async function planIngredientDrafts(
	tx: Prisma.TransactionClient,
	ownerId: number,
	drafts: readonly IngredientLineDraft[],
): Promise<{ ok: true; plan: IngredientWritePlan } | UserRecipeWriteFailure> {
	const catalogue = await loadCatalogue(tx);
	const catalogueById = new Map(catalogue.map((row) => [row.id, row]));
	const parsed = parseIngredientLines(
		drafts.map((draft) => draft.line),
		catalogue,
	);

	const requestedPrivateIds = [
		...new Set(
			drafts.flatMap((draft) =>
				draft.choice.kind === "private" ? [draft.choice.userIngredientId] : [],
			),
		),
	];
	const ownedPrivate =
		requestedPrivateIds.length === 0
			? []
			: await tx.userIngredient.findMany({
					where: { ownerId, id: { in: requestedPrivateIds } },
					select: { id: true, name: true, normalisedName: true },
				});
	const ownedById = new Map(ownedPrivate.map((row) => [row.id, row]));

	const createNames = new Map<string, string>();
	for (const draft of drafts) {
		if (draft.choice.kind !== "createPrivate") continue;
		const key = normalisedIngredientKey(draft.choice.name);
		if (key.length > 0 && !createNames.has(key)) createNames.set(key, draft.choice.name);
	}
	const existingByKey =
		createNames.size === 0
			? []
			: await tx.userIngredient.findMany({
					where: { ownerId, normalisedName: { in: [...createNames.keys()] } },
					select: { id: true, name: true, normalisedName: true },
				});
	const existingName = new Map(existingByKey.map((row) => [row.normalisedName, row]));

	const unmatched: UnmatchedIngredientLine[] = [];
	const cataloguePrepared: PreparedLine[] = [];
	const privatePrepared: PreparedLine[] = [];
	let hardError: string | null = null;
	let quantityError: string | null = null;
	let synthetic = -1;
	const syntheticByKey = new Map<string, number>();
	const syntheticMeta = new Map<number, { normalisedName: string; displayName: string }>();

	for (let index = 0; index < drafts.length; index++) {
		const draft = drafts[index];
		const result = parsed[index];
		if (!draft || !result) continue;
		const qty = quantityForLine(result.parsed);
		if (!qty.ok) {
			quantityError ??= `ingredients[${index}] ${qty.error}`;
			continue;
		}

		if (draft.choice.kind === "match") {
			if (result.match.ingredientId === null || result.match.matchType === "none") {
				unmatched.push({
					index,
					line: draft.line,
					name: result.parsed.name,
				});
				continue;
			}
			cataloguePrepared.push({
				index,
				ingredientId: result.match.ingredientId,
				matchedName: result.match.matchedName ?? result.parsed.name,
				qty: qty.qty,
				unit: qty.unit,
				altText: draft.line,
			});
			continue;
		}

		if (draft.choice.kind === "catalogue") {
			const row = catalogueById.get(draft.choice.ingredientId);
			if (!row) {
				hardError ??= `ingredients[${index}] catalogue ingredient was not found`;
				continue;
			}
			cataloguePrepared.push({
				index,
				ingredientId: row.id,
				matchedName: row.name,
				qty: qty.qty,
				unit: qty.unit,
				altText: draft.line,
			});
			continue;
		}

		let userIngredientId: number;
		let displayName: string;
		let normalisedName: string | null = null;
		if (draft.choice.kind === "private") {
			const row = ownedById.get(draft.choice.userIngredientId);
			if (!row) {
				hardError ??= `ingredients[${index}] private ingredient was not found`;
				continue;
			}
			userIngredientId = row.id;
			displayName = row.name;
		} else {
			normalisedName = normalisedIngredientKey(draft.choice.name);
			if (normalisedName.length === 0) {
				hardError ??= `ingredients[${index}] private ingredient name is empty after normalisation`;
				continue;
			}
			const existing = existingName.get(normalisedName);
			if (existing) {
				userIngredientId = existing.id;
				displayName = existing.name;
				normalisedName = null;
			} else {
				const reused = syntheticByKey.get(normalisedName);
				displayName = createNames.get(normalisedName) ?? draft.choice.name;
				if (reused !== undefined) {
					userIngredientId = reused;
				} else {
					userIngredientId = synthetic;
					syntheticByKey.set(normalisedName, synthetic);
					syntheticMeta.set(synthetic, { normalisedName, displayName });
					synthetic -= 1;
				}
			}
		}

		const altText =
			draft.line.trim().length > 0 ? draft.line : displayName;
		privatePrepared.push({
			index,
			ingredientId: userIngredientId,
			matchedName: displayName,
			qty: qty.qty,
			unit: qty.unit,
			altText,
		});
	}

	if (hardError) return { ok: false, status: 400, error: hardError };
	if (unmatched.length > 0) {
		return { ok: false, status: 400, error: UNMATCHED_INGREDIENTS_ERROR, unmatched };
	}
	if (quantityError) return { ok: false, status: 400, error: quantityError };

	const mergedCatalogue = mergePreparedLines(cataloguePrepared);
	if (!mergedCatalogue.ok) return failureFromResolve(mergedCatalogue);
	const mergedPrivate = mergePreparedLines(privatePrepared);
	if (!mergedPrivate.ok) return failureFromResolve(mergedPrivate);

	return {
		ok: true,
		plan: {
			ingredients: mergedCatalogue.ingredients,
			privateLines: mergedPrivate.ingredients.map((item) => {
				const meta = syntheticMeta.get(item.ingredientId);
				return {
					userIngredientId: item.ingredientId,
					normalisedName: meta?.normalisedName ?? null,
					displayName: meta?.displayName ?? item.ingredientId.toString(),
					qty: item.qty,
					unit: item.unit,
					altText: item.altText,
				};
			}),
		},
	};
}

async function materialisePrivateIngredients(
	tx: Prisma.TransactionClient,
	ownerId: number,
	plan: IngredientWritePlan,
): Promise<ResolvedPrivateIngredient[]> {
	const createdIds = new Map<string, number>();
	const resolved: ResolvedPrivateIngredient[] = [];

	for (const line of plan.privateLines) {
		let userIngredientId = line.userIngredientId;
		if (userIngredientId < 0) {
			const normalisedName = line.normalisedName;
			if (!normalisedName) {
				throw new Error("private ingredient create is missing a normalised name");
			}
			const already = createdIds.get(normalisedName);
			if (already !== undefined) {
				userIngredientId = already;
			} else {
				try {
					const row = await tx.userIngredient.create({
						data: {
							ownerId,
							name: line.displayName,
							normalisedName,
						},
						select: { id: true },
					});
					userIngredientId = row.id;
				} catch (err: unknown) {
					if (!isUniqueConstraint(err)) throw err;
					const row = await tx.userIngredient.findUnique({
						where: { ownerId_normalisedName: { ownerId, normalisedName } },
						select: { id: true },
					});
					if (!row) throw err;
					userIngredientId = row.id;
				}
				createdIds.set(normalisedName, userIngredientId);
			}
		}
		resolved.push({
			userIngredientId,
			qty: line.qty,
			unit: line.unit,
			altText: line.altText,
		});
	}

	return resolved;
}

function recipeNutritionData(nutrition: RecipeNutrition) {
	return {
		calories: nutrition.calories,
		protein: nutrition.protein,
		carbohydrate: nutrition.carbohydrate,
		fat: nutrition.fat,
		fibre: nutrition.fibre,
		salt: nutrition.salt,
	};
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
		const planned = await planIngredientDrafts(tx, userId, data.ingredientLines);
		if (!planned.ok) return planned;

		const owned = await tx.recipe.count({ where: { ownerId: userId } });
		if (owned >= USER_RECIPE_CAP) {
			return { ok: false, status: 409, error: USER_RECIPE_CAP_ERROR };
		}

		const photo = await resolveOwnedRecipePhoto(
			tx,
			userId,
			null,
			data.imageKey,
			data.imageUrl,
			hooks.photoStorage,
		);
		if (!photo.ok) return photo;
		const privateIngredients = await materialisePrivateIngredients(tx, userId, planned.plan);
		const tagIds = await upsertTags(tx, data.tags);
		const recipe = await tx.recipe.create({
			data: {
				ownerId: userId,
				title: data.title,
				imageUrl: photo.imageUrl,
				imageKey: photo.imageKey,
				sourceUrl: data.sourceUrl,
				servings: data.servings,
				cookMinutes: data.cookMinutes,
				...recipeNutritionData(data.nutrition),
				steps: {
					create: data.steps.map((step) => ({ n: step.n, body: step.body })),
				},
				items: {
					create: planned.plan.ingredients.map((item) => ({
						ingredientId: item.ingredientId,
						qty: item.qty,
						unit: item.unit,
						altText: item.altText,
					})),
				},
				userItems: {
					create: privateIngredients.map((item) => ({
						userIngredientId: item.userIngredientId,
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
			imageKey: true,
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

		const planned = await planIngredientDrafts(tx, viewer.id, data.ingredientLines);
		if (!planned.ok) return planned;

		const previousPrivate = await tx.recipeUserIngredient.findMany({
			where: { recipeId },
			select: { userIngredientId: true },
		});
		const photo = await resolveOwnedRecipePhoto(
			tx,
			viewer.id,
			recipeId,
			data.imageKey,
			data.imageUrl,
			hooks.photoStorage,
		);
		if (!photo.ok) return photo;
		const privateIngredients = await materialisePrivateIngredients(
			tx,
			viewer.id,
			planned.plan,
		);
		const removed = removedPhotoFiles(viewer.id, existing, photo.imageUrl, photo.imageKey);
		const tagIds = await upsertTags(tx, data.tags);

		await tx.step.deleteMany({ where: { recipeId } });
		await tx.recipeIngredient.deleteMany({ where: { recipeId } });
		await tx.recipeUserIngredient.deleteMany({ where: { recipeId } });
		await tx.recipeTag.deleteMany({ where: { recipeId } });
		await tx.recipe.update({
			where: { id: recipeId },
			data: {
				title: data.title,
				imageUrl: photo.imageUrl,
				imageKey: photo.imageKey,
				sourceUrl: data.sourceUrl,
				servings: data.servings,
				cookMinutes: data.cookMinutes,
				...recipeNutritionData(data.nutrition),
				steps: {
					create: data.steps.map((step) => ({ n: step.n, body: step.body })),
				},
				items: {
					create: planned.plan.ingredients.map((item) => ({
						ingredientId: item.ingredientId,
						qty: item.qty,
						unit: item.unit,
						altText: item.altText,
					})),
				},
				userItems: {
					create: privateIngredients.map((item) => ({
						userIngredientId: item.userIngredientId,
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
		await deleteUnreferencedUserIngredients(
			tx,
			previousPrivate.map((row) => row.userIngredientId),
		);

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
