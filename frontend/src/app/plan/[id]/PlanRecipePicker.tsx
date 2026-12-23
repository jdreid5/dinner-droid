"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { Recipe } from "@/app/types/recipe";
import { getRecipes, getSearchedRecipes, getUserFacingErrorMessage } from "@/lib/api";
import { Badge, Button, Input } from "@/app/components/ui";

type PlanRecipePickerProps = {
	title: string;
	excludedRecipeIds: number[];
	busy?: boolean;
	onPick: (recipe: Recipe) => void;
	onClose: () => void;
};

export default function PlanRecipePicker({
	title,
	excludedRecipeIds,
	busy = false,
	onPick,
	onClose,
}: PlanRecipePickerProps) {
	const headingId = useId();
	const searchId = useId();
	const searchRef = useRef<HTMLInputElement>(null);
	const [searchTerm, setSearchTerm] = useState("");
	const [results, setResults] = useState<Recipe[]>([]);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState<string | null>(null);
	const excluded = new Set(excludedRecipeIds);

	const fetchRecipes = useCallback(async (query: string) => {
		setLoading(true);
		setError(null);
		try {
			const data = query.trim()
				? await getSearchedRecipes(query.trim())
				: await getRecipes();
			setResults(data);
		} catch (err) {
			setResults([]);
			setError(getUserFacingErrorMessage(err, "Could not search recipes"));
		} finally {
			setLoading(false);
		}
	}, []);

	useEffect(() => {
		searchRef.current?.focus();
	}, []);

	useEffect(() => {
		const timeout = window.setTimeout(() => {
			void fetchRecipes(searchTerm);
		}, 300);
		return () => window.clearTimeout(timeout);
	}, [searchTerm, fetchRecipes]);

	useEffect(() => {
		const onKey = (event: KeyboardEvent) => {
			if (event.key === "Escape") {
				event.preventDefault();
				onClose();
			}
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [onClose]);

	return (
		<div
			role="dialog"
			aria-modal="true"
			aria-labelledby={headingId}
			className="fixed inset-0 z-40 flex items-end justify-center bg-black/40 p-3 sm:items-center"
		>
			<div className="flex max-h-[90vh] w-full max-w-lg flex-col rounded-xl border border-border bg-background p-4 shadow-lg">
				<div className="mb-3 flex items-start justify-between gap-3">
					<h2 id={headingId} className="text-lg font-medium text-ink">
						{title}
					</h2>
					<Button type="button" variant="ghost" size="sm" className="min-h-11" onClick={onClose}>
						Close
					</Button>
				</div>
				<label htmlFor={searchId} className="mb-1 text-sm font-medium text-ink">
					Search recipes
				</label>
				<Input
					ref={searchRef}
					id={searchId}
					type="search"
					value={searchTerm}
					onChange={(event) => setSearchTerm(event.target.value)}
					placeholder="Search recipes..."
					className="mb-3 min-h-11"
				/>
				{error && (
					<p role="alert" className="mb-3 text-sm text-red-600 dark:text-red-400">
						{error}
					</p>
				)}
				<div className="min-h-0 flex-1 overflow-y-auto">
					{loading && <p className="py-4 text-center text-sm text-muted">Loading...</p>}
					{!loading && results.length === 0 && (
						<p className="py-4 text-center text-sm text-muted">No recipes found.</p>
					)}
					{!loading && (
						<ul className="flex flex-col gap-1">
							{results.map((recipe) => {
								const alreadyInPlan = excluded.has(recipe.id);
								return (
									<li key={recipe.id}>
										<button
											type="button"
											onClick={() => onPick(recipe)}
											disabled={alreadyInPlan || busy}
											className={`flex min-h-11 w-full items-center gap-3 rounded-md px-3 py-2 text-left transition-colors ${
												alreadyInPlan
													? "cursor-default opacity-40"
													: "cursor-pointer hover:bg-surface"
											}`}
										>
											{recipe.imageUrl && (
												<img
													src={recipe.imageUrl}
													alt=""
													className="h-10 w-10 flex-shrink-0 rounded object-cover"
												/>
											)}
											<span className="min-w-0 flex-1 text-sm font-medium text-ink">
												{recipe.title}
											</span>
											{recipe.cookMinutes != null && (
												<span className="text-xs tabular-nums text-muted">
													{recipe.cookMinutes} min
												</span>
											)}
											{alreadyInPlan ? (
												<Badge variant="secondary">In plan</Badge>
											) : (
												<span className="text-xs font-medium text-accent">Choose</span>
											)}
										</button>
									</li>
								);
							})}
						</ul>
					)}
				</div>
			</div>
		</div>
	);
}
