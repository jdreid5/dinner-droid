/**
 * Read a schema.org Recipe out of a fetched HTML page.
 * The input is untrusted text. The result is plain strings and numbers only.
 */

import { IMPORT_LIMITS } from "../import";
import { MAX_INGREDIENT_PARSE_LINE_LENGTH, MAX_INGREDIENT_PARSE_LINES } from "./ingredientParse";
import { USER_RECIPE_LIMITS } from "./userRecipeWrite";
import { capText, sanitizeRecipeText } from "./htmlText";
import { isBlockedHostname, normalizeHostname } from "./safeUrl";

export const RECIPE_IMPORT_DESCRIPTION_MAX = IMPORT_LIMITS.maxNotesLength;

export type ExtractedNutrition = {
	calories: number | null;
	protein: number | null;
	carbohydrate: number | null;
	fat: number | null;
	fibre: number | null;
	salt: number | null;
};

export type ExtractedRecipe = {
	title: string;
	description: string | null;
	servings: number | null;
	prepMinutes: number | null;
	cookMinutes: number | null;
	steps: { n: number; body: string }[];
	ingredientLines: string[];
	nutrition: ExtractedNutrition;
	imageUrl: string | null;
	tags: string[];
};

const EMPTY_NUTRITION: ExtractedNutrition = {
	calories: null,
	protein: null,
	carbohydrate: null,
	fat: null,
	fibre: null,
	salt: null,
};

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function typeNames(type: unknown): string[] {
	const list = Array.isArray(type) ? type : [type];
	const names: string[] = [];
	for (const item of list) {
		if (typeof item !== "string") continue;
		const trimmed = item.trim();
		const slash = trimmed.lastIndexOf("/");
		const hash = trimmed.lastIndexOf("#");
		const name = trimmed.slice(Math.max(slash, hash) + 1).toLowerCase();
		if (name) names.push(name);
	}
	return names;
}

function isType(type: unknown, expected: string): boolean {
	return typeNames(type).includes(expected.toLowerCase());
}

function tryParseJson(raw: string): unknown {
	const decoded = raw
		.replace(/^\uFEFF/, "")
		.replace(/^\s*<!--/, "")
		.replace(/-->\s*$/, "")
		.replace(/^\s*<!\[CDATA\[/, "")
		.replace(/\]\]>\s*$/, "")
		.trim();
	const candidates = [decoded];
	const entities = decoded.replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&#0?39;/g, "'");
	if (entities !== decoded) candidates.push(entities);
	for (const candidate of candidates) {
		try {
			return JSON.parse(candidate) as unknown;
		} catch {
			// The next candidate may be the same document with entities decoded.
		}
	}
	return undefined;
}

export function extractJsonLdBlocks(html: string): unknown[] {
	const blocks: unknown[] = [];
	const pattern = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
	for (const match of html.matchAll(pattern)) {
		const attrs = match[1] ?? "";
		if (!/\btype\s*=\s*(?:"application\/ld\+json"|'application\/ld\+json')/i.test(attrs)) continue;
		const parsed = tryParseJson(match[2] ?? "");
		if (parsed !== undefined) blocks.push(parsed);
	}
	return blocks;
}

function findRecipes(value: unknown, out: Record<string, unknown>[], seen: Set<unknown>, depth: number): void {
	if (depth > 12 || value === null || typeof value !== "object") return;
	if (seen.has(value)) return;
	seen.add(value);
	if (Array.isArray(value)) {
		for (const item of value) findRecipes(item, out, seen, depth + 1);
		return;
	}
	if (!isRecord(value)) return;
	if (isType(value["@type"], "Recipe")) {
		out.push(value);
		return;
	}
	if ("@graph" in value) findRecipes(value["@graph"], out, seen, depth + 1);
	if ("mainEntity" in value) findRecipes(value.mainEntity, out, seen, depth + 1);
	if (isRecord(value.mainEntityOfPage)) findRecipes(value.mainEntityOfPage, out, seen, depth + 1);
}

function inlineText(value: unknown): string | null {
	if (typeof value === "string") {
		const cleaned = sanitizeRecipeText(value, "inline");
		return cleaned.length > 0 ? cleaned : null;
	}
	if (typeof value === "number" && Number.isFinite(value)) return String(value);
	if (Array.isArray(value)) {
		const parts = value.map((item) => inlineText(item)).filter((item): item is string => item !== null);
		return parts.length > 0 ? parts.join(" ") : null;
	}
	if (isRecord(value)) {
		if ("@value" in value) return inlineText(value["@value"]);
		if ("text" in value) return inlineText(value.text);
		if ("name" in value) return inlineText(value.name);
	}
	return null;
}

export function parseIsoDurationMinutes(raw: unknown): number | null {
	if (typeof raw !== "string") return null;
	const match = /^P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$/i.exec(raw.trim());
	if (!match) return null;
	const weeks = Number(match[1] ?? 0);
	const days = Number(match[2] ?? 0);
	const hours = Number(match[3] ?? 0);
	const minutes = Number(match[4] ?? 0);
	const seconds = Number(match[5] ?? 0);
	if (weeks + days + hours + minutes + seconds === 0 && !/T|W|D/i.test(raw)) return null;
	const total = weeks * 7 * 24 * 60 + days * 24 * 60 + hours * 60 + minutes + seconds / 60;
	if (!Number.isFinite(total) || total < 0) return null;
	const rounded = Math.round(total);
	if (total > 0 && rounded === 0) return 1;
	return rounded;
}

function fitMinutes(value: number | null): number | null {
	if (value === null || value < 0 || value > USER_RECIPE_LIMITS.maxCookMinutes) return null;
	return value;
}

function parseServings(value: unknown): number | null {
	if (typeof value === "number" && Number.isInteger(value)) {
		return value >= 1 && value <= USER_RECIPE_LIMITS.maxServings ? value : null;
	}
	if (typeof value === "string") {
		const match = /\d+/.exec(sanitizeRecipeText(value, "inline"));
		if (!match) return null;
		const parsed = Number(match[0]);
		return parsed >= 1 && parsed <= USER_RECIPE_LIMITS.maxServings ? parsed : null;
	}
	if (Array.isArray(value)) {
		for (const item of value) {
			const parsed = parseServings(item);
			if (parsed !== null) return parsed;
		}
		return null;
	}
	if (isRecord(value)) return parseServings(value.value);
	return null;
}

function pushSteps(steps: string[], value: unknown, depth: number): void {
	if (depth > 8 || steps.length >= USER_RECIPE_LIMITS.maxSteps) return;
	if (typeof value === "string") {
		for (const line of sanitizeRecipeText(value, "lines").split("\n")) {
			if (steps.length >= USER_RECIPE_LIMITS.maxSteps) return;
			const cleaned = capText(line, USER_RECIPE_LIMITS.maxStepBodyLength);
			if (cleaned) steps.push(cleaned);
		}
		return;
	}
	if (Array.isArray(value)) {
		for (const item of value) pushSteps(steps, item, depth + 1);
		return;
	}
	if (!isRecord(value)) return;
	if (isType(value["@type"], "HowToSection") || isType(value["@type"], "ItemList")) {
		pushSteps(steps, value.itemListElement ?? value.steps, depth + 1);
		return;
	}
	const text = inlineText(value.text) ?? inlineText(value.name);
	if (text) {
		const cleaned = capText(text, USER_RECIPE_LIMITS.maxStepBodyLength);
		if (cleaned && steps.length < USER_RECIPE_LIMITS.maxSteps) steps.push(cleaned);
		return;
	}
	if ("itemListElement" in value) pushSteps(steps, value.itemListElement, depth + 1);
}

function ingredientLines(value: unknown): string[] {
	const lines: string[] = [];
	const visit = (item: unknown) => {
		if (lines.length >= MAX_INGREDIENT_PARSE_LINES) return;
		if (typeof item === "string") {
			const cleaned = capText(sanitizeRecipeText(item, "inline"), MAX_INGREDIENT_PARSE_LINE_LENGTH);
			if (cleaned) lines.push(cleaned);
			return;
		}
		if (Array.isArray(item)) {
			for (const entry of item) visit(entry);
			return;
		}
		if (isRecord(item)) {
			const text = inlineText(item.text) ?? inlineText(item.name);
			if (text) visit(text);
		}
	};
	visit(value);
	return lines;
}

function collectTags(recipe: Record<string, unknown>): string[] {
	const tags: string[] = [];
	const seen = new Set<string>();
	const add = (value: unknown) => {
		if (tags.length >= USER_RECIPE_LIMITS.maxTags) return;
		if (typeof value === "string") {
			for (const part of value.split(",")) {
				if (tags.length >= USER_RECIPE_LIMITS.maxTags) return;
				const tag = sanitizeRecipeText(part, "inline").toLowerCase();
				if (!tag || tag.length > USER_RECIPE_LIMITS.maxTagLength || seen.has(tag)) continue;
				seen.add(tag);
				tags.push(tag);
			}
			return;
		}
		if (Array.isArray(value)) {
			for (const item of value) add(item);
			return;
		}
		const text = inlineText(value);
		if (text) add(text);
	};
	add(recipe.keywords);
	add(recipe.recipeCategory);
	return tags;
}

function normalizeNumberText(raw: string): string {
	const compact = raw.trim().replace(/\s+/g, "");
	if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(compact)) return compact.replace(/,/g, "");
	if (/^\d+,\d{1,2}$/.test(compact)) return compact.replace(",", ".");
	return compact.replace(/,/g, "");
}

function parseQuantity(raw: unknown): { amount: number; unit: string } | null {
	if (typeof raw === "number" && Number.isFinite(raw)) return { amount: raw, unit: "" };
	if (typeof raw !== "string") return null;
	const match = /^(-?\d[\d.,]*)\s*([a-zA-Z\u00b5\u03bc]+)?$/.exec(sanitizeRecipeText(raw, "inline"));
	if (!match || match[1] === undefined) return null;
	const amount = Number(normalizeNumberText(match[1]));
	if (!Number.isFinite(amount)) return null;
	return { amount, unit: (match[2] ?? "").toLowerCase() };
}

function toGrams(amount: number, unit: string): number | null {
	if (unit === "" || unit === "g" || unit === "gram" || unit === "grams" || unit === "gramme" || unit === "grammes") {
		return amount;
	}
	if (unit === "mg" || unit === "milligram" || unit === "milligrams") return amount / 1000;
	if (unit === "kg" || unit === "kilogram" || unit === "kilograms") return amount * 1000;
	if (unit === "ug" || unit === "mcg" || unit === "µg" || unit === "μg") return amount / 1_000_000;
	return null;
}

function toKcal(amount: number, unit: string): number | null {
	if (unit === "" || unit === "kcal" || unit === "cal" || unit === "calorie" || unit === "calories") return amount;
	if (unit === "kj" || unit === "kilojoule" || unit === "kilojoules") return amount / 4.184;
	return null;
}

function fitMacro(value: number | null): number | null {
	if (value === null || !Number.isFinite(value) || value < 0 || value > USER_RECIPE_LIMITS.maxMacro) return null;
	return Math.round(value * 100) / 100;
}

function fitCalories(value: number | null): number | null {
	if (value === null || !Number.isFinite(value) || value < 0 || value > USER_RECIPE_LIMITS.maxCalories) return null;
	return Math.round(value);
}

function nutritionValue(source: Record<string, unknown>, keys: readonly string[]): unknown {
	for (const key of keys) {
		if (source[key] !== undefined && source[key] !== null && source[key] !== "") return source[key];
	}
	return undefined;
}

function parseNutrition(value: unknown): ExtractedNutrition {
	const source = Array.isArray(value) ? value.find((item) => isRecord(item)) : value;
	if (!isRecord(source)) return { ...EMPTY_NUTRITION };

	const calories = parseQuantity(nutritionValue(source, ["calories", "calorieContent"]));
	const protein = parseQuantity(nutritionValue(source, ["proteinContent"]));
	const carbohydrate = parseQuantity(nutritionValue(source, ["carbohydrateContent"]));
	const fat = parseQuantity(nutritionValue(source, ["fatContent"]));
	const fibre = parseQuantity(nutritionValue(source, ["fiberContent", "fibreContent"]));
	const salt = parseQuantity(nutritionValue(source, ["saltContent"]));
	const sodium = parseQuantity(nutritionValue(source, ["sodiumContent"]));

	let saltGrams: number | null = null;
	if (salt) {
		saltGrams = toGrams(salt.amount, salt.unit);
	} else if (sodium) {
		const unit = sodium.unit === "" && sodium.amount > 20 ? "mg" : sodium.unit;
		const grams = toGrams(sodium.amount, unit);
		saltGrams = grams === null ? null : grams * 2.5;
	}

	return {
		calories: fitCalories(calories ? toKcal(calories.amount, calories.unit) : null),
		protein: fitMacro(protein ? toGrams(protein.amount, protein.unit) : null),
		carbohydrate: fitMacro(carbohydrate ? toGrams(carbohydrate.amount, carbohydrate.unit) : null),
		fat: fitMacro(fat ? toGrams(fat.amount, fat.unit) : null),
		fibre: fitMacro(fibre ? toGrams(fibre.amount, fibre.unit) : null),
		salt: fitMacro(saltGrams),
	};
}

function httpsImageUrl(raw: string, baseUrl: string): string | null {
	const trimmed = raw.trim();
	if (!trimmed || /[\u0000-\u001F\u007F]/.test(trimmed)) return null;
	let parsed: URL;
	try {
		parsed = new URL(trimmed, baseUrl);
	} catch {
		return null;
	}
	if (parsed.protocol !== "https:" || parsed.username !== "" || parsed.password !== "") return null;
	if (parsed.port !== "" && parsed.port !== "443") return null;
	const hostname = normalizeHostname(parsed.hostname);
	if (!hostname || isBlockedHostname(hostname)) return null;
	const href = `${parsed.origin}${parsed.pathname}${parsed.search}`;
	if (href.length > USER_RECIPE_LIMITS.maxUrlLength) return null;
	return href;
}

function collectImageUrls(value: unknown, found: string[]): void {
	if (typeof value === "string") {
		found.push(value);
		return;
	}
	if (Array.isArray(value)) {
		for (const item of value) collectImageUrls(item, found);
		return;
	}
	if (!isRecord(value)) return;
	if (typeof value.url === "string" || Array.isArray(value.url)) collectImageUrls(value.url, found);
	if (typeof value.contentUrl === "string") found.push(value.contentUrl);
}

function firstHttpsImage(value: unknown, baseUrl: string): string | null {
	const found: string[] = [];
	collectImageUrls(value, found);
	for (const candidate of found) {
		const image = httpsImageUrl(candidate, baseUrl);
		if (image) return image;
	}
	return null;
}

function recipeFromNode(recipe: Record<string, unknown>, pageUrl: string): ExtractedRecipe | null {
	const title = capText(inlineText(recipe.name) ?? "", USER_RECIPE_LIMITS.maxTitleLength);
	if (!title) return null;
	const descriptionText = inlineText(recipe.description);
	const steps: string[] = [];
	pushSteps(steps, recipe.recipeInstructions, 0);
	const prep = fitMinutes(parseIsoDurationMinutes(recipe.prepTime));
	const cook = fitMinutes(parseIsoDurationMinutes(recipe.cookTime));
	const total = fitMinutes(parseIsoDurationMinutes(recipe.totalTime));
	let prepMinutes = prep;
	let cookMinutes = cook;
	if (cookMinutes === null && prepMinutes === null) {
		cookMinutes = total;
	} else if (cookMinutes === null && prepMinutes !== null && total !== null && total >= prepMinutes) {
		cookMinutes = fitMinutes(total - prepMinutes);
	}
	return {
		title,
		description: descriptionText ? capText(descriptionText, RECIPE_IMPORT_DESCRIPTION_MAX) : null,
		servings: parseServings(recipe.recipeYield),
		prepMinutes,
		cookMinutes,
		steps: steps.map((body, index) => ({ n: index + 1, body })),
		ingredientLines: ingredientLines(recipe.recipeIngredient),
		nutrition: parseNutrition(recipe.nutrition),
		imageUrl: firstHttpsImage(recipe.image, pageUrl),
		tags: collectTags(recipe),
	};
}

export function parseRecipeDocument(html: string, pageUrl: string): ExtractedRecipe | null {
	const recipes: Record<string, unknown>[] = [];
	const seen = new Set<unknown>();
	for (const block of extractJsonLdBlocks(html)) {
		findRecipes(block, recipes, seen, 0);
	}
	for (const recipe of recipes) {
		const extracted = recipeFromNode(recipe, pageUrl);
		if (extracted) return extracted;
	}
	return null;
}
