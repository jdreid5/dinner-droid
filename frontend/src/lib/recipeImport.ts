import type { Recipe } from "@/app/types/recipe";
import {
	RECIPE_FORM_LIMITS,
	emptyLine,
	nextLineKey,
	type FormLine,
	type IngredientMatchState,
} from "@/lib/recipeForm";

export type RecipeImportDraft = {
	title: string;
	description: string | null;
	servings: number | null;
	prepMinutes: number | null;
	cookMinutes: number | null;
	steps: { n: number; body: string }[];
	ingredients: {
		line: string;
		parsed: { name: string };
		match: {
			ingredientId: number | null;
			matchedName: string | null;
			matchType: string;
		};
	}[];
	nutrition: {
		calories: number | null;
		protein: number | null;
		carbohydrate: number | null;
		fat: number | null;
		fibre: number | null;
		salt: number | null;
	};
	imageUrl: string | null;
	sourceUrl: string;
	tags: string[];
};

export function importSourceDomain(sourceUrl: string): string | null {
	try {
		const host = new URL(sourceUrl).hostname.replace(/\.+$/, "").replace(/^www\./, "");
		return host.length > 0 ? host : null;
	} catch {
		return null;
	}
}

/** Safe href for linking back to an original recipe page. Other schemes are dropped. */
export function safeSourceHref(sourceUrl: string | null | undefined): string | null {
	if (typeof sourceUrl !== "string") return null;
	const trimmed = sourceUrl.trim();
	if (!trimmed || trimmed.length > RECIPE_FORM_LIMITS.maxUrlLength) return null;
	if (/[\u0000-\u001F\u007F]/.test(trimmed)) return null;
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

/** The form has one time field, so prep and cook are added together for review. */
export function cookMinutesFromImport(prepMinutes: number | null, cookMinutes: number | null): number | null {
	if (prepMinutes == null && cookMinutes == null) return null;
	const total = (prepMinutes ?? 0) + (cookMinutes ?? 0);
	if (!Number.isFinite(total) || total < 0) return null;
	const rounded = Math.round(total);
	if (rounded > RECIPE_FORM_LIMITS.maxCookMinutes) return RECIPE_FORM_LIMITS.maxCookMinutes;
	return rounded;
}

function linkedImageUrl(raw: string | null): string | null {
	if (!raw) return null;
	try {
		const parsed = new URL(raw);
		if (parsed.protocol !== "https:" || parsed.username !== "" || parsed.password !== "") return null;
		return raw;
	} catch {
		return null;
	}
}

export function formStateFromImport(draft: RecipeImportDraft): {
	initial: Recipe;
	lines: FormLine[];
	matches: Record<string, IngredientMatchState>;
	sourceNote: string | null;
} {
	const lines: FormLine[] =
		draft.ingredients.length > 0
			? draft.ingredients.map((item) => ({
					key: nextLineKey(),
					text: item.line,
					resolution: { kind: "auto" },
				}))
			: [emptyLine()];
	const matches: Record<string, IngredientMatchState> = {};
	draft.ingredients.forEach((item, index) => {
		const line = lines[index];
		if (!line || line.text.trim().length === 0) return;
		matches[line.key] = {
			matchType: item.match.matchType,
			ingredientId: item.match.ingredientId,
			matchedName: item.match.matchedName,
			parsedName: item.parsed.name,
		};
	});
	const domain = importSourceDomain(draft.sourceUrl);
	return {
		sourceNote: domain ? `Imported from ${domain}` : null,
		lines,
		matches,
		initial: {
			id: 0,
			title: draft.title,
			sourceUrl: draft.sourceUrl,
			imageUrl: linkedImageUrl(draft.imageUrl),
			servings: draft.servings,
			cookMinutes: cookMinutesFromImport(draft.prepMinutes, draft.cookMinutes),
			tags: draft.tags,
			steps: draft.steps,
			notes: draft.description,
			calories: draft.nutrition.calories,
			protein: draft.nutrition.protein,
			carbohydrate: draft.nutrition.carbohydrate,
			fat: draft.nutrition.fat,
			fibre: draft.nutrition.fibre,
			salt: draft.nutrition.salt,
		},
	};
}
