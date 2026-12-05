import { createHash, timingSafeEqual } from "crypto";
import express, { NextFunction, Request, Response, Router } from "express";
import type { PrismaClient } from "./generated/prisma/client";

export const IMPORT_BODY_LIMIT = "100kb";

export const IMPORT_LIMITS = {
	maxTitleLength: 200,
	maxUrlLength: 2048,
	maxNotesLength: 5000,
	maxTags: 30,
	maxTagLength: 50,
	maxSteps: 50,
	maxStepBodyLength: 2000,
	maxStepNumber: 500,
	maxIngredients: 100,
	maxIngredientNameLength: 150,
	maxIngredientUnitLength: 30,
	maxIngredientAltTextLength: 250,
	maxServings: 100,
	maxCookMinutes: 10080,
	maxCalories: 50000,
	maxMacroValue: 10000,
	maxIngredientQty: 100000,
} as const;

export type ValidatedStep = {
	n: number;
	body: string;
	imageUrl: string | null;
};

export type ValidatedIngredient = {
	name: string;
	qty: number | null;
	unit: string | null;
	altText: string | null;
	isPantry: boolean;
};

export type ValidatedImportPayload = {
	title: string;
	sourceUrl: string | null;
	imageUrl: string | null;
	tags: string[];
	servings: number | null;
	cookMinutes: number | null;
	calories: number | null;
	protein: number | null;
	carbohydrate: number | null;
	fat: number | null;
	fibre: number | null;
	salt: number | null;
	notes: string | null;
	steps: ValidatedStep[];
	ingredients: ValidatedIngredient[];
};

export type ValidationResult<T> =
	| { ok: true; data: T }
	| { ok: false; error: string };

export type ImportRouterDeps = {
	prisma: PrismaClient;
	indexRecipeSafe: (prisma: PrismaClient, recipeId: number) => Promise<void>;
	getImportApiKey?: () => string | undefined;
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validateOptionalUrl(
	value: unknown,
	fieldName: string,
): { ok: true; value: string | null } | { ok: false; error: string } {
	if (value === undefined || value === null) {
		return { ok: true, value: null };
	}
	if (typeof value !== "string") {
		return { ok: false, error: `${fieldName} must be a string` };
	}
	if (/[\u0000-\u001F\u007F]/.test(value)) {
		return {
			ok: false,
			error: `${fieldName} must be a valid http or https URL`,
		};
	}
	const trimmed = value.trim();
	if (trimmed.length === 0 || trimmed.length > IMPORT_LIMITS.maxUrlLength) {
		return {
			ok: false,
			error: `${fieldName} must be a valid http or https URL (max ${IMPORT_LIMITS.maxUrlLength} characters)`,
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
			return {
				ok: false,
				error: `${fieldName} must be a valid http or https URL`,
			};
		}
		return { ok: true, value: trimmed };
	} catch {
		return {
			ok: false,
			error: `${fieldName} must be a valid http or https URL`,
		};
	}
}

function validateOptionalInt(
	value: unknown,
	fieldName: string,
	min: number,
	max: number,
): { ok: true; value: number | null } | { ok: false; error: string } {
	if (value === undefined || value === null) {
		return { ok: true, value: null };
	}
	if (
		typeof value !== "number" ||
		!Number.isInteger(value) ||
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

function validateOptionalFloat(
	value: unknown,
	fieldName: string,
	min: number,
	max: number,
): { ok: true; value: number | null } | { ok: false; error: string } {
	if (value === undefined || value === null) {
		return { ok: true, value: null };
	}
	if (
		typeof value !== "number" ||
		!Number.isFinite(value) ||
		value < min ||
		value > max
	) {
		return {
			ok: false,
			error: `${fieldName} must be a finite number between ${min} and ${max}`,
		};
	}
	return { ok: true, value };
}

function validateOptionalString(
	value: unknown,
	fieldName: string,
	maxLength: number,
): { ok: true; value: string | null } | { ok: false; error: string } {
	if (value === undefined || value === null) {
		return { ok: true, value: null };
	}
	if (typeof value !== "string") {
		return { ok: false, error: `${fieldName} must be a string` };
	}
	const trimmed = value.trim();
	if (trimmed.length > maxLength) {
		return {
			ok: false,
			error: `${fieldName} must be at most ${maxLength} characters`,
		};
	}
	return { ok: true, value: trimmed.length === 0 ? null : trimmed };
}

export function validateImportPayload(
	body: unknown,
): ValidationResult<ValidatedImportPayload> {
	if (!isPlainObject(body)) {
		return { ok: false, error: "Request body must be a JSON object" };
	}

	if (typeof body.title !== "string" || body.title.trim().length === 0) {
		return { ok: false, error: "title is required (non-empty string)" };
	}
	const title = body.title.trim();
	if (title.length > IMPORT_LIMITS.maxTitleLength) {
		return {
			ok: false,
			error: `title must be at most ${IMPORT_LIMITS.maxTitleLength} characters`,
		};
	}

	const sourceUrlRes = validateOptionalUrl(body.sourceUrl, "sourceUrl");
	if (!sourceUrlRes.ok) return sourceUrlRes;

	const imageUrlRes = validateOptionalUrl(body.imageUrl, "imageUrl");
	if (!imageUrlRes.ok) return imageUrlRes;

	const notesRes = validateOptionalString(
		body.notes,
		"notes",
		IMPORT_LIMITS.maxNotesLength,
	);
	if (!notesRes.ok) return notesRes;

	const servingsRes = validateOptionalInt(
		body.servings,
		"servings",
		1,
		IMPORT_LIMITS.maxServings,
	);
	if (!servingsRes.ok) return servingsRes;

	const cookMinutesRes = validateOptionalInt(
		body.cookMinutes,
		"cookMinutes",
		0,
		IMPORT_LIMITS.maxCookMinutes,
	);
	if (!cookMinutesRes.ok) return cookMinutesRes;

	const caloriesRes = validateOptionalInt(
		body.calories,
		"calories",
		0,
		IMPORT_LIMITS.maxCalories,
	);
	if (!caloriesRes.ok) return caloriesRes;

	const proteinRes = validateOptionalFloat(
		body.protein,
		"protein",
		0,
		IMPORT_LIMITS.maxMacroValue,
	);
	if (!proteinRes.ok) return proteinRes;

	const carbohydrateRes = validateOptionalFloat(
		body.carbohydrate,
		"carbohydrate",
		0,
		IMPORT_LIMITS.maxMacroValue,
	);
	if (!carbohydrateRes.ok) return carbohydrateRes;

	const fatRes = validateOptionalFloat(
		body.fat,
		"fat",
		0,
		IMPORT_LIMITS.maxMacroValue,
	);
	if (!fatRes.ok) return fatRes;

	const fibreRes = validateOptionalFloat(
		body.fibre,
		"fibre",
		0,
		IMPORT_LIMITS.maxMacroValue,
	);
	if (!fibreRes.ok) return fibreRes;

	const saltRes = validateOptionalFloat(
		body.salt,
		"salt",
		0,
		IMPORT_LIMITS.maxMacroValue,
	);
	if (!saltRes.ok) return saltRes;

	// Tags
	const tagSet = new Set<string>();
	if (body.tags !== undefined && body.tags !== null) {
		if (!Array.isArray(body.tags)) {
			return { ok: false, error: "tags must be an array of strings" };
		}
		if (body.tags.length > IMPORT_LIMITS.maxTags) {
			return {
				ok: false,
				error: `tags must contain at most ${IMPORT_LIMITS.maxTags} items`,
			};
		}
		for (const [idx, rawTag] of body.tags.entries()) {
			if (typeof rawTag !== "string") {
				return { ok: false, error: `tags[${idx}] must be a string` };
			}
			const normalized = rawTag.trim().toLowerCase();
			if (normalized.length === 0) {
				return { ok: false, error: `tags[${idx}] must not be empty` };
			}
			if (normalized.length > IMPORT_LIMITS.maxTagLength) {
				return {
					ok: false,
					error: `tags[${idx}] must be at most ${IMPORT_LIMITS.maxTagLength} characters`,
				};
			}
			tagSet.add(normalized);
		}
	}

	// Steps
	const steps: ValidatedStep[] = [];
	if (body.steps !== undefined && body.steps !== null) {
		if (!Array.isArray(body.steps)) {
			return { ok: false, error: "steps must be an array" };
		}
		if (body.steps.length > IMPORT_LIMITS.maxSteps) {
			return {
				ok: false,
				error: `steps must contain at most ${IMPORT_LIMITS.maxSteps} items`,
			};
		}
		const seenStepNumbers = new Set<number>();
		for (const [idx, rawStep] of body.steps.entries()) {
			if (!isPlainObject(rawStep)) {
				return { ok: false, error: `steps[${idx}] must be an object` };
			}
			if (
				typeof rawStep.n !== "number" ||
				!Number.isInteger(rawStep.n) ||
				rawStep.n < 1 ||
				rawStep.n > IMPORT_LIMITS.maxStepNumber
			) {
				return {
					ok: false,
					error: `steps[${idx}].n must be an integer between 1 and ${IMPORT_LIMITS.maxStepNumber}`,
				};
			}
			if (seenStepNumbers.has(rawStep.n)) {
				return {
					ok: false,
					error: `steps[${idx}].n duplicates step number ${rawStep.n}`,
				};
			}
			seenStepNumbers.add(rawStep.n);

			if (
				typeof rawStep.body !== "string" ||
				rawStep.body.trim().length === 0
			) {
				return {
					ok: false,
					error: `steps[${idx}].body is required (non-empty string)`,
				};
			}
			const stepBody = rawStep.body.trim();
			if (stepBody.length > IMPORT_LIMITS.maxStepBodyLength) {
				return {
					ok: false,
					error: `steps[${idx}].body must be at most ${IMPORT_LIMITS.maxStepBodyLength} characters`,
				};
			}

			const stepImageRes = validateOptionalUrl(
				rawStep.imageUrl,
				`steps[${idx}].imageUrl`,
			);
			if (!stepImageRes.ok) return stepImageRes;

			steps.push({
				n: rawStep.n,
				body: stepBody,
				imageUrl: stepImageRes.value,
			});
		}
	}

	// Ingredients
	const ingredients: ValidatedIngredient[] = [];
	if (body.ingredients !== undefined && body.ingredients !== null) {
		if (!Array.isArray(body.ingredients)) {
			return { ok: false, error: "ingredients must be an array" };
		}
		if (body.ingredients.length > IMPORT_LIMITS.maxIngredients) {
			return {
				ok: false,
				error: `ingredients must contain at most ${IMPORT_LIMITS.maxIngredients} items`,
			};
		}
		for (const [idx, rawIng] of body.ingredients.entries()) {
			if (!isPlainObject(rawIng)) {
				return { ok: false, error: `ingredients[${idx}] must be an object` };
			}
			if (
				typeof rawIng.name !== "string" ||
				rawIng.name.trim().length === 0
			) {
				return {
					ok: false,
					error: `ingredients[${idx}].name is required (non-empty string)`,
				};
			}
			const name = rawIng.name.trim().toLowerCase();
			if (name.length > IMPORT_LIMITS.maxIngredientNameLength) {
				return {
					ok: false,
					error: `ingredients[${idx}].name must be at most ${IMPORT_LIMITS.maxIngredientNameLength} characters`,
				};
			}

			const qtyRes = validateOptionalFloat(
				rawIng.qty,
				`ingredients[${idx}].qty`,
				0,
				IMPORT_LIMITS.maxIngredientQty,
			);
			if (!qtyRes.ok) return qtyRes;

			const unitRes = validateOptionalString(
				rawIng.unit,
				`ingredients[${idx}].unit`,
				IMPORT_LIMITS.maxIngredientUnitLength,
			);
			if (!unitRes.ok) return unitRes;

			const altTextRes = validateOptionalString(
				rawIng.altText,
				`ingredients[${idx}].altText`,
				IMPORT_LIMITS.maxIngredientAltTextLength,
			);
			if (!altTextRes.ok) return altTextRes;

			if (
				rawIng.isPantry !== undefined &&
				rawIng.isPantry !== null &&
				typeof rawIng.isPantry !== "boolean"
			) {
				return {
					ok: false,
					error: `ingredients[${idx}].isPantry must be a boolean`,
				};
			}

			ingredients.push({
				name,
				qty: qtyRes.value,
				unit: unitRes.value ? unitRes.value.toLowerCase() : null,
				altText: altTextRes.value,
				isPantry: rawIng.isPantry === true,
			});
		}
	}

	return {
		ok: true,
		data: {
			title,
			sourceUrl: sourceUrlRes.value,
			imageUrl: imageUrlRes.value,
			tags: Array.from(tagSet),
			servings: servingsRes.value,
			cookMinutes: cookMinutesRes.value,
			calories: caloriesRes.value,
			protein: proteinRes.value,
			carbohydrate: carbohydrateRes.value,
			fat: fatRes.value,
			fibre: fibreRes.value,
			salt: saltRes.value,
			notes: notesRes.value,
			steps,
			ingredients,
		},
	};
}

export function createImportAuthMiddleware(
	getSecret: () => string | undefined = () => process.env.IMPORT_API_KEY,
) {
	return (req: Request, res: Response, next: NextFunction): void => {
		const expectedSecret = getSecret()?.trim();
		if (!expectedSecret) {
			res.status(503).json({
				ok: false,
				error: "Import endpoint is not configured",
			});
			return;
		}

		const authHeader = req.headers.authorization;
		if (typeof authHeader !== "string") {
			res.status(401).json({ ok: false, error: "Unauthorized" });
			return;
		}

		const match = /^Bearer\s+(\S+)$/i.exec(authHeader.trim());
		if (!match || !match[1]) {
			res.status(401).json({ ok: false, error: "Unauthorized" });
			return;
		}

		// Hash both values before timingSafeEqual so buffers are always equal length
		const expectedHash = createHash("sha256").update(expectedSecret).digest();
		const providedHash = createHash("sha256").update(match[1]).digest();

		if (!timingSafeEqual(expectedHash, providedHash)) {
			res.status(401).json({ ok: false, error: "Unauthorized" });
			return;
		}

		next();
	};
}

export function createImportRouter({
	prisma,
	indexRecipeSafe,
	getImportApiKey,
}: ImportRouterDeps): Router {
	const router = Router();
	const requireImportSecret = createImportAuthMiddleware(getImportApiKey);
	const importJsonParser = express.json({ limit: IMPORT_BODY_LIMIT });

	router.post(
		"/",
		requireImportSecret,
		importJsonParser,
		async (req: Request, res: Response) => {
			try {
				const validation = validateImportPayload(req.body);
				if (!validation.ok) {
					return res.status(400).json({ ok: false, error: validation.error });
				}

				const payload = validation.data;

				// 1) Upsert tags
				const tagRows: { id: number }[] = [];
				for (const slug of payload.tags) {
					const t = await prisma.tag.upsert({
						where: { slug },
						update: {},
						create: { slug, label: slug },
						select: { id: true },
					});
					tagRows.push(t);
				}

				// 2) Upsert ingredients (canonicalised by lower-cased name)
				const ingIds: Record<string, number> = {};
				for (const it of payload.ingredients) {
					const ing = await prisma.ingredient.upsert({
						where: { name: it.name },
						update: { isPantry: it.isPantry },
						create: { name: it.name, isPantry: it.isPantry },
						select: { id: true },
					});
					ingIds[it.name] = ing.id;
				}

				// 3) Create recipe + steps
				const recipe = await prisma.recipe.create({
					data: {
						title: payload.title,
						sourceUrl: payload.sourceUrl,
						imageUrl: payload.imageUrl,
						servings: payload.servings,
						cookMinutes: payload.cookMinutes,
						calories: payload.calories,
						protein: payload.protein,
						carbohydrate: payload.carbohydrate,
						fat: payload.fat,
						fibre: payload.fibre,
						salt: payload.salt,
						notes: payload.notes,
						steps: {
							create: payload.steps.map((s) => ({
								n: s.n,
								body: s.body,
								imageUrl: s.imageUrl,
							})),
						},
					},
					select: { id: true, title: true },
				});

				// 4) Link tags
				for (const t of tagRows) {
					await prisma.recipeTag.create({
						data: { recipeId: recipe.id, tagId: t.id },
					});
				}

				// 5) Link ingredients with quantities (dedupe by ingredientId; merge units)
				type Group = {
					ingredientId: number;
					qty: number | null;
					unit: string | null;
					altText: string | null;
				};

				const byId = new Map<number, Group>();

				for (const it of payload.ingredients) {
					const ingredientId = ingIds[it.name];
					if (!ingredientId) continue;

					const qtyNum = it.qty;
					const unit = it.unit;
					const lineText =
						it.altText ??
						(qtyNum != null
							? `${qtyNum}${unit ? " " + unit : ""} ${it.name}`
							: it.name);

					const prev = byId.get(ingredientId);
					if (!prev) {
						byId.set(ingredientId, {
							ingredientId,
							qty: qtyNum,
							unit,
							altText: lineText,
						});
					} else if (
						prev.unit &&
						unit &&
						prev.unit === unit &&
						prev.qty != null &&
						qtyNum != null
					) {
						prev.qty += qtyNum;
					} else {
						prev.unit = null;
						prev.qty = null;
						prev.altText = prev.altText
							? `${prev.altText}; ${lineText}`
							: lineText;
					}
				}

				for (const g of byId.values()) {
					await prisma.recipeIngredient.upsert({
						where: {
							recipeId_ingredientId: {
								recipeId: recipe.id,
								ingredientId: g.ingredientId,
							},
						},
						update: {
							qty: g.qty,
							unit: g.unit,
							altText: g.altText,
						},
						create: {
							recipeId: recipe.id,
							ingredientId: g.ingredientId,
							qty: g.qty,
							unit: g.unit,
							altText: g.altText,
						},
					});
				}

				await indexRecipeSafe(prisma, recipe.id);

				return res.json({ ok: true, recipeId: recipe.id, title: recipe.title });
			} catch (err: unknown) {
				console.error(err);
				return res.status(500).json({ ok: false, error: "Server error" });
			}
		},
	);

	router.use(
		(
			err: { status?: number; type?: string } | null,
			_req: Request,
			res: Response,
			next: NextFunction,
		) => {
			if (!err) {
				next();
				return;
			}
			if (err.type === "entity.too.large" || err.status === 413) {
				res.status(413).json({ ok: false, error: "Request body too large" });
				return;
			}
			if (err.type === "entity.parse.failed" || err.status === 400) {
				res.status(400).json({ ok: false, error: "Invalid JSON body" });
				return;
			}
			next(err);
		},
	);

	return router;
}
