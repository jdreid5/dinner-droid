"use client";

import Link from "next/link";
import type { PlanItemSummary } from "@/app/types/recipe";
import RecipePortionControl from "./RecipePortionControl";
import { usePlanItemPortions } from "./usePlanItemPortions";

function rowClass(override: boolean) {
	return override
		? "border-accent bg-accent/5"
		: "border-border bg-surface";
}

export default function PlanItems({
	planId,
	items,
}: {
	planId: number;
	items: PlanItemSummary[];
}) {
	const editor = usePlanItemPortions(planId, items);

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
						<RecipePortionControl
							planId={planId}
							recipeId={item.recipeId}
							recipeTitle={item.title}
							portions={portions}
							busy={editor.savingFor(item.recipeId)}
							error={editor.errorFor(item.recipeId)}
							onChange={(next) => editor.setPortions(item.recipeId, next)}
						/>
					</li>
				);
			})}
			</ul>
		</div>
	);
}
