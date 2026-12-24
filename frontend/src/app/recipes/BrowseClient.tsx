"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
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
	clearPendingBrowseSearch,
	markBrowseSearchSynced,
	navigateBrowse,
	readBrowseQuery,
} from "@/lib/browseNavigation";
import {
	browseCacheUserId,
	clearBrowseCache,
	readBrowseCache,
	rememberBrowseScroll,
	writeBrowseCache,
} from "@/lib/browseCache";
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
	const href = browseHref(pathname, query);

	const [loadState, setLoadState] = useState<LoadState>({ status: "idle" });
	const [updating, setUpdating] = useState(false);
	const [liveText, setLiveText] = useState("");
	const [searchDraft, setSearchDraft] = useState<string | null>(null);
	const [visitorStatus, setVisitorStatus] = useState<"checking" | "signed-out" | "error">("checking");
	const requestIdRef = useRef(0);
	const lastResultRef = useRef<BrowseRecipesResult | null>(null);
	const fallbackRef = useRef(false);
	const statusRef = useRef<HTMLParagraphElement>(null);
	const liveTextRef = useRef("");
	const viewRef = useRef({ userId: user?.id ?? null, href });
	const restoredScrollRef = useRef(false);
	viewRef.current = { userId: user?.id ?? null, href };
	liveTextRef.current = liveText;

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
		if (hadResults) {
			setUpdating(true);
			setLoadState({
				status: "ready",
				result: lastResultRef.current!,
				fallback: fallbackRef.current,
			});
			if (
				liveTextRef.current === "Couldn't load recipes" ||
				liveTextRef.current === "Search isn't working right now"
			) {
				setLiveText("");
			}
		} else {
			setLoadState({ status: "loading" });
			setLiveText("");
		}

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
				setLiveText("");
				if (user) {
					writeBrowseCache({
						userId: user.id,
						href: browseHref(pathname, nextQuery),
						result,
						fallback: true,
					});
				}
				return;
			}

			const result = await getBrowseRecipes(nextQuery);
			if (requestId !== requestIdRef.current) return;
			lastResultRef.current = result;
			setLoadState({ status: "ready", result, fallback: false });
			const nextHref = browseHref(pathname, nextQuery);
			const filtersOn = hasActiveBrowseFilters(nextQuery);
			const searching = nextQuery.q.length > 0;
			const catalogEmpty = result.total === 0 && !filtersOn && !searching;
			setLiveText(
				catalogEmpty
					? ""
					: countLabel(result.total, result.page, result.pageSize, result.items.length),
			);
			if (user) {
				writeBrowseCache({
					userId: user.id,
					href: nextHref,
					result,
					fallback: false,
				});
			}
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
					setLiveText("");
					if (user) {
						writeBrowseCache({
							userId: user.id,
							href: browseHref(pathname, nextQuery),
							result,
							fallback: true,
						});
					}
					return;
				} catch {
					if (requestId !== requestIdRef.current) return;
					setLoadState({ status: "error" });
					setLiveText("Couldn't load recipes");
					return;
				}
			}
			if (error instanceof BrowseSearchUnavailableError) {
				setLoadState({ status: "search-error" });
				setLiveText("Search isn't working right now");
				return;
			}
			setLoadState({ status: "error" });
			setLiveText("Couldn't load recipes");
		} finally {
			if (requestId === requestIdRef.current) {
				setUpdating(false);
			}
		}
	}, [pathname, user]);

	useEffect(() => {
		if (authLoading) return;
		if (!user) {
			clearBrowseCache();
			clearPendingBrowseSearch();
			lastResultRef.current = null;
			fallbackRef.current = false;
			setLiveText("");
			return;
		}
		const cachedUserId = browseCacheUserId();
		if (cachedUserId !== null && cachedUserId !== user.id) {
			clearBrowseCache();
			lastResultRef.current = null;
			fallbackRef.current = false;
		}
		const cached = readBrowseCache(user.id, href);
		if (cached) {
			lastResultRef.current = cached.result;
			fallbackRef.current = cached.fallback;
			setLoadState({ status: "ready", result: cached.result, fallback: cached.fallback });
			if (!cached.fallback) {
				const filtersOn = hasActiveBrowseFilters(query);
				const searching = query.q.length > 0;
				const catalogEmpty = cached.result.total === 0 && !filtersOn && !searching;
				setLiveText(
					catalogEmpty
						? ""
						: countLabel(
								cached.result.total,
								cached.result.page,
								cached.result.pageSize,
								cached.result.items.length,
							),
				);
			}
		}
		void load(query);
	}, [authLoading, user, query, href, load]);

	useLayoutEffect(() => {
		if (!user || restoredScrollRef.current) return;
		const cached = readBrowseCache(user.id, href);
		if (!cached || cached.scrollY <= 0) return;
		if (loadState.status !== "ready") return;
		restoredScrollRef.current = true;
		window.scrollTo(0, cached.scrollY);
	}, [user, href, loadState]);

	useEffect(() => {
		return () => {
			const current = viewRef.current;
			if (current.userId !== null) {
				rememberBrowseScroll(current.userId, current.href, window.scrollY);
			}
			clearPendingBrowseSearch();
		};
	}, []);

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

	const cached = readBrowseCache(user.id, href);
	const result =
		loadState.status === "ready"
			? loadState.result
			: cached?.result ?? lastResultRef.current;
	const fallback =
		loadState.status === "ready" ? loadState.fallback : cached?.fallback ?? fallbackRef.current;
	const filtersOn = hasActiveBrowseFilters(query);
	const searching = query.q.length > 0;
	const catalogEmpty =
		!fallback &&
		result !== null &&
		result.total === 0 &&
		!filtersOn &&
		!searching &&
		(loadState.status === "ready" || cached !== null);

	const showControls = !fallback && !catalogEmpty;
	const showError = loadState.status === "error";
	const recoveringSearch =
		loadState.status === "search-error" && searchDraft !== null && searchDraft !== query.q;
	const showSearchError = loadState.status === "search-error" && !recoveringSearch;
	const showList = !showError && !showSearchError && result !== null;

	return (
		<div className="space-y-6">
			<div id="search-bar" className="flex items-center justify-center">
				<SearchBar
					onDraftChange={(value) => {
						setSearchDraft(value);
						if (loadState.status === "search-error" && value !== query.q) {
							setLiveText("");
						}
					}}
				/>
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

			{(updating || recoveringSearch) && (
				<p className="text-center text-sm text-muted">
					Updating
				</p>
			)}

			{loadState.status === "loading" && !result && (
				<p className="text-center text-sm text-muted">Loading recipes…</p>
			)}

			<p
				ref={statusRef}
				tabIndex={-1}
				className={
					showError || showSearchError
						? "text-center font-serif text-xl text-ink outline-none"
						: "text-sm text-muted outline-none"
				}
				aria-live="polite"
				aria-atomic="true"
			>
				{recoveringSearch ? "" : liveText}
			</p>

			{showError && (
				<div className="mx-auto max-w-md py-8 text-center">
					<button
						type="button"
						className="inline-flex min-h-11 items-center justify-center rounded-md bg-accent px-4 py-2 text-sm font-medium text-white"
						onClick={() => {
							statusRef.current?.focus();
							void load(query);
						}}
					>
						Try again
					</button>
				</div>
			)}

			{showSearchError && (
				<div className="mx-auto max-w-md py-8 text-center">
					<p className="text-sm text-muted">Browse without a search still works.</p>
				</div>
			)}

			{showList && result && (
				<>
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
