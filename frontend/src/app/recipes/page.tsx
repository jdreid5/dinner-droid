import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { PageContainer, SectionHeading } from "@/app/components/ui";
import RecipeCard from "./RecipeCard";
import BrowseChrome from "./BrowseChrome";
import BrowseTryAgain from "./BrowseTryAgain";
import BrowseClearFilters from "./BrowseClearFilters";
import VisitorLoadError from "./VisitorLoadError";
import {
	ApiError,
	BrowseEndpointMissingError,
	BrowseSearchUnavailableError,
	getBrowseRecipes,
	getMe,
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
import type { Recipe } from "@/app/types/recipe";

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

function countLabel(
	total: number,
	page: number,
	pageSize: number,
	itemCount: number,
	sort: BrowseQuery["sort"],
): string {
	if (total === 0) return "0 recipes";
	if (sort === "random") {
		if (total <= itemCount) return total === 1 ? "1 recipe" : `${total} recipes`;
		return `Showing ${itemCount} random recipes out of ${total}`;
	}
	const noun = total === 1 ? "recipe" : "recipes";
	if (total <= pageSize) return `${total} ${noun}`;
	const start = (page - 1) * pageSize + 1;
	const end = start + itemCount - 1;
	if (start === end) return `${total} ${noun}, showing ${start}`;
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

function SignInPrompt() {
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

function LoadError() {
	return (
		<div className="mx-auto max-w-md py-8 text-center">
			<BrowseTryAgain />
		</div>
	);
}

async function readSession(): Promise<"signed-in" | "signed-out" | "unavailable"> {
	try {
		await getMe();
		return "signed-in";
	} catch (error) {
		if (error instanceof ApiError && error.status === 401) return "signed-out";
		return "unavailable";
	}
}

async function loadFallback(query: BrowseQuery): Promise<Recipe[]> {
	return query.q ? getSearchedRecipes(query.q) : getRecipes();
}

async function hasSessionCookie(): Promise<boolean> {
	try {
		const { cookies } = await import("next/headers");
		return Boolean((await cookies()).get("dd_session")?.value);
	} catch {
		return false;
	}
}

export default async function RecipesPage({
	searchParams,
}: {
	searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
	const query = parseBrowseSearchParams(await searchParams);
	const cookiePresent = await hasSessionCookie();
	const browsePromise = cookiePresent ? loadSignedInBrowse(query) : null;
	if (browsePromise) {
		void browsePromise.catch(() => {});
	}
	const session = await readSession();

	let body: ReactNode = null;

	if (session === "signed-out") {
		body = <SignInPrompt />;
	} else if (session === "unavailable" && cookiePresent) {
		body = renderSignedInBrowse(query, await (browsePromise ?? loadSignedInBrowse(query)), false);
	} else if (session === "unavailable") {
		try {
			await getBrowseRecipes(query);
			body = <SignInPrompt />;
		} catch (error) {
			if (error instanceof BrowseEndpointMissingError) {
				try {
					await loadFallback(query);
					body = <SignInPrompt />;
				} catch {
					body = <VisitorLoadError />;
				}
			} else {
				body = <VisitorLoadError />;
			}
		}
	} else {
		body = renderSignedInBrowse(query, await (browsePromise ?? loadSignedInBrowse(query)), true);
	}

	return (
		<PageContainer>
			<header className="mb-8 text-center">
				<SectionHeading className="mb-2">Browse</SectionHeading>
				<h1 className="text-3xl font-semibold tracking-tight text-ink sm:text-4xl">
					Recipes
				</h1>
				<div className="mt-4">
					<Link
						href="/recipes/new"
						className="inline-flex min-h-11 items-center justify-center rounded-md bg-accent px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-background"
					>
						Add a recipe
					</Link>
				</div>
			</header>
			{body}
		</PageContainer>
	);
}

type SignedInBrowseLoad = {
	result: BrowseRecipesResult | null;
	fallbackRecipes: Recipe[] | null;
	status: "ready" | "error" | "search-error" | "fallback";
};

async function loadSignedInBrowse(query: BrowseQuery): Promise<SignedInBrowseLoad> {
	let result: BrowseRecipesResult | null = null;
	let fallbackRecipes: Recipe[] | null = null;
	let status: SignedInBrowseLoad["status"] = "ready";

	try {
		result = await getBrowseRecipes(query);
	} catch (error) {
		if (error instanceof BrowseEndpointMissingError) {
			try {
				fallbackRecipes = await loadFallback(query);
				status = "fallback";
			} catch {
				status = "error";
			}
		} else if (error instanceof BrowseSearchUnavailableError) {
			status = "search-error";
		} else {
			status = "error";
		}
	}

	return { result, fallbackRecipes, status };
}

function renderSignedInBrowse(query: BrowseQuery, loaded: SignedInBrowseLoad, sessionConfirmed: boolean) {
	let { result, fallbackRecipes, status } = loaded;

	const filtersOn = hasActiveBrowseFilters(query);
	const searching = query.q.length > 0;
	const catalogEmpty =
		sessionConfirmed &&
		status === "ready" &&
		result !== null &&
		result.total === 0 &&
		!filtersOn &&
		!searching;
	if (
		!sessionConfirmed &&
		status === "ready" &&
		result !== null &&
		result.total === 0 &&
		!filtersOn &&
		!searching
	) {
		status = "error";
		result = null;
	}
	const showControls = status !== "fallback" && !catalogEmpty;
	const liveText =
		status === "error"
			? "Couldn't load recipes"
			: status === "search-error"
				? "Search isn't working right now"
				: status === "ready" && result && !catalogEmpty
					? countLabel(result.total, result.page, result.pageSize, result.items.length, query.sort)
					: "";

	return (
		<Suspense>
			<BrowseChrome query={query} status={status} liveText={liveText} showControls={showControls}>
				{status === "error" && <LoadError />}
				{status === "search-error" && (
					<div className="mx-auto max-w-md py-8 text-center">
						<p className="text-sm text-muted">Browse without a search still works.</p>
					</div>
				)}
				{status === "fallback" && fallbackRecipes && (
					fallbackRecipes.length > 0 ? (
						<ul className="grid grid-cols-2 gap-x-4 gap-y-8 sm:grid-cols-3 sm:gap-x-6 lg:grid-cols-4">
							{fallbackRecipes.map((recipe) => (
								<RecipeCard key={recipe.id} recipe={toRecipe(recipe)} />
							))}
						</ul>
					) : (
						<div className="mx-auto max-w-md py-16 text-center">
							<p className="font-serif text-xl text-ink">No recipes found</p>
							<p className="mt-2 text-sm text-muted">
								{searching
									? `Nothing matched “${query.q}”. Try a different ingredient or dish.`
									: "There aren't any recipes to show just yet."}
							</p>
						</div>
					)
				)}
				{status === "ready" && result && (
					<>
						{missingLabel(query, result.missingCount) && (
							<p className="text-sm text-muted">{missingLabel(query, result.missingCount)}</p>
						)}
						{result.items.length > 0 ? (
							<ul className="grid grid-cols-2 gap-x-4 gap-y-8 sm:grid-cols-3 sm:gap-x-6 lg:grid-cols-4">
								{result.items.map((recipe) => (
									<RecipeCard
										key={recipe.id}
										recipe={toRecipe(recipe)}
										showBrowseNutrition
										showProtein={query.sort === "protein"}
									/>
								))}
							</ul>
						) : catalogEmpty ? (
							<div className="mx-auto max-w-md py-16 text-center">
								<p className="font-serif text-xl text-ink">You haven't added any recipes yet</p>
								<Link
									href="/recipes/new"
									className="mt-6 inline-flex min-h-11 items-center justify-center rounded-md bg-accent px-4 py-2 text-sm font-medium text-white"
								>
									Add a recipe
								</Link>
							</div>
						) : filtersOn ? (
							<div className="mx-auto max-w-md py-16 text-center">
								<p className="font-serif text-xl text-ink">No recipes match these filters</p>
								<BrowseClearFilters query={query} />
							</div>
						) : (
							<div className="mx-auto max-w-md py-16 text-center">
								<p className="font-serif text-xl text-ink">No recipes found</p>
								<p className="mt-2 text-sm text-muted">
									Nothing matched “{query.q}”. Try a different ingredient or dish.
								</p>
							</div>
						)}
						{query.sort !== "random" && result.total > result.pageSize && (
							<nav
								className="flex items-center justify-center gap-4"
								aria-label="Recipe pages"
								data-total={result.total}
								data-page-size={result.pageSize}
							>
								{result.page > 1 ? (
									<Link
										href={browseHref("/recipes", { ...query, page: result.page - 1 })}
										className="inline-flex min-h-11 items-center justify-center rounded-md border border-border px-4 py-2 text-sm font-medium text-ink"
									>
										Previous
									</Link>
								) : (
									<span className="inline-flex min-h-11 items-center px-4 py-2 text-sm text-muted">Previous</span>
								)}
								{result.page * result.pageSize < result.total ? (
									<Link
										href={browseHref("/recipes", { ...query, page: result.page + 1 })}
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
			</BrowseChrome>
		</Suspense>
	);
}
