/**
 * Turn a fetched recipe page into a draft the form can review.
 * Ingredient lines go through the existing parser and catalogue matcher.
 * This module does not write to the database.
 */

import type { IngredientMatch } from "./ingredientMatcher";
import type { CatalogueIngredient } from "./ingredientMatcher";
import { parseIngredientLines } from "./ingredientParse";
import type { ParsedIngredientLine } from "./ingredientParser";
import { parseRecipeDocument, type ExtractedNutrition, type ExtractedRecipe } from "./recipeJsonLd";
import { fetchRecipeHtml, SafeFetchError, type SafeFetchOptions } from "./safeFetch";

export const RECIPE_IMPORT_NO_RECIPE = "We couldn't find a recipe on that page";

export const RECIPE_IMPORT_MESSAGES = {
	invalidBody: "Request body must be a JSON object",
	urlRequired: "Enter a recipe page link.",
	invalidUrl: "Enter a valid http or https link to a recipe page.",
	blocked: "That link can't be imported.",
	fetchFailed: "We couldn't fetch that page. Check the link and try again.",
	timeout: "We couldn't fetch that page in time. Please try again.",
	tooLarge: "That page is too large to import.",
	notHtml: "That page isn't a recipe page we can read.",
	tooManyRedirects: "That page redirected too many times to import.",
	noRecipe: RECIPE_IMPORT_NO_RECIPE,
	rateLimit: "Too many recipe imports. Please try again later.",
} as const;

export type ImportedIngredient = {
	line: string;
	parsed: ParsedIngredientLine;
	match: IngredientMatch;
};

export type RecipeImportDraft = {
	title: string;
	description: string | null;
	servings: number | null;
	prepMinutes: number | null;
	cookMinutes: number | null;
	steps: { n: number; body: string }[];
	ingredients: ImportedIngredient[];
	nutrition: ExtractedNutrition;
	imageUrl: string | null;
	sourceUrl: string;
	tags: string[];
};

export type RecipeImportFailure = {
	ok: false;
	status: 400 | 422;
	error: string;
};

export function readRecipeImportRequest(body: unknown): { ok: true; url: string } | { ok: false; error: string } {
	if (!body || typeof body !== "object" || Array.isArray(body)) {
		return { ok: false, error: RECIPE_IMPORT_MESSAGES.invalidBody };
	}
	const url = (body as { url?: unknown }).url;
	if (typeof url !== "string" || url.trim().length === 0) {
		return { ok: false, error: RECIPE_IMPORT_MESSAGES.urlRequired };
	}
	return { ok: true, url: url.trim() };
}

export function safeFetchFailure(err: SafeFetchError): RecipeImportFailure {
	switch (err.code) {
		case "blocked":
			return { ok: false, status: 400, error: RECIPE_IMPORT_MESSAGES.blocked };
		case "invalid_url":
			return { ok: false, status: 400, error: RECIPE_IMPORT_MESSAGES.invalidUrl };
		case "timeout":
			return { ok: false, status: 422, error: RECIPE_IMPORT_MESSAGES.timeout };
		case "too_large":
			return { ok: false, status: 422, error: RECIPE_IMPORT_MESSAGES.tooLarge };
		case "bad_content_type":
			return { ok: false, status: 422, error: RECIPE_IMPORT_MESSAGES.notHtml };
		case "too_many_redirects":
			return { ok: false, status: 422, error: RECIPE_IMPORT_MESSAGES.tooManyRedirects };
		default:
			return { ok: false, status: 422, error: RECIPE_IMPORT_MESSAGES.fetchFailed };
	}
}

export function draftFromExtracted(
	extracted: ExtractedRecipe,
	catalogue: readonly CatalogueIngredient[],
	sourceUrl: string,
): RecipeImportDraft {
	const matched = parseIngredientLines(extracted.ingredientLines, catalogue);
	return {
		title: extracted.title,
		description: extracted.description,
		servings: extracted.servings,
		prepMinutes: extracted.prepMinutes,
		cookMinutes: extracted.cookMinutes,
		steps: extracted.steps,
		ingredients: extracted.ingredientLines.map((line, index) => {
			const result = matched[index];
			return {
				line,
				parsed: result?.parsed ?? {
					quantity: null,
					unit: null,
					name: "",
					notes: null,
					original: line,
				},
				match: result?.match ?? {
					ingredientId: null,
					matchedName: null,
					confidence: 0,
					matchType: "none" as const,
				},
			};
		}),
		nutrition: extracted.nutrition,
		imageUrl: extracted.imageUrl,
		sourceUrl,
		tags: extracted.tags,
	};
}

export async function fetchAndParseRecipe(
	url: string,
	options: SafeFetchOptions = {},
): Promise<{ ok: true; extracted: ExtractedRecipe; finalUrl: string } | RecipeImportFailure> {
	let page: { html: string; finalUrl: string };
	try {
		page = await fetchRecipeHtml(url, options);
	} catch (err) {
		if (err instanceof SafeFetchError) return safeFetchFailure(err);
		return { ok: false, status: 422, error: RECIPE_IMPORT_MESSAGES.fetchFailed };
	}

	const extracted = parseRecipeDocument(page.html, page.finalUrl);
	if (!extracted) {
		return { ok: false, status: 422, error: RECIPE_IMPORT_MESSAGES.noRecipe };
	}
	return { ok: true, extracted, finalUrl: page.finalUrl };
}

export async function importRecipeFromUrl(
	url: string,
	catalogue: readonly CatalogueIngredient[],
	options: SafeFetchOptions = {},
): Promise<{ ok: true; draft: RecipeImportDraft } | RecipeImportFailure> {
	const parsed = await fetchAndParseRecipe(url, options);
	if (!parsed.ok) return parsed;
	return { ok: true, draft: draftFromExtracted(parsed.extracted, catalogue, parsed.finalUrl) };
}
