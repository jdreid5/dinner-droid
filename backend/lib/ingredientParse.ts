/**
 * Validate a parse request and pair each line with a catalogue match.
 * Read-only: nothing here writes to the database.
 */

import { matchIngredient, type CatalogueIngredient, type IngredientMatch } from "./ingredientMatcher";
import { parseIngredientLine, type ParsedIngredientLine } from "./ingredientParser";

export const MAX_INGREDIENT_PARSE_LINES = 100;
export const MAX_INGREDIENT_PARSE_LINE_LENGTH = 300;

export type IngredientParseResult = {
	parsed: ParsedIngredientLine;
	match: IngredientMatch;
};

export type IngredientParseValidation =
	| { ok: true; lines: string[] }
	| { ok: false; error: string };

export function validateIngredientParseBody(body: unknown): IngredientParseValidation {
	if (!body || typeof body !== "object" || Array.isArray(body)) {
		return { ok: false, error: "Invalid request body" };
	}

	const lines = (body as { lines?: unknown }).lines;
	if (!Array.isArray(lines)) {
		return { ok: false, error: "lines must be an array of strings" };
	}
	if (lines.length > MAX_INGREDIENT_PARSE_LINES) {
		return { ok: false, error: `lines cannot exceed ${MAX_INGREDIENT_PARSE_LINES} items` };
	}

	const checked: string[] = [];
	for (const line of lines) {
		if (typeof line !== "string") {
			return { ok: false, error: "lines must be an array of strings" };
		}
		if (line.length > MAX_INGREDIENT_PARSE_LINE_LENGTH) {
			return {
				ok: false,
				error: `each line must be at most ${MAX_INGREDIENT_PARSE_LINE_LENGTH} characters`,
			};
		}
		checked.push(line);
	}

	return { ok: true, lines: checked };
}

export function parseIngredientLines(
	lines: readonly string[],
	catalogue: readonly CatalogueIngredient[],
): IngredientParseResult[] {
	return lines.map((line) => {
		const parsed = parseIngredientLine(line);
		return {
			parsed,
			match: matchIngredient(parsed.name, catalogue),
		};
	});
}
