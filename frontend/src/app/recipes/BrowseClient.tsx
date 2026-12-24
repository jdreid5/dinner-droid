"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useAuth } from "@/app/context/AuthContext";
import RecipeCard from "./RecipeCard";
import SearchBar from "./SearchBar";
import BrowseControls from "./BrowseControls";
import {
	BrowseEndpointMissingError,
	BrowseSearchUnavailableError,
	getBrowseRecipes,
	getRecipes,
	getSearchedRecipes,
} from "@/lib/api";
import {
	browseHref,
	hasActiveBrowseFilters,
	parseBrowseSearchParams,
	type BrowseQuery,
	type BrowseRecipeCard,
	type BrowseRecipesResult,
} from "@/lib/browseQuery";
import {
	markBrowseSearchSynced,
	navigateBrowse,
	readBrowseQuery,
} from "@/lib/browseNavigation";
import type { Recipe } from "@/app/types/recipe";

type LoadState =
	| { status: "idle" }
	| { status: "loading" }
	| { status: "ready"; result: BrowseRecipesResult; fallback: boolean }
	| { status: "error" }
	| { status: "search-error" };

function toRecipe(card: BrowseRecipeCard | Recipe): Recipe {
	return {
		id: card.id,
		title: card.title,
		imageUrl: card.imageUrl ?? null,
		cookMinutes: card.cookMinutes ?? null,
		calories: "calories" in card ? card.calories ?? null : null,
		protein: "protein" in card ? card.protein ?? null : null,
	};
}

function countLabel(total: number, page: number, pageSize: number, itemCount: number): string {
	if (total === 0) return "0 recipes";
	const noun = total === 1 ? "recipe" : "recipes";
	if (total <= pageSize) return `${total} ${noun}`;
	const start = (page - 1) * pageSize + 1;
	const end = start + itemCount - 1;
	return `${total} ${noun}, showing ${start} to ${end}`;
}

function missingLabel(query: BrowseQuery, missingCount: number): string | null {
	if (missingCount <= 0) return null;
	const noun = missingCount === 1 ? "recipe has" : "recipes have";
	if (query.time !== null && query.kcal !== null) {
		return `${missingCount} more ${noun} no cook time or calories set`;
	}
	if (query.time !== null) {
		return `${missingCount} more ${noun} no cook time set`;
	}
	return `${missingCount} more ${noun} no calories set`;
}

export default function BrowseClient() {
	const { user, loading: authLoading } = useAuth();
	const router = useRouter();
	const pathname = usePathname();
	const searchParams = useSearchParams();
	const query = useMemo(
		() => parseBrowseSearchParams(searchParams),
		[searchParams],
	);

	const [loadState, setLoadState] = useState<LoadState>({ status: "idle" });
	const [updating, setUpdating] = useState(false);
	const [visitorStatus, setVisitorStatus] = useState<"checking" | "signed-out" | "error">("checking");
	const requestIdRef = useRef(0);
	const lastResultRef = useRef<BrowseRecipesResult | null>(null);
	const fallbackRef = useRef(false);

	useEffect(() => {
		markBrowseSearchSynced(searchParams.toString() ? `?${searchParams.toString()}` : "");
	}, [searchParams]);

	const applyQuery = useCallback(
		(next: BrowseQuery, mode: "push" | "replace" = "push") => {
			navigateBrowse(router, pathname, next, mode);
		},
		[pathname, router],
	);

	const load = useCallback(async (nextQuery: BrowseQuery) => {
		const requestId = ++requestIdRef.current;
		const hadResults = lastResultRef.current !== null;
		if (hadResults) setUpdating(true);
		else setLoadState({ status: "loading" });

		try {
			if (fallbackRef.current) {
				const recipes = nextQuery.q
					? await getSearchedRecipes(nextQuery.q)
					: await getRecipes();
				if (requestId !== requestIdRef.current) return;
				const result: BrowseRecipesResult = {
					items: recipes.map((recipe) => ({
						id: recipe.id,
						title: recipe.title,
						imageUrl: recipe.imageUrl ?? null,
						cookMinutes: recipe.cookMinutes ?? null,
						calories: recipe.calories ?? null,
						protein: recipe.protein ?? null,
					})),
					total: recipes.length,
					missingCount: 0,
					page: 1,
					pageSize: recipes.length || 24,
				};
				lastResultRef.current = result;
				setLoadState({ status: "ready", result, fallback: true });
				return;
			}

			const result = await getBrowseRecipes(nextQuery);
			if (requestId !== requestIdRef.current) return;
			lastResultRef.current = result;
			setLoadState({ status: "ready", result, fallback: false });
		} catch (error) {
			if (requestId !== requestIdRef.current) return;
			if (error instanceof BrowseEndpointMissingError) {
				fallbackRef.current = true;
				try {
					const recipes = nextQuery.q
						? await getSearchedRecipes(nextQuery.q)
						: await getRecipes();
					if (requestId !== requestIdRef.current) return;
					const result: BrowseRecipesResult = {
						items: recipes.map((recipe) => ({
							id: recipe.id,
							title: recipe.title,
							imageUrl: recipe.imageUrl ?? null,
							cookMinutes: recipe.cookMinutes ?? null,
							calories: recipe.calories ?? null,
							protein: recipe.protein ?? null,
						})),
						total: recipes.length,
						missingCount: 0,
						page: 1,
						pageSize: recipes.length || 24,
					};
					lastResultRef.current = result;
					setLoadState({ status: "ready", result, fallback: true });
					return;
				} catch {
					if (requestId !== requestIdRef.current) return;
					setLoadState({ status: "error" });
					return;
				}
			}
			if (error instanceof BrowseSearchUnavailableError) {
				setLoadState({ status: "search-error" });
				return;
			}
			setLoadState({ status: "error" });
		} finally {
			if (requestId === requestIdRef.current) {
				setUpdating(false);
			}
		}
	}, []);

	useEffect(() => {
		if (authLoading || !user) return;
		void load(query);
	}, [authLoading, user, query, load]);

	useEffect(() => {
		if (authLoading || user) return;
		let cancelled = false;
		setVisitorStatus("checking");
		getBrowseRecipes(query)
			.then(() => {
				if (!cancelled) setVisitorStatus("signed-out");
			})
			.catch((error: unknown) => {
				if (cancelled) return;
				if (error instanceof BrowseEndpointMissingError) {
					setVisitorStatus("signed-out");
					return;
				}
				setVisitorStatus("error");
			});
		return () => {
			cancelled = true;
		};
	}, [authLoading, user, query]);

	if (authLoading || (!user && visitorStatus === "checking")) {
		return <p className="text-center text-sm text-muted">Loading recipes…</p>;
	}

	if (!user && visitorStatus === "error") {
		return (
			<div className="mx-auto max-w-md py-16 text-center">
				<p className="font-serif text-xl text-ink">Couldn't load recipes</p>
				<button
					type="button"
					className="mt-6 inline-flex min-h-11 items-center justify-center rounded-md bg-accent px-4 py-2 text-sm font-medium text-white"
					onClick={() => window.location.reload()}
				>
					Try again
				</button>
			</div>
		);
	}

	if (!user) {
		return (
			<div className="mx-auto max-w-md py-16 text-center">
				<p className="font-serif text-xl text-ink">Sign in to see your recipes</p>
				<Link
					href={`/login?next=${encodeURIComponent("/recipes")}`}
					className="mt-6 inline-flex min-h-11 items-center justify-center rounded-md bg-accent px-4 py-2 text-sm font-medium text-white"
				>
					Sign in
				</Link>
			</div>
		);
	}

	const result = loadState.status === "ready" ? loadState.result : lastResultRef.current;
	const fallback = loadState.status === "ready" ? loadState.fallback : fallbackRef.current;
	const filtersOn = hasActiveBrowseFilters(query);
	const searching = query.q.length > 0;
	const catalogEmpty =
		!fallback &&
		result !== null &&
		result.total === 0 &&
		!filtersOn &&
		!searching &&
		loadState.status === "ready";

	const showControls = !fallback && !catalogEmpty;

	return (
		<div className="space-y-6">
			<div id="search-bar" className="flex items-center justify-center">
				<SearchBar />
			</div>

			{showControls && (
				<BrowseControls
					query={query}
					onChange={(next) => applyQuery(next, "push")}
					onClearFilters={() =>
						applyQuery({ ...readBrowseQuery(), time: null, kcal: null, fav: false, page: 1 }, "push")
					}
				/>
			)}

			{updating && (
				<p className="text-center text-sm text-muted" aria-live="polite">
					Updating
				</p>
			)}

			{loadState.status === "error" && (
				<div className="mx-auto max-w-md py-16 text-center">
					<p className="font-serif text-xl text-ink">Couldn't load recipes</p>
					<button
						type="button"
						className="mt-6 inline-flex min-h-11 items-center justify-center rounded-md bg-accent px-4 py-2 text-sm font-medium text-white"
						onClick={() => void load(query)}
					>
						Try again
					</button>
				</div>
			)}

			{loadState.status === "search-error" && (
				<div className="mx-auto max-w-md py-16 text-center">
					<p className="font-serif text-xl text-ink">Search isn't working right now</p>
					<p className="mt-2 text-sm text-muted">Browse without a search still works.</p>
				</div>
			)}

			{loadState.status !== "error" && loadState.status !== "search-error" && result && (
				<>
					{!fallback && !catalogEmpty && (
						<p className="text-sm text-muted" aria-live="polite">
							{countLabel(result.total, result.page, result.pageSize, result.items.length)}
						</p>
					)}
					{!fallback && missingLabel(query, result.missingCount) && (
						<p className="text-sm text-muted">{missingLabel(query, result.missingCount)}</p>
					)}

					{result.items.length > 0 ? (
						<ul className="grid grid-cols-2 gap-x-4 gap-y-8 sm:grid-cols-3 sm:gap-x-6 lg:grid-cols-4">
							{result.items.map((recipe) => (
								<RecipeCard
									key={recipe.id}
									recipe={toRecipe(recipe)}
									showBrowseNutrition={!fallback}
									showProtein={!fallback && query.sort === "protein"}
								/>
							))}
						</ul>
					) : loadState.status === "ready" ? (
						<div className="mx-auto max-w-md py-16 text-center">
							{filtersOn ? (
								<>
									<p className="font-serif text-xl text-ink">No recipes match these filters</p>
									<button
										type="button"
										className="mt-6 inline-flex min-h-11 items-center justify-center rounded-md bg-accent px-4 py-2 text-sm font-medium text-white"
										onClick={() =>
											applyQuery(
												{ ...readBrowseQuery(), time: null, kcal: null, fav: false, page: 1 },
												"push",
											)
										}
									>
										Clear filters
									</button>
								</>
							) : searching ? (
								<>
									<p className="font-serif text-xl text-ink">No recipes found</p>
									<p className="mt-2 text-sm text-muted">
										Nothing matched “{query.q}”. Try a different ingredient or dish.
									</p>
								</>
							) : (
								<>
									<p className="font-serif text-xl text-ink">You haven't added any recipes yet</p>
									<Link
										href="/recipes/new"
										className="mt-6 inline-flex min-h-11 items-center justify-center rounded-md bg-accent px-4 py-2 text-sm font-medium text-white"
									>
										Add a recipe
									</Link>
								</>
							)}
						</div>
					) : null}

					{!fallback && result.total > result.pageSize && (
						<nav className="flex items-center justify-center gap-4" aria-label="Recipe pages">
							{result.page > 1 ? (
								<Link
									href={browseHref(pathname, { ...query, page: result.page - 1 })}
									className="inline-flex min-h-11 items-center justify-center rounded-md border border-border px-4 py-2 text-sm font-medium text-ink"
								>
									Previous
								</Link>
							) : (
								<span className="inline-flex min-h-11 items-center px-4 py-2 text-sm text-muted">Previous</span>
							)}
							{result.page * result.pageSize < result.total ? (
								<Link
									href={browseHref(pathname, { ...query, page: result.page + 1 })}
									className="inline-flex min-h-11 items-center justify-center rounded-md border border-border px-4 py-2 text-sm font-medium text-ink"
								>
									Next
								</Link>
							) : (
								<span className="inline-flex min-h-11 items-center px-4 py-2 text-sm text-muted">Next</span>
							)}
						</nav>
					)}
				</>
			)}
		</div>
	);
}
