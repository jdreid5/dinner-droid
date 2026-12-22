"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import type { Recipe } from "@/app/types/recipe";
import { Button, Input, SectionHeading, Textarea } from "@/app/components/ui";
import {
	ApiError,
	createRecipe,
	deleteRecipePhoto,
	getUserFacingErrorMessage,
	parseIngredientLines,
	searchIngredients,
	updateRecipe,
	uploadRecipePhoto,
	type IngredientSearchHit,
} from "@/lib/api";
import {
	NUTRITION_INPUTS,
	RECIPE_PHOTO_ACCEPT,
	emptyLine,
	imagePreviewSrc,
	isUploadedRecipePhotoPath,
	lineNeedsChoice,
	linesFromIngredients,
	recipePhotoFileError,
	validateRecipeForm,
	type FormLine,
	type IngredientMatchState,
	type NutritionInputKey,
	type RecipeFormValues,
} from "@/lib/recipeForm";
import RecipePhoto from "@/app/components/RecipePhoto";
import { importSourceDomain, safeSourceHref } from "@/lib/recipeImport";

type RecipeFormProps = {
	mode: "create" | "edit";
	recipeId?: number;
	initial?: Recipe;
	initialLines?: FormLine[];
	initialMatches?: Record<string, IngredientMatchState>;
	sourceNote?: string | null;
	parseDelayMs?: number;
};

function nutritionFromRecipe(recipe: Recipe | undefined): Record<NutritionInputKey, string> {
	return {
		calories: recipe?.calories == null ? "" : String(recipe.calories),
		protein: recipe?.protein == null ? "" : String(recipe.protein),
		carbohydrate: recipe?.carbohydrate == null ? "" : String(recipe.carbohydrate),
		fat: recipe?.fat == null ? "" : String(recipe.fat),
		fibre: recipe?.fibre == null ? "" : String(recipe.fibre),
		salt: recipe?.salt == null ? "" : String(recipe.salt),
	};
}

function unmatchedIndexes(error: unknown): number[] | null {
	if (!(error instanceof ApiError) || error.status !== 400) return null;
	try {
		const body = JSON.parse(error.body) as { unmatched?: { index?: unknown }[] };
		if (!Array.isArray(body.unmatched)) return null;
		return body.unmatched.flatMap((item) =>
			typeof item?.index === "number" ? [item.index] : [],
		);
	} catch {
		return null;
	}
}

function FieldError({ id, message }: { id: string; message?: string }) {
	if (!message) return null;
	return (
		<p id={id} role="alert" className="mt-1 text-sm text-red-600 dark:text-red-400">
			{message}
		</p>
	);
}

export default function RecipeForm({
	mode,
	recipeId,
	initial,
	initialLines,
	initialMatches,
	sourceNote,
	parseDelayMs = 350,
}: RecipeFormProps) {
	const router = useRouter();
	const [title, setTitle] = useState(initial?.title ?? "");
	const [servings, setServings] = useState(
		initial?.servings == null ? "" : String(initial.servings),
	);
	const [cookMinutes, setCookMinutes] = useState(
		initial?.cookMinutes == null ? "" : String(initial.cookMinutes),
	);
	const [imageUrl, setImageUrl] = useState(
		initial?.imageKey ? "" : (initial?.imageUrl ?? ""),
	);
	const [imageKey, setImageKey] = useState(initial?.imageKey ?? "");
	const [unsavedUploadKey, setUnsavedUploadKey] = useState("");
	const [uploadedPreview, setUploadedPreview] = useState(
		initial?.imageKey ? (initial.imageUrl ?? "") : "",
	);
	const [localPreview, setLocalPreview] = useState<string | null>(null);
	const [uploadProgress, setUploadProgress] = useState<number | null>(null);
	const [uploadError, setUploadError] = useState<string | null>(null);
	const [sourceUrl, setSourceUrl] = useState(initial?.sourceUrl ?? "");
	const [tags, setTags] = useState((initial?.tags ?? []).join(", "));
	const [steps, setSteps] = useState<string[]>(() => {
		const bodies = initial?.steps?.map((step) => step.body) ?? [];
		return bodies.length > 0 ? bodies : [""];
	});
	const [lines, setLines] = useState<FormLine[]>(
		() => initialLines ?? linesFromIngredients(initial?.ingredients),
	);
	const [nutrition, setNutrition] = useState(() => nutritionFromRecipe(initial));
	const [matches, setMatches] = useState<Record<string, IngredientMatchState>>(() => initialMatches ?? {});
	const [forced, setForced] = useState<Set<string>>(new Set());
	const [errors, setErrors] = useState<Record<string, string>>({});
	const [formError, setFormError] = useState<string | null>(null);
	const [parsing, setParsing] = useState(false);
	const [submitting, setSubmitting] = useState(false);
	const [searchKey, setSearchKey] = useState<string | null>(null);
	const [searchQuery, setSearchQuery] = useState("");
	const [searchResults, setSearchResults] = useState<IngredientSearchHit[]>([]);
	const [searching, setSearching] = useState(false);
	const [searchError, setSearchError] = useState<string | null>(null);

	useEffect(() => {
		let cancelled = false;
		const handle = setTimeout(() => {
			void (async () => {
				const targets = lines.filter((line) => line.text.trim());
				if (targets.length === 0) {
					if (!cancelled) {
						setMatches({});
						setParsing(false);
					}
					return;
				}
				setParsing(true);
				try {
					const results = await parseIngredientLines(targets.map((line) => line.text));
					if (cancelled) return;
					const next: Record<string, IngredientMatchState> = {};
					targets.forEach((line, index) => {
						const result = results[index];
						if (!result) return;
						next[line.key] = {
							matchType: result.match.matchType,
							ingredientId: result.match.ingredientId,
							matchedName: result.match.matchedName,
							parsedName: result.parsed.name,
						};
					});
					setMatches(next);
				} catch (error) {
					if (!cancelled) {
						setFormError(getUserFacingErrorMessage(error, "Could not check ingredients"));
					}
				} finally {
					if (!cancelled) setParsing(false);
				}
			})();
		}, parseDelayMs);
		return () => {
			cancelled = true;
			clearTimeout(handle);
		};
	}, [lines, parseDelayMs]);

	useEffect(() => {
		if (!searchKey) return;
		const query = searchQuery.trim();
		if (!query) {
			setSearchResults([]);
			setSearching(false);
			setSearchError(null);
			return;
		}
		let cancelled = false;
		const handle = setTimeout(() => {
			void (async () => {
				setSearching(true);
				setSearchError(null);
				try {
					const results = await searchIngredients(query);
					if (!cancelled) setSearchResults(results);
				} catch (error) {
					if (!cancelled) {
						setSearchResults([]);
						setSearchError(getUserFacingErrorMessage(error, "Could not search ingredients"));
					}
				} finally {
					if (!cancelled) setSearching(false);
				}
			})();
		}, parseDelayMs);
		return () => {
			cancelled = true;
			clearTimeout(handle);
		};
	}, [searchKey, searchQuery, parseDelayMs]);

	function clearForced(key: string) {
		setForced((prev) => {
			if (!prev.has(key)) return prev;
			const next = new Set(prev);
			next.delete(key);
			return next;
		});
	}

	function updateLine(key: string, text: string) {
		setLines((prev) =>
			prev.map((line) =>
				line.key === key ? { ...line, text, resolution: { kind: "auto" } } : line,
			),
		);
		clearForced(key);
		setErrors((prev) => {
			if (!prev[`line:${key}`]) return prev;
			const next = { ...prev };
			delete next[`line:${key}`];
			return next;
		});
	}

	function setResolution(key: string, resolution: FormLine["resolution"]) {
		setLines((prev) => prev.map((line) => (line.key === key ? { ...line, resolution } : line)));
		clearForced(key);
		setSearchKey(null);
		setErrors((prev) => {
			if (!prev[`line:${key}`]) return prev;
			const next = { ...prev };
			delete next[`line:${key}`];
			return next;
		});
	}

	function needsResolution(line: FormLine): boolean {
		if (!line.text.trim()) return false;
		if (forced.has(line.key)) return line.resolution.kind === "auto";
		return lineNeedsChoice(line, matches[line.key]);
	}

	function chooseHit(key: string, hit: IngredientSearchHit) {
		if (hit.source === "private") {
			setResolution(key, { kind: "private", userIngredientId: hit.id, name: hit.name });
			return;
		}
		setResolution(key, { kind: "catalogue", ingredientId: hit.id, name: hit.name });
	}

	function saveAsMine(line: FormLine) {
		const name = (matches[line.key]?.parsedName || line.text).trim();
		if (!name) return;
		setResolution(line.key, { kind: "create", name });
	}

	async function onSubmit(event: React.FormEvent) {
		event.preventDefault();
		setFormError(null);
		const unresolved = new Set(lines.filter(needsResolution).map((line) => line.key));
		const values: RecipeFormValues = {
			title,
			servings,
			cookMinutes,
			imageUrl: imageKey ? uploadedPreview : imageUrl,
			imageKey,
			sourceUrl,
			tags,
			steps,
			lines,
			nutrition,
		};
		const validated = validateRecipeForm(values, unresolved);
		if (!validated.ok) {
			setErrors(validated.errors);
			return;
		}
		setErrors({});
		setSubmitting(true);
		try {
			const saved =
				mode === "edit" && recipeId != null
					? await updateRecipe(recipeId, validated.body)
					: await createRecipe(validated.body);
			router.push(`/recipes/${saved.id}`);
			router.refresh();
		} catch (error) {
			const indexes = unmatchedIndexes(error);
			if (indexes) {
				const submitted = lines.filter((line) => line.text.trim());
				setForced(new Set(indexes.flatMap((index) => {
					const key = submitted[index]?.key;
					return key ? [key] : [];
				})));
			}
			setFormError(getUserFacingErrorMessage(error, "Could not save recipe"));
		} finally {
			setSubmitting(false);
		}
	}

	const heading = mode === "edit" ? "Edit recipe" : "New recipe";
	const previewSrc = localPreview ?? (imageKey ? imagePreviewSrc(uploadedPreview) : imagePreviewSrc(imageUrl));
	const sourceHref = safeSourceHref(sourceUrl);
	const sourceHost = sourceHref ? importSourceDomain(sourceHref) : null;
	const uploading = uploadProgress !== null;

	useEffect(() => {
		return () => {
			if (localPreview) URL.revokeObjectURL(localPreview);
		};
	}, [localPreview]);

	async function onPhotoSelected(file: File | undefined) {
		if (!file) return;
		setUploadError(null);
		const clientError = recipePhotoFileError(file);
		if (clientError) {
			setUploadError(clientError);
			return;
		}
		const objectUrl = URL.createObjectURL(file);
		setLocalPreview((current) => {
			if (current) URL.revokeObjectURL(current);
			return objectUrl;
		});
		setUploadProgress(0);
		try {
			const uploaded = await uploadRecipePhoto(file, setUploadProgress);
			const previousUnsaved = unsavedUploadKey;
			setImageKey(uploaded.imageKey);
			setUnsavedUploadKey(uploaded.imageKey);
			setUploadedPreview(uploaded.imageUrl);
			setImageUrl("");
			setUploadProgress(null);
			if (previousUnsaved && previousUnsaved !== uploaded.imageKey) {
				void deleteRecipePhoto(previousUnsaved).catch(() => undefined);
			}
		} catch (error) {
			setUploadError(getUserFacingErrorMessage(error, "Could not upload that photo"));
			setUploadProgress(null);
			setLocalPreview((current) => {
				if (current) URL.revokeObjectURL(current);
				return null;
			});
		}
	}

	function discardUnsavedUpload() {
		if (!unsavedUploadKey) return;
		const key = unsavedUploadKey;
		setUnsavedUploadKey("");
		void deleteRecipePhoto(key).catch(() => undefined);
	}

	function clearPhoto() {
		discardUnsavedUpload();
		setImageKey("");
		setUploadedPreview("");
		setImageUrl("");
		setUploadError(null);
		setUploadProgress(null);
		setLocalPreview((current) => {
			if (current) URL.revokeObjectURL(current);
			return null;
		});
	}

	return (
		<form noValidate onSubmit={onSubmit} aria-labelledby="recipe-form-heading" className="flex flex-col gap-8">
			<div>
				<SectionHeading className="mb-2">Your recipe</SectionHeading>
				<h1 id="recipe-form-heading" className="text-3xl font-semibold tracking-tight text-ink">
					{heading}
				</h1>
				{sourceNote ? <p className="mt-2 text-sm text-muted">{sourceNote}</p> : null}
			</div>

			{formError && (
				<p role="alert" className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-700 dark:border-red-900/50 dark:bg-red-900/30 dark:text-red-300">
					{formError}
				</p>
			)}

			<div className="flex flex-col gap-4">
				<div>
					<label htmlFor="recipe-title" className="mb-1 block text-sm font-medium text-ink">
						Title
					</label>
					<Input
						id="recipe-title"
						value={title}
						onChange={(event) => setTitle(event.target.value)}
						aria-invalid={errors.title ? true : undefined}
						aria-describedby={errors.title ? "recipe-title-error" : undefined}
						required
					/>
					<FieldError id="recipe-title-error" message={errors.title} />
				</div>
				<div className="grid gap-4 sm:grid-cols-2">
					<div>
						<label htmlFor="recipe-servings" className="mb-1 block text-sm font-medium text-ink">
							Servings
						</label>
						<Input
							id="recipe-servings"
							inputMode="numeric"
							value={servings}
							onChange={(event) => setServings(event.target.value)}
							aria-invalid={errors.servings ? true : undefined}
							aria-describedby={errors.servings ? "recipe-servings-error" : undefined}
							required
						/>
						<FieldError id="recipe-servings-error" message={errors.servings} />
					</div>
					<div>
						<label htmlFor="recipe-cook" className="mb-1 block text-sm font-medium text-ink">
							Cook time (minutes)
						</label>
						<Input
							id="recipe-cook"
							inputMode="numeric"
							value={cookMinutes}
							onChange={(event) => setCookMinutes(event.target.value)}
							aria-invalid={errors.cookMinutes ? true : undefined}
							aria-describedby={errors.cookMinutes ? "recipe-cook-error" : undefined}
							required
						/>
						<FieldError id="recipe-cook-error" message={errors.cookMinutes} />
					</div>
				</div>
				<div>
					<label htmlFor="recipe-photo" className="mb-1 block text-sm font-medium text-ink">
						Photo <span className="font-normal text-muted">(optional)</span>
					</label>
					<p className="mb-2 text-sm text-muted">
						Upload a JPEG, PNG, or WebP from your device, including the iPhone camera roll. You can also paste an image link below.
					</p>
					<input
						id="recipe-photo"
						type="file"
						accept={RECIPE_PHOTO_ACCEPT}
						className="block w-full text-sm text-ink file:mr-3 file:rounded-md file:border-0 file:bg-accent file:px-3 file:py-2 file:text-sm file:font-medium file:text-white"
						disabled={uploading || submitting}
						onChange={(event) => {
							const file = event.target.files?.[0];
							event.target.value = "";
							void onPhotoSelected(file);
						}}
					/>
					{uploading ? (
						<p className="mt-2 text-sm text-muted" aria-live="polite">
							Uploading photo… {uploadProgress}%
						</p>
					) : null}
					{uploadError ? (
						<p role="alert" className="mt-2 text-sm text-red-600 dark:text-red-400">
							{uploadError}
						</p>
					) : null}
					<div className="mt-3 max-w-sm">
						<RecipePhoto
							src={previewSrc}
							alt="Recipe image preview"
							className="aspect-[4/3] w-full rounded-xl border border-border object-cover"
							fallbackClassName="flex aspect-[4/3] w-full items-center justify-center rounded-xl border border-dashed border-border bg-surface text-sm text-muted"
						/>
					</div>
					{previewSrc || imageKey || imageUrl ? (
						<div className="mt-2 flex flex-wrap gap-2">
							<label htmlFor="recipe-photo-replace" className="sr-only">
								Replace photo
							</label>
							<Button
								type="button"
								variant="outline"
								disabled={uploading || submitting}
								onClick={() => document.getElementById("recipe-photo")?.click()}
							>
								Replace photo
							</Button>
							<Button type="button" variant="ghost" disabled={uploading || submitting} onClick={clearPhoto}>
								Remove photo
							</Button>
						</div>
					) : null}
					<div className="mt-4">
						<label htmlFor="recipe-image" className="mb-1 block text-sm font-medium text-ink">
							Image URL <span className="font-normal text-muted">(optional)</span>
						</label>
						<Input
							id="recipe-image"
							type="url"
							inputMode="url"
							value={imageKey ? "" : imageUrl}
							onChange={(event) => {
								discardUnsavedUpload();
								setImageKey("");
								setUploadedPreview("");
								setLocalPreview((current) => {
									if (current) URL.revokeObjectURL(current);
									return null;
								});
								setImageUrl(event.target.value);
							}}
							placeholder="https://"
							disabled={uploading}
							aria-invalid={errors.imageUrl ? true : undefined}
							aria-describedby={errors.imageUrl ? "recipe-image-error" : undefined}
						/>
						<FieldError id="recipe-image-error" message={errors.imageUrl} />
						{imageKey && isUploadedRecipePhotoPath(uploadedPreview) ? (
							<p className="mt-2 text-sm text-muted">Using an uploaded photo. Paste a link to switch back to an external image.</p>
						) : null}
					</div>
				</div>
				<div>
					<label htmlFor="recipe-source" className="mb-1 block text-sm font-medium text-ink">
						Source URL <span className="font-normal text-muted">(optional)</span>
					</label>
					<Input
						id="recipe-source"
						type="url"
						inputMode="url"
						value={sourceUrl}
						onChange={(event) => setSourceUrl(event.target.value)}
						placeholder="https://"
						aria-invalid={errors.sourceUrl ? true : undefined}
						aria-describedby={errors.sourceUrl ? "recipe-source-error" : undefined}
					/>
					<FieldError id="recipe-source-error" message={errors.sourceUrl} />
					{sourceHref && sourceHost ? (
						<p className="mt-2 text-sm text-muted">
							<a
								href={sourceHref}
								target="_blank"
								rel="noopener noreferrer"
								className="font-medium text-accent underline hover:text-accent/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
							>
								View original recipe on {sourceHost}
							</a>
						</p>
					) : null}
					{sourceUrl.trim() ? (
						<div className="mt-2">
							<Button type="button" variant="ghost" onClick={() => setSourceUrl("")}>
								Clear source link
							</Button>
						</div>
					) : null}
				</div>
				<div>
					<label htmlFor="recipe-tags" className="mb-1 block text-sm font-medium text-ink">
						Tags <span className="font-normal text-muted">(optional, comma separated)</span>
					</label>
					<Input
						id="recipe-tags"
						value={tags}
						onChange={(event) => setTags(event.target.value)}
						aria-invalid={errors.tags ? true : undefined}
						aria-describedby={errors.tags ? "recipe-tags-error" : undefined}
					/>
					<FieldError id="recipe-tags-error" message={errors.tags} />
				</div>
			</div>

			<fieldset className="flex flex-col gap-3">
				<legend className="text-sm font-medium text-ink">Method</legend>
				{steps.map((step, index) => (
					<div key={index}>
						<label htmlFor={`recipe-step-${index}`} className="mb-1 block text-sm text-muted">
							Step {index + 1}
						</label>
						<Textarea
							id={`recipe-step-${index}`}
							value={step}
							onChange={(event) => {
								const next = [...steps];
								next[index] = event.target.value;
								setSteps(next);
							}}
						/>
					</div>
				))}
				<FieldError id="recipe-steps-error" message={errors.steps} />
				<div className="flex flex-wrap gap-2">
					<Button
						type="button"
						variant="outline"
						onClick={() => setSteps((prev) => [...prev, ""])}
					>
						Add step
					</Button>
					{steps.length > 1 && (
						<Button
							type="button"
							variant="ghost"
							onClick={() => setSteps((prev) => prev.slice(0, -1))}
						>
							Remove last step
						</Button>
					)}
				</div>
			</fieldset>

			<fieldset className="flex flex-col gap-4">
				<legend className="text-sm font-medium text-ink">Ingredients</legend>
				<p className="text-sm text-muted">
					Write each ingredient as you would in a recipe. Unmatched lines can be linked to the catalogue or saved as an ingredient only you can see.
				</p>
				{errors.ingredients && <FieldError id="recipe-ingredients-error" message={errors.ingredients} />}
				{lines.map((line, index) => {
					const unresolved = needsResolution(line);
					const match = matches[line.key];
					const errorId = `recipe-line-${line.key}-error`;
					const lineError = errors[`line:${line.key}`];
					let status: string | null = null;
					if (line.resolution.kind === "catalogue") {
						status = `Using catalogue ingredient: ${line.resolution.name}`;
					} else if (line.resolution.kind === "private") {
						status = `Using your ingredient: ${line.resolution.name}`;
					} else if (line.resolution.kind === "create") {
						status = `Will be saved as your ingredient: ${line.resolution.name}`;
					} else if (unresolved) {
						status = "No catalogue match";
					} else if (match?.ingredientId != null && match.matchedName) {
						status = `Matched catalogue ingredient: ${match.matchedName}`;
					}
					const describedBy = [lineError || unresolved ? errorId : null, status ? `recipe-line-${line.key}-status` : null]
						.filter(Boolean)
						.join(" ");
					return (
						<div
							key={line.key}
							className={`rounded-xl border p-3 ${unresolved ? "border-red-400 bg-red-50 dark:border-red-900/60 dark:bg-red-950/30" : "border-border"}`}
						>
							<label htmlFor={`recipe-line-${line.key}`} className="mb-1 block text-sm text-muted">
								Ingredient line {index + 1}
							</label>
							<Input
								id={`recipe-line-${line.key}`}
								value={line.text}
								autoComplete="off"
								onChange={(event) => updateLine(line.key, event.target.value)}
								aria-invalid={unresolved || lineError ? true : undefined}
								aria-describedby={describedBy || undefined}
							/>
							{status && (
								<p id={`recipe-line-${line.key}-status`} className="mt-2 text-sm text-ink" aria-live="polite">
									{status}
								</p>
							)}
							{lineError && <FieldError id={errorId} message={lineError} />}
							{unresolved && !lineError && (
								<p id={errorId} className="mt-1 text-sm text-red-700 dark:text-red-300">
									Choose a catalogue ingredient or save this as your ingredient.
								</p>
							)}
							<div className="mt-3 flex flex-wrap gap-2">
								{line.resolution.kind === "auto" && unresolved && (
									<>
										<Button
											type="button"
											variant="outline"
											onClick={() => {
												setSearchKey(line.key);
												setSearchQuery("");
												setSearchResults([]);
												setSearchError(null);
											}}
										>
											Search catalogue
										</Button>
										<Button type="button" variant="outline" onClick={() => saveAsMine(line)}>
											Save as my ingredient
										</Button>
									</>
								)}
								{line.resolution.kind !== "auto" && (
									<Button
										type="button"
										variant="ghost"
										onClick={() => setResolution(line.key, { kind: "auto" })}
									>
										Clear choice
									</Button>
								)}
								{lines.length > 1 && (
									<Button
										type="button"
										variant="ghost"
										onClick={() => setLines((prev) => prev.filter((item) => item.key !== line.key))}
									>
										Remove line
									</Button>
								)}
							</div>
							{searchKey === line.key && (
								<div className="mt-3">
									<label htmlFor={`recipe-search-${line.key}`} className="mb-1 block text-sm text-muted">
										Search ingredients
									</label>
									<Input
										id={`recipe-search-${line.key}`}
										value={searchQuery}
										autoComplete="off"
										onChange={(event) => setSearchQuery(event.target.value)}
									/>
									{searching && <p className="mt-2 text-sm text-muted">Searching…</p>}
									{searchError && (
										<p role="alert" className="mt-2 text-sm text-red-600">{searchError}</p>
									)}
									{!searching && searchQuery.trim() && searchResults.length === 0 && !searchError && (
										<p className="mt-2 text-sm text-muted">No ingredients found</p>
									)}
									<ul className="mt-2 flex flex-col gap-1">
										{searchResults.map((hit) => (
											<li key={`${hit.source}-${hit.id}`}>
												<button
													type="button"
													className="flex w-full items-center justify-between gap-3 rounded-md px-3 py-2 text-left text-sm text-ink hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
													onClick={() => chooseHit(line.key, hit)}
												>
													<span>{hit.name}</span>
													<span className="text-xs text-muted">
														{hit.source === "private" ? "Your ingredient" : "Catalogue"}
													</span>
												</button>
											</li>
										))}
									</ul>
								</div>
							)}
						</div>
					);
				})}
				<Button type="button" variant="outline" onClick={() => setLines((prev) => [...prev, emptyLine()])}>
					Add ingredient
				</Button>
			</fieldset>

			<fieldset className="flex flex-col gap-4">
				<legend className="text-sm font-medium text-ink">Nutrition per portion</legend>
				<p className="text-sm text-muted">Optional. Leave a field blank if you do not have a value. Blank is not stored as zero.</p>
				<div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
					{NUTRITION_INPUTS.map((field) => (
						<div key={field.key}>
							<label htmlFor={`recipe-${field.key}`} className="mb-1 block text-sm text-muted">
								{field.label} ({field.unit})
							</label>
							<Input
								id={`recipe-${field.key}`}
								inputMode={field.integer ? "numeric" : "decimal"}
								value={nutrition[field.key]}
								onChange={(event) =>
									setNutrition((prev) => ({ ...prev, [field.key]: event.target.value }))
								}
								aria-invalid={errors[field.key] ? true : undefined}
								aria-describedby={errors[field.key] ? `recipe-${field.key}-error` : undefined}
							/>
							<FieldError id={`recipe-${field.key}-error`} message={errors[field.key]} />
						</div>
					))}
				</div>
			</fieldset>

			<div className="flex flex-wrap gap-3">
				<Button type="submit" size="lg" disabled={submitting || parsing || uploading}>
					{submitting ? "Saving…" : mode === "edit" ? "Save changes" : "Save recipe"}
				</Button>
			</div>
		</form>
	);
}
