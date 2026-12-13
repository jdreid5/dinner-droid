"use client";

import { useEffect, useState } from "react";
import type { Recipe } from "@/app/types/recipe";
import { ApiError, getUserFacingErrorMessage, loadRecipe } from "@/lib/api";
import RecipeForm from "../../RecipeForm";
import RecipeDeleteButton from "../../RecipeDeleteButton";

export default function EditRecipe({ recipeId }: { recipeId: string }) {
	const [recipe, setRecipe] = useState<Recipe | null>(null);
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		let cancelled = false;
		loadRecipe(recipeId)
			.then((loaded) => {
				if (!cancelled) setRecipe(loaded);
			})
			.catch((err: unknown) => {
				if (cancelled) return;
				if (err instanceof ApiError && err.status === 404) {
					setError("Recipe not found");
					return;
				}
				setError(getUserFacingErrorMessage(err, "Could not load recipe"));
			});
		return () => {
			cancelled = true;
		};
	}, [recipeId]);

	if (error) {
		return (
			<p role="alert" className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-700 dark:border-red-900/50 dark:bg-red-900/30 dark:text-red-300">
				{error}
			</p>
		);
	}
	if (!recipe) {
		return <p className="text-sm text-muted">Loading recipe…</p>;
	}
	if (!recipe.isOwner) {
		return <p className="text-sm text-ink">Only the recipe owner can edit this recipe.</p>;
	}

	return (
		<div className="flex flex-col gap-10">
			<RecipeForm mode="edit" recipeId={recipe.id} initial={recipe} />
			<RecipeDeleteButton recipeId={recipe.id} />
		</div>
	);
}
