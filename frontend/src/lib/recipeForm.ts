import type { Ingredient, RecipeIngredientInput, RecipeNutrition, RecipeWriteBody } from "@/app/types/recipe";

export const RECIPE_FORM_LIMITS = {
	maxTitleLength: 200,
	maxUrlLength: 2048,
	maxTags: 30,
	maxTagLength: 50,
	maxSteps: 50,
	maxStepBodyLength: 2000,
	maxServings: 100,
	maxCookMinutes: 10080,
	maxIngredientLines: 100,
	maxIngredientLineLength: 300,
	maxPrivateIngredientNameLength: 150,
	maxCalories: 50000,
	maxMacro: 10000,
} as const;

export type NutritionInputKey = keyof RecipeNutrition;

export const NUTRITION_INPUTS: readonly {
	key: NutritionInputKey;
	label: string;
	unit: string;
	integer: boolean;
	max: number;
}[] = [
	{ key: "calories", label: "Calories", unit: "kcal", integer: true, max: RECIPE_FORM_LIMITS.maxCalories },
	{ key: "protein", label: "Protein", unit: "g", integer: false, max: RECIPE_FORM_LIMITS.maxMacro },
	{ key: "carbohydrate", label: "Carbohydrate", unit: "g", integer: false, max: RECIPE_FORM_LIMITS.maxMacro },
	{ key: "fat", label: "Fat", unit: "g", integer: false, max: RECIPE_FORM_LIMITS.maxMacro },
	{ key: "fibre", label: "Fibre", unit: "g", integer: false, max: RECIPE_FORM_LIMITS.maxMacro },
	{ key: "salt", label: "Salt", unit: "g", integer: false, max: RECIPE_FORM_LIMITS.maxMacro },
];

export type LineResolution =
	| { kind: "auto" }
	| { kind: "catalogue"; ingredientId: number; name: string }
	| { kind: "private"; userIngredientId: number; name: string }
	| { kind: "create"; name: string };

export type FormLine = {
	key: string;
	text: string;
	resolution: LineResolution;
};

export type IngredientMatchState = {
	matchType: string;
	ingredientId: number | null;
	matchedName: string | null;
	parsedName: string;
};

export type RecipeFormValues = {
	title: string;
	servings: string;
	cookMinutes: string;
	imageUrl: string;
	imageKey: string;
	sourceUrl: string;
	tags: string;
	steps: string[];
	lines: FormLine[];
	nutrition: Record<NutritionInputKey, string>;
};

export type RecipeFormErrors = Record<string, string>;

let lineSeq = 0;

/** Keys for lines added after the first render. Initial lines use stable indexes so server and client markup match. */
export function nextLineKey(): string {
	lineSeq += 1;
	return `added-${lineSeq}`;
}

export function emptyLine(): FormLine {
	return { key: nextLineKey(), text: "", resolution: { kind: "auto" } };
}

const RECIPE_PHOTO_PATH_REGEX =
	/^\/api\/recipe-photos\/users\/[1-9]\d*\/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.webp$/;

export const RECIPE_PHOTO_MAX_BYTES = 10 * 1024 * 1024;

export const RECIPE_PHOTO_ACCEPT = "image/*";

export function isUploadedRecipePhotoPath(raw: string): boolean {
	return RECIPE_PHOTO_PATH_REGEX.test(raw.trim());
}

/** Preview http(s) links and uploaded photo paths. Other values stay rejected on save. */
export function imagePreviewSrc(raw: string): string | null {
	const trimmed = raw.trim();
	if (!trimmed || trimmed.length > RECIPE_FORM_LIMITS.maxUrlLength) return null;
	if (/[\u0000-\u001F\u007F]/.test(trimmed)) return null;
	if (isUploadedRecipePhotoPath(trimmed)) return trimmed;
	try {
		const parsed = new URL(trimmed);
		if (
			(parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
			parsed.username !== "" ||
			parsed.password !== "" ||
			parsed.hostname.length === 0
		) {
			return null;
		}
		return parsed.href;
	} catch {
		return null;
	}
}

export function recipePhotoFileError(file: File): string | null {
	if (file.size > RECIPE_PHOTO_MAX_BYTES) {
		return "Photo must be at most 10 MB";
	}
	const type = file.type.trim().toLowerCase();
	const name = file.name.trim().toLowerCase();
	const allowedTypes = new Set([
		"image/jpeg",
		"image/jpg",
		"image/png",
		"image/webp",
		"image/heic",
		"image/heif",
		"image/heic-sequence",
		"image/heif-sequence",
	]);
	const allowedExt = /\.(jpe?g|png|webp|heic|heif)$/i.test(name);
	if (type && !type.startsWith("image/")) {
		return "Choose a JPEG, PNG, or WebP photo";
	}
	if (type && !allowedTypes.has(type) && type !== "image/*") {
		// iOS may supply an empty or generic type after converting HEIC.
		if (!allowedExt && type !== "") {
			return "Choose a JPEG, PNG, or WebP photo";
		}
	}
	if (!type && name && !allowedExt) {
		return "Choose a JPEG, PNG, or WebP photo";
	}
	return null;
}

/** Separator used when the write API joins original lines that share an ingredient. */
const MERGED_LINE_SEPARATOR = "; ";

export function lineTextFromIngredient(item: Ingredient): string {
	const alt = item.altText?.trim();
	if (alt) return alt;
	const qty = item.qty == null ? "" : String(item.qty);
	const unit = item.unit?.trim() ?? "";
	return [qty, unit, item.name].filter((part) => part !== "").join(" ");
}

export function lineTextsFromIngredient(item: Ingredient): string[] {
	const alt = item.altText?.trim() ?? "";
	if (alt.includes(MERGED_LINE_SEPARATOR)) {
		const parts = alt
			.split(MERGED_LINE_SEPARATOR)
			.map((part) => part.trim())
			.filter((part) => part.length > 0);
		if (parts.length > 1) return parts;
	}
	const single = lineTextFromIngredient(item);
	return single ? [single] : [];
}

function resolutionForIngredient(item: Ingredient): LineResolution {
	if (item.private && item.userIngredientId) {
		return { kind: "private", userIngredientId: item.userIngredientId, name: item.name };
	}
	if (item.catalogueIngredientId) {
		return { kind: "catalogue", ingredientId: item.catalogueIngredientId, name: item.name };
	}
	return { kind: "auto" };
}

export function linesFromIngredients(ingredients: Ingredient[] | undefined): FormLine[] {
	const items = ingredients ?? [];
	const lines = items.flatMap((item) => {
		const resolution = resolutionForIngredient(item);
		return lineTextsFromIngredient(item).map((text) => ({
			text,
			resolution,
		}));
	});
	const rows = lines.length > 0 ? lines : [{ text: "", resolution: { kind: "auto" as const } }];
	return rows.map((line, index) => ({ key: `line-${index + 1}`, ...line }));
}

export function lineNeedsChoice(line: FormLine, match: IngredientMatchState | undefined): boolean {
	if (line.resolution.kind !== "auto") return false;
	if (!line.text.trim()) return false;
	if (!match) return false;
	return match.matchType === "none" || match.ingredientId == null;
}

function parseRequiredInt(
	raw: string,
	label: string,
	min: number,
	max: number,
): { ok: true; value: number } | { ok: false; error: string } {
	const trimmed = raw.trim();
	if (!/^\d+$/.test(trimmed)) {
		return { ok: false, error: `${label} must be a whole number between ${min} and ${max}` };
	}
	const value = Number(trimmed);
	if (!Number.isSafeInteger(value) || value < min || value > max) {
		return { ok: false, error: `${label} must be a whole number between ${min} and ${max}` };
	}
	return { ok: true, value };
}

function parseOptionalNutrition(
	raw: string,
	label: string,
	integer: boolean,
	max: number,
): { ok: true; value: number | null } | { ok: false; error: string } {
	const trimmed = raw.trim();
	if (!trimmed) return { ok: true, value: null };
	if (integer && !/^\d+$/.test(trimmed)) {
		return { ok: false, error: `${label} must be a whole number between 0 and ${max}` };
	}
	const value = Number(trimmed);
	if (!Number.isFinite(value) || value < 0 || value > max) {
		return { ok: false, error: `${label} must be a number between 0 and ${max}` };
	}
	if (integer && !Number.isInteger(value)) {
		return { ok: false, error: `${label} must be a whole number between 0 and ${max}` };
	}
	return { ok: true, value };
}

function parseImageUrl(raw: string): { ok: true; value: string | null } | { ok: false; error: string } {
	const trimmed = raw.trim();
	if (!trimmed) return { ok: true, value: null };
	if (trimmed.length > RECIPE_FORM_LIMITS.maxUrlLength) {
		return {
			ok: false,
			error: `Image URL must be at most ${RECIPE_FORM_LIMITS.maxUrlLength} characters`,
		};
	}
	try {
		const parsed = new URL(trimmed);
		if ((parsed.protocol !== "http:" && parsed.protocol !== "https:") || parsed.hostname.length === 0) {
			return { ok: false, error: "Image URL must start with http:// or https://" };
		}
		return { ok: true, value: trimmed };
	} catch {
		if (isUploadedRecipePhotoPath(trimmed)) {
			return { ok: true, value: trimmed };
		}
		return { ok: false, error: "Image URL must start with http:// or https://" };
	}
}

function parseImageKey(raw: string): { ok: true; value: string | null } | { ok: false; error: string } {
	const trimmed = raw.trim();
	if (!trimmed) return { ok: true, value: null };
	if (!/^users\/[1-9]\d*\/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.webp$/.test(trimmed)) {
		return { ok: false, error: "Uploaded photo is invalid" };
	}
	return { ok: true, value: trimmed };
}

function parseSourceUrl(raw: string): { ok: true; value: string | null } | { ok: false; error: string } {
	const trimmed = raw.trim();
	if (!trimmed) return { ok: true, value: null };
	if (trimmed.length > RECIPE_FORM_LIMITS.maxUrlLength) {
		return {
			ok: false,
			error: `Source URL must be at most ${RECIPE_FORM_LIMITS.maxUrlLength} characters`,
		};
	}
	if (/[\u0000-\u001F\u007F]/.test(trimmed)) {
		return { ok: false, error: "Source URL must start with http:// or https://" };
	}
	try {
		const parsed = new URL(trimmed);
		if (
			(parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
			parsed.hostname.length === 0 ||
			parsed.username !== "" ||
			parsed.password !== ""
		) {
			return { ok: false, error: "Source URL must start with http:// or https://" };
		}
		return { ok: true, value: trimmed };
	} catch {
		return { ok: false, error: "Source URL must start with http:// or https://" };
	}
}

function ingredientPayload(line: FormLine): RecipeIngredientInput {
	const text = line.text;
	switch (line.resolution.kind) {
		case "catalogue":
			return { line: text, catalogueIngredientId: line.resolution.ingredientId };
		case "private":
			return { line: text, userIngredientId: line.resolution.userIngredientId };
		case "create":
			return { line: text, createPrivateName: line.resolution.name };
		default:
			return text;
	}
}

export function validateRecipeForm(
	values: RecipeFormValues,
	unresolvedKeys: ReadonlySet<string>,
): { ok: true; body: RecipeWriteBody } | { ok: false; errors: RecipeFormErrors } {
	const errors: RecipeFormErrors = {};

	const title = values.title.trim();
	if (!title) {
		errors.title = "Title is required";
	} else if (title.length > RECIPE_FORM_LIMITS.maxTitleLength) {
		errors.title = `Title must be at most ${RECIPE_FORM_LIMITS.maxTitleLength} characters`;
	}

	const servings = parseRequiredInt(values.servings, "Servings", 1, RECIPE_FORM_LIMITS.maxServings);
	if (!servings.ok) errors.servings = servings.error;

	const cookMinutes = parseRequiredInt(
		values.cookMinutes,
		"Cook time",
		0,
		RECIPE_FORM_LIMITS.maxCookMinutes,
	);
	if (!cookMinutes.ok) errors.cookMinutes = cookMinutes.error;

	const imageUrl = parseImageUrl(values.imageUrl);
	if (!imageUrl.ok) errors.imageUrl = imageUrl.error;

	const imageKey = parseImageKey(values.imageKey);
	if (!imageKey.ok) errors.imageKey = imageKey.error;

	const sourceUrl = parseSourceUrl(values.sourceUrl);
	if (!sourceUrl.ok) errors.sourceUrl = sourceUrl.error;

	const steps = values.steps.map((step) => step.trim()).filter((step) => step.length > 0);
	if (steps.length === 0) {
		errors.steps = "Add at least one step";
	} else if (steps.length > RECIPE_FORM_LIMITS.maxSteps) {
		errors.steps = `Use at most ${RECIPE_FORM_LIMITS.maxSteps} steps`;
	} else if (steps.some((step) => step.length > RECIPE_FORM_LIMITS.maxStepBodyLength)) {
		errors.steps = `Each step must be at most ${RECIPE_FORM_LIMITS.maxStepBodyLength} characters`;
	}

	const filledLines = values.lines.filter((line) => line.text.trim().length > 0);
	if (filledLines.length === 0) {
		errors.ingredients = "Add at least one ingredient";
	} else if (filledLines.length > RECIPE_FORM_LIMITS.maxIngredientLines) {
		errors.ingredients = `Use at most ${RECIPE_FORM_LIMITS.maxIngredientLines} ingredients`;
	}

	for (const line of filledLines) {
		if (line.text.length > RECIPE_FORM_LIMITS.maxIngredientLineLength) {
			errors[`line:${line.key}`] =
				`Each ingredient line must be at most ${RECIPE_FORM_LIMITS.maxIngredientLineLength} characters`;
		} else if (unresolvedKeys.has(line.key)) {
			errors[`line:${line.key}`] = "Choose a catalogue ingredient or save this as your ingredient.";
		} else if (line.resolution.kind === "create") {
			const name = line.resolution.name.trim();
			if (!name || name.length > RECIPE_FORM_LIMITS.maxPrivateIngredientNameLength) {
				errors[`line:${line.key}`] =
					`A private ingredient name must be 1–${RECIPE_FORM_LIMITS.maxPrivateIngredientNameLength} characters`;
			}
		}
	}

	const tags = values.tags
		.split(",")
		.map((tag) => tag.trim().toLowerCase())
		.filter((tag) => tag.length > 0);
	const uniqueTags: string[] = [];
	const seen = new Set<string>();
	for (const tag of tags) {
		if (seen.has(tag)) continue;
		seen.add(tag);
		uniqueTags.push(tag);
	}
	if (uniqueTags.length > RECIPE_FORM_LIMITS.maxTags) {
		errors.tags = `Use at most ${RECIPE_FORM_LIMITS.maxTags} tags`;
	} else if (uniqueTags.some((tag) => tag.length > RECIPE_FORM_LIMITS.maxTagLength)) {
		errors.tags = `Each tag must be at most ${RECIPE_FORM_LIMITS.maxTagLength} characters`;
	}

	const nutrition: RecipeNutrition = {
		calories: null,
		protein: null,
		carbohydrate: null,
		fat: null,
		fibre: null,
		salt: null,
	};
	for (const field of NUTRITION_INPUTS) {
		const parsed = parseOptionalNutrition(
			values.nutrition[field.key],
			field.label,
			field.integer,
			field.max,
		);
		if (!parsed.ok) {
			errors[field.key] = parsed.error;
		} else {
			nutrition[field.key] = parsed.value;
		}
	}

	if (
		Object.keys(errors).length > 0 ||
		!servings.ok ||
		!cookMinutes.ok ||
		!imageUrl.ok ||
		!imageKey.ok ||
		!sourceUrl.ok
	) {
		return { ok: false, errors };
	}

	return {
		ok: true,
		body: {
			title,
			servings: servings.value,
			cookMinutes: cookMinutes.value,
			imageUrl: imageKey.value ? `/api/recipe-photos/${imageKey.value}` : imageUrl.value,
			imageKey: imageKey.value,
			sourceUrl: sourceUrl.value,
			steps: steps.map((body, index) => ({ n: index + 1, body })),
			ingredients: filledLines.map(ingredientPayload),
			tags: uniqueTags,
			...nutrition,
		},
	};
}
