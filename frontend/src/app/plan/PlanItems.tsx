"use client";

import Link from "next/link";
import { useSyncExternalStore } from "react";
import type { PlanItemSummary, RecipeNutrition } from "@/app/types/recipe";
import {
	NUTRITION_FIELDS,
	nutritionExclusionNote,
	recipeHasNutrition,
	summarisePlanNutrition,
} from "@/lib/planNutrition";
import {
	getOverallPortionsServerSnapshot,
	readOverallPortions,
	subscribeOverallPortions,
} from "@/lib/portions";
import { Button } from "@/app/components/ui";
import RecipePortionControl from "./RecipePortionControl";
import { usePlanItemPortions } from "./usePlanItemPortions";

const NUTRITION_LABELS: Record<(typeof NUTRITION_FIELDS)[number], { label: string; unit: string }> = {
	calories: { label: "Calories", unit: "kcal" },
	protein: { label: "Protein", unit: "g" },
	carbohydrate: { label: "Carbohydrate", unit: "g" },
	fat: { label: "Fat", unit: "g" },
	fibre: { label: "Fibre", unit: "g" },
	salt: { label: "Salt", unit: "g" },
};

function recipeNutritionLabel(nutrition: RecipeNutrition): string {
	if (!recipeHasNutrition(nutrition)) return "Not set";
	if (nutrition.calories != null) return `${nutrition.calories} kcal`;
	return "Nutrition set";
}

function formatTotal(value: number | null, unit: string): string {
	if (value == null) return "Not set";
	return `${value} ${unit}`;
}

function rowClass(override: boolean) {
	return override
		? "border-accent bg-accent/5"
		: "border-border bg-surface";
}

export default function PlanItems({
	planId,
	items,
	onRemove,
	onSwap,
	canRemove = true,
	busyRecipeId = null,
	actionsDisabled = false,
}: {
	planId: number;
	items: PlanItemSummary[];
	onRemove?: (recipeId: number) => void;
	onSwap?: (recipeId: number) => void;
	canRemove?: boolean;
	busyRecipeId?: number | null;
	actionsDisabled?: boolean;
}) {
	const editor = usePlanItemPortions(planId, items);
	const overallPortions = useSyncExternalStore(
		subscribeOverallPortions,
		readOverallPortions,
		getOverallPortionsServerSnapshot,
	);
	const tracked = items.filter(
		(item): item is PlanItemSummary & { nutrition: RecipeNutrition } => item.nutrition !== undefined,
	);
	const summary =
		tracked.length === 0
			? null
			: summarisePlanNutrition(
					tracked.map((item) => ({
						nutrition: item.nutrition,
						portions: editor.portionsFor(item.recipeId),
					})),
					overallPortions,
				);
	const exclusion = summary ? nutritionExclusionNote(summary.excludedRecipeCount) : null;
	const omittedField =
		summary != null &&
		summary.includedRecipeCount > 0 &&
		NUTRITION_FIELDS.some((field) => summary.omittedFieldCounts[field] > 0);

	return (
		<div className="mb-8">
			<p className="mb-3 text-sm text-muted">
				Choose portions for a recipe, or leave it on the overall shopping-list setting.
			</p>
			<ul className="flex flex-col gap-2">
			{items.map((item, index) => {
				const portions = editor.portionsFor(item.recipeId);
				const override = portions !== null;
				return (
					<li
						key={item.recipeId}
						data-plan-recipe-id={item.recipeId}
						data-portion-override={override ? "true" : "false"}
						className={`flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border px-4 py-3 ${rowClass(override)}`}
					>
						<span className="w-5 text-right text-sm tabular-nums text-muted">
							{index + 1}.
						</span>
						{item.imageUrl && (
							<img
								src={item.imageUrl}
								alt={item.title}
								className="h-12 w-12 flex-shrink-0 rounded object-cover"
							/>
						)}
						<Link
							href={`/recipes/${item.recipeId}`}
							className="min-w-0 flex-1 font-medium text-ink transition-colors hover:text-accent"
						>
							{item.title}
						</Link>
						{item.servings != null && item.servings > 0 && (
							<span className="whitespace-nowrap text-xs text-muted">
								Serves {item.servings}
							</span>
						)}
						{item.cookMinutes != null && (
							<span className="whitespace-nowrap text-xs tabular-nums text-muted">
								{item.cookMinutes} min
							</span>
						)}
						{item.nutrition && (
							<span className="whitespace-nowrap text-xs text-muted">
								{recipeNutritionLabel(item.nutrition)}
							</span>
						)}
						<RecipePortionControl
							planId={planId}
							recipeId={item.recipeId}
							recipeTitle={item.title}
							portions={portions}
							busy={editor.savingFor(item.recipeId)}
							error={editor.errorFor(item.recipeId)}
							onChange={(next) => editor.setPortions(item.recipeId, next)}
						/>
						{onSwap && (
							<Button
								type="button"
								variant="outline"
								size="sm"
								className="min-h-11"
								disabled={actionsDisabled || busyRecipeId === item.recipeId}
								onClick={() => onSwap(item.recipeId)}
								aria-label={`Swap ${item.title}`}
							>
								Swap
							</Button>
						)}
						{onRemove && (
							<Button
								type="button"
								variant="outline"
								size="sm"
								className="min-h-11"
								disabled={!canRemove || actionsDisabled || busyRecipeId === item.recipeId}
								onClick={() => onRemove(item.recipeId)}
								aria-label={`Remove ${item.title}`}
							>
								Remove
							</Button>
						)}
					</li>
				);
			})}
			</ul>
			{summary && (
				<section
					aria-label="Plan nutrition"
					className="mt-6 rounded-xl border border-border bg-surface px-4 py-4"
				>
					<h2 className="text-sm font-medium text-ink">Nutrition</h2>
					<dl className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
						{NUTRITION_FIELDS.map((field) => (
							<div key={field}>
								<dt className="text-xs font-medium uppercase tracking-wide text-muted">
									{NUTRITION_LABELS[field].label}
								</dt>
								<dd className="font-mono text-sm tabular-nums text-ink">
									{formatTotal(summary[field], NUTRITION_LABELS[field].unit)}
								</dd>
							</div>
						))}
					</dl>
					{exclusion && <p className="mt-3 text-sm text-muted">{exclusion}</p>}
					{omittedField && (
						<p className="mt-1 text-sm text-muted">
							Nutrients left blank on an included recipe are left out of these totals.
						</p>
					)}
				</section>
			)}
		</div>
	);
}
