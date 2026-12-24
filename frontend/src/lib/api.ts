import type { Recipe, Plan, PlanItemSummary, PlanExtra, ShoppingListItem, User, FavouriteRecipe, ProductChoice, RecipeWriteBody } from "@/app/types/recipe";
import type { BrowseQuery, BrowseRecipesResult } from "@/lib/browseQuery";
import { browseApiSearch } from "@/lib/browseQuery";
import type { RecipeImportDraft } from "@/lib/recipeImport";
import type { RetailerSlug } from "@/lib/retailer";

export class ApiError extends Error {
	constructor(
		message: string,
		public readonly status: number,
		public readonly statusText: string,
		public readonly body: string,
	) {
		super(message);
		this.name = "ApiError";
	}
}

function getApiBase(): string {
	if (typeof window !== "undefined") return "";
	return process.env.API_BASE_URL || process.env.NEXT_PUBLIC_API_BASE_URL || "http://localhost:3001";
}

async function authHeaders(): Promise<HeadersInit> {
	if (typeof window !== "undefined") return {};
	const { cookies } = await import("next/headers");
	const cookieStore = await cookies();
	const session = cookieStore.get("dd_session");
	return session ? { Cookie: `dd_session=${session.value}` } : {};
}

function extractErrorDetail(body: string): string | null {
	const trimmed = body.trim();
	if (!trimmed) return null;

	try {
		const json = JSON.parse(trimmed) as { error?: unknown; message?: unknown };
		if (typeof json.error === "string") return json.error;
		if (typeof json.message === "string") return json.message;
	} catch {
		// Not JSON — fall through to HTML/plain-text handling.
	}

	if (/^<!DOCTYPE html|^<html/i.test(trimmed)) {
		const preMatch = trimmed.match(/<pre[^>]*>([\s\S]*?)<\/pre>/i);
		return preMatch?.[1]?.trim() ?? null;
	}

	if (trimmed.length <= 200 && !/[<>]/.test(trimmed)) {
		return trimmed;
	}

	return null;
}

function friendlyMessageForStatus(
	status: number,
	fallback: string,
	detail: string | null,
): string {
	switch (status) {
		case 401:
			return "Please log in to continue.";
		case 403:
			return "You don't have permission to do that.";
		case 404:
			return "This feature isn't available right now. Please try again later.";
		case 409:
			return detail ?? "That item is already saved.";
		case 500:
		case 502:
		case 503:
			return "Something went wrong on our end. Please try again later.";
		default:
			return detail ?? fallback;
	}
}

export function getUserFacingErrorMessage(
	error: unknown,
	fallback: string,
): string {
	if (error instanceof ApiError) {
		return error.message;
	}
	if (error instanceof Error && error.message && !/[<>]/.test(error.message)) {
		return error.message;
	}
	return fallback;
}

async function apiError(res: Response, fallback: string): Promise<ApiError> {
	const body = await res.text();
	const detail = extractErrorDetail(body);
	const message = friendlyMessageForStatus(res.status, fallback, detail);
	return new ApiError(message, res.status, res.statusText, body);
}

export async function getRecipes(): Promise<Recipe[]> {
	const res = await fetch(`${getApiBase()}/api/recipes`, {
		cache: "no-store",
		headers: { ...(await authHeaders()) },
	});
	if (!res.ok) {
		throw new Error(`Failed to fetch recipes: ${res.statusText}`);
	}
	return res.json();
}

export async function getRecipe(id: string | number): Promise<Recipe> {
	const res = await fetch(`${getApiBase()}/api/recipes/${id}`, {
		cache: "no-store",
		headers: { ...(await authHeaders()) },
	});
	if (!res.ok) {
		throw new Error(`Failed to fetch recipe: ${res.statusText}`);
	}
	return res.json();
}

/** Client load for the edit page. 404 is reported as a missing recipe. */
export async function loadRecipe(id: string | number): Promise<Recipe> {
	const res = await fetch(`${getApiBase()}/api/recipes/${id}`, {
		cache: "no-store",
		headers: { ...(await authHeaders()) },
	});
	if (!res.ok) {
		if (res.status === 404) {
			const body = await res.text();
			throw new ApiError("Recipe not found", res.status, res.statusText, body);
		}
		throw await apiError(res, "Could not load recipe");
	}
	return res.json();
}

export async function getSearchedRecipes(query: string): Promise<Recipe[]> {
	const res = await fetch(`${getApiBase()}/api/searched-recipes?searchTerm=${encodeURIComponent(query)}`, {
		cache: "no-store",
		headers: { ...(await authHeaders()) },
	});
	if (!res.ok) {
		throw new Error(`Failed to fetch searched recipes: ${res.statusText}`);
	}
	return res.json();
}

export class BrowseEndpointMissingError extends Error {
	constructor() {
		super("Browse endpoint missing");
		this.name = "BrowseEndpointMissingError";
	}
}

export class BrowseSearchUnavailableError extends Error {
	constructor() {
		super("Search isn't working right now");
		this.name = "BrowseSearchUnavailableError";
	}
}

export async function getBrowseRecipes(query: BrowseQuery): Promise<BrowseRecipesResult> {
	const search = browseApiSearch(query);
	const res = await fetch(`${getApiBase()}/api/browse-recipes${search ? `?${search}` : ""}`, {
		cache: "no-store",
		headers: { ...(await authHeaders()) },
	});
	if (res.status === 404) {
		throw new BrowseEndpointMissingError();
	}
	if (res.status === 503) {
		const body = await res.text();
		let searchUnavailable = false;
		try {
			const parsed = JSON.parse(body) as { error?: unknown };
			searchUnavailable = parsed.error === "Search is unavailable";
		} catch {
			searchUnavailable = false;
		}
		if (searchUnavailable && query.q) {
			throw new BrowseSearchUnavailableError();
		}
		throw new Error(`Failed to fetch recipes: ${res.statusText}`);
	}
	if (!res.ok) {
		throw new Error(`Failed to fetch recipes: ${res.statusText}`);
	}
	return res.json();
}

export async function getPlans(): Promise<Plan[]> {
	const res = await fetch(`${getApiBase()}/api/plans`, {
		cache: "no-store",
		headers: { ...(await authHeaders()) },
	});
	if (!res.ok) {
		throw await apiError(res, "Failed to fetch plans");
	}
	return res.json();
}

export async function getPlan(id: string | number): Promise<Plan> {
	const res = await fetch(`${getApiBase()}/api/plans/${id}`, {
		cache: "no-store",
		headers: { ...(await authHeaders()) },
	});
	if (!res.ok) {
		throw await apiError(res, "Failed to fetch plan");
	}
	return res.json();
}

export async function createPlan(
	recipeIds: number[],
	notes?: string,
	portions?: (number | null)[],
): Promise<Plan> {
	const body: {
		recipeIds: number[];
		notes?: string;
		portions?: (number | null)[];
	} = { recipeIds };
	if (notes !== undefined) body.notes = notes;
	if (portions !== undefined) body.portions = portions;

	const res = await fetch(`${getApiBase()}/api/plans`, {
		method: "POST",
		headers: { "Content-Type": "application/json", ...(await authHeaders()) },
		body: JSON.stringify(body),
		credentials: "same-origin",
	});
	if (!res.ok) {
		throw await apiError(res, "Failed to create plan");
	}
	return res.json();
}

export async function updatePlan(
	planId: string | number,
	body: { startsOn?: string; notes?: string | null },
): Promise<Plan> {
	const res = await fetch(`${getApiBase()}/api/plans/${planId}`, {
		method: "PATCH",
		headers: { "Content-Type": "application/json", ...(await authHeaders()) },
		body: JSON.stringify(body),
		credentials: "same-origin",
	});
	if (!res.ok) {
		throw await apiError(res, "Failed to update plan");
	}
	return res.json();
}

export async function addPlanItem(planId: string | number, recipeId: number): Promise<Plan> {
	const res = await fetch(`${getApiBase()}/api/plans/${planId}/items`, {
		method: "POST",
		headers: { "Content-Type": "application/json", ...(await authHeaders()) },
		body: JSON.stringify({ recipeId }),
		credentials: "same-origin",
	});
	if (!res.ok) {
		throw await apiError(res, "Failed to add recipe");
	}
	return res.json();
}

export async function removePlanItem(
	planId: string | number,
	recipeId: number,
): Promise<Plan> {
	const res = await fetch(`${getApiBase()}/api/plans/${planId}/items/${recipeId}`, {
		method: "DELETE",
		headers: { ...(await authHeaders()) },
		credentials: "same-origin",
	});
	if (!res.ok) {
		throw await apiError(res, "Failed to remove recipe");
	}
	return res.json();
}

export async function swapPlanItem(
	planId: string | number,
	recipeId: number,
	replacementRecipeId: number,
): Promise<Plan> {
	const res = await fetch(`${getApiBase()}/api/plans/${planId}/items/${recipeId}/swap`, {
		method: "POST",
		headers: { "Content-Type": "application/json", ...(await authHeaders()) },
		body: JSON.stringify({ recipeId: replacementRecipeId }),
		credentials: "same-origin",
	});
	if (!res.ok) {
		throw await apiError(res, "Failed to swap recipe");
	}
	return res.json();
}

export async function updatePlanItemPortions(
	planId: string | number,
	recipeId: number,
	portions: number | null,
): Promise<PlanItemSummary> {
	const res = await fetch(`${getApiBase()}/api/plans/${planId}/items/${recipeId}`, {
		method: "PATCH",
		headers: { "Content-Type": "application/json", ...(await authHeaders()) },
		body: JSON.stringify({ portions }),
		credentials: "same-origin",
	});
	if (!res.ok) {
		throw await apiError(res, "Failed to update portions");
	}
	return res.json();
}

export async function getShoppingList(
	planId: string | number,
	portions: number = 2,
): Promise<{ items: ShoppingListItem[]; extras?: PlanExtra[] }> {
	const res = await fetch(`${getApiBase()}/api/plans/${planId}/shopping-list?portions=${portions}`, {
		cache: "no-store",
		headers: { ...(await authHeaders()) },
		credentials: "same-origin",
	});
	if (!res.ok) {
		throw await apiError(res, "Failed to fetch shopping list");
	}
	return res.json();
}

export async function addPlanExtra(
	planId: string | number,
	body: { name: string; qtyText?: string | null },
): Promise<{ extra: PlanExtra }> {
	const res = await fetch(`${getApiBase()}/api/plans/${planId}/extras`, {
		method: "POST",
		headers: { "Content-Type": "application/json", ...(await authHeaders()) },
		body: JSON.stringify(body),
		credentials: "same-origin",
	});
	if (!res.ok) {
		throw await apiError(res, "Could not add that extra");
	}
	return res.json();
}

export async function removePlanExtra(
	planId: string | number,
	extraId: number,
): Promise<{ ok: boolean; id: number }> {
	const res = await fetch(`${getApiBase()}/api/plans/${planId}/extras/${extraId}`, {
		method: "DELETE",
		headers: { ...(await authHeaders()) },
		credentials: "same-origin",
	});
	if (!res.ok) {
		throw await apiError(res, "Could not remove that extra");
	}
	return res.json();
}

export async function deletePlan(id: string | number): Promise<{ ok: boolean; id: number }> {
	const res = await fetch(`${getApiBase()}/api/plans/${id}`, {
		method: "DELETE",
		headers: { ...(await authHeaders()) },
		credentials: "same-origin",
	});
	if (!res.ok) {
		throw await apiError(res, "Failed to delete plan");
	}
	return res.json();
}

// ----- Favourites -----

export async function getFavourites(): Promise<FavouriteRecipe[]> {
	const res = await fetch(`${getApiBase()}/api/favourites`, {
		cache: "no-store",
		headers: { ...(await authHeaders()) },
	});
	if (!res.ok) {
		throw await apiError(res, "Failed to fetch favourites");
	}
	return res.json();
}

export async function isFavourited(recipeId: number): Promise<boolean> {
	const res = await fetch(`${getApiBase()}/api/favourites/${recipeId}`, {
		cache: "no-store",
		headers: { ...(await authHeaders()) },
		credentials: "same-origin",
	});
	if (!res.ok) {
		throw await apiError(res, "Failed to check favourite status");
	}
	const data = await res.json();
	return data.favourited === true;
}

export async function addFavourite(recipeId: number): Promise<FavouriteRecipe> {
	const res = await fetch(`${getApiBase()}/api/favourites`, {
		method: "POST",
		headers: { "Content-Type": "application/json", ...(await authHeaders()) },
		body: JSON.stringify({ recipeId }),
		credentials: "same-origin",
	});
	if (!res.ok) {
		throw await apiError(res, "Failed to add favourite");
	}
	return res.json();
}

export async function removeFavourite(recipeId: number): Promise<{ ok: boolean; recipeId: number }> {
	const res = await fetch(`${getApiBase()}/api/favourites/${recipeId}`, {
		method: "DELETE",
		headers: { ...(await authHeaders()) },
		credentials: "same-origin",
	});
	if (!res.ok) {
		throw await apiError(res, "Failed to remove favourite");
	}
	return res.json();
}

// ----- Product Choices -----

export async function getProductChoices(
	retailer?: RetailerSlug,
	ingredientIds?: number[],
): Promise<{ choices: ProductChoice[] }> {
	const params = new URLSearchParams();
	if (retailer) {
		params.set("retailer", retailer);
	}
	if (ingredientIds && ingredientIds.length > 0) {
		params.set("ingredientIds", ingredientIds.join(","));
	}
	const qs = params.toString();
	const url = `${getApiBase()}/api/product-choices${qs ? `?${qs}` : ""}`;
	const res = await fetch(url, {
		cache: "no-store",
		headers: { ...(await authHeaders()) },
		credentials: "same-origin",
	});
	if (!res.ok) {
		throw await apiError(res, "Failed to fetch product choices");
	}
	return res.json();
}

export async function upsertProductChoice(input: {
	ingredientId: number;
	retailerSlug: RetailerSlug;
	productUrl: string;
	label?: string | null;
}): Promise<{ choice: ProductChoice }> {
	const res = await fetch(`${getApiBase()}/api/product-choices`, {
		method: "PUT",
		headers: { "Content-Type": "application/json", ...(await authHeaders()) },
		body: JSON.stringify(input),
		credentials: "same-origin",
	});
	if (!res.ok) {
		throw await apiError(res, "Failed to pin product");
	}
	return res.json();
}

export async function clearProductChoice(
	ingredientId: number,
	retailerSlug: RetailerSlug,
): Promise<{ ok: boolean; ingredientId: number; retailerSlug: RetailerSlug }> {
	const res = await fetch(
		`${getApiBase()}/api/product-choices/${ingredientId}/${encodeURIComponent(retailerSlug)}`,
		{
			method: "DELETE",
			headers: { ...(await authHeaders()) },
			credentials: "same-origin",
		},
	);
	if (!res.ok) {
		throw await apiError(res, "Failed to clear pinned product");
	}
	return res.json();
}

// ----- Auth -----

export async function signup(
	email: string,
	password: string,
	name?: string,
): Promise<{ ok: boolean; message: string }> {
	const res = await fetch("/api/auth/signup", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ email, password, name }),
	});
	if (!res.ok) {
		const body = await res.json().catch(() => ({}));
		throw new Error(body.error ?? `Signup failed (${res.status})`);
	}
	return res.json();
}

export async function login(
	email: string,
	password: string,
): Promise<{ user: User }> {
	const res = await fetch("/api/auth/login", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ email, password }),
	});
	if (!res.ok) {
		const body = await res.json().catch(() => ({}));
		throw new Error(body.error ?? `Login failed (${res.status})`);
	}
	return res.json();
}

export async function deleteAccount(): Promise<{ ok: boolean }> {
	const res = await fetch("/api/account", {
		method: "DELETE",
		headers: { "Content-Type": "application/json" },
		credentials: "same-origin",
		body: JSON.stringify({ confirm: "DELETE" }),
	});
	if (!res.ok) {
		throw await apiError(res, "Failed to delete account");
	}
	return res.json();
}

export type IngredientSearchHit = {
	source: "catalogue" | "private";
	id: number;
	name: string;
};

export type IngredientParseResult = {
	parsed: { name: string };
	match: {
		ingredientId: number | null;
		matchedName: string | null;
		matchType: string;
	};
};

export async function parseIngredientLines(lines: string[]): Promise<IngredientParseResult[]> {
	const res = await fetch(`${getApiBase()}/api/ingredients/parse`, {
		method: "POST",
		headers: { "Content-Type": "application/json", ...(await authHeaders()) },
		body: JSON.stringify({ lines }),
	});
	if (!res.ok) {
		throw await apiError(res, "Could not check ingredients");
	}
	const body = (await res.json()) as { results: IngredientParseResult[] };
	return body.results;
}

export async function searchIngredients(query: string): Promise<IngredientSearchHit[]> {
	const res = await fetch(
		`${getApiBase()}/api/ingredients/search?q=${encodeURIComponent(query)}`,
		{
			cache: "no-store",
			headers: { ...(await authHeaders()) },
		},
	);
	if (!res.ok) {
		throw await apiError(res, "Could not search ingredients");
	}
	const body = (await res.json()) as { results: IngredientSearchHit[] };
	return body.results;
}

export async function importRecipe(url: string): Promise<RecipeImportDraft> {
	const res = await fetch(`${getApiBase()}/api/recipes/import`, {
		method: "POST",
		headers: { "Content-Type": "application/json", ...(await authHeaders()) },
		body: JSON.stringify({ url }),
	});
	if (!res.ok) {
		throw await apiError(res, "Could not import that recipe");
	}
	return res.json();
}

export type RecipePhotoUpload = {
	imageKey: string;
	imageUrl: string;
};

export function uploadRecipePhoto(
	file: File,
	onProgress?: (percent: number) => void,
): Promise<RecipePhotoUpload> {
	return new Promise((resolve, reject) => {
		const xhr = new XMLHttpRequest();
		xhr.open("POST", `${getApiBase()}/api/recipes/photos`);
		xhr.withCredentials = true;
		xhr.upload.onprogress = (event) => {
			if (!onProgress || !event.lengthComputable || event.total <= 0) return;
			onProgress(Math.max(0, Math.min(100, Math.round((event.loaded / event.total) * 100))));
		};
		xhr.onerror = () => {
			reject(new Error("Could not upload that photo"));
		};
		xhr.onload = () => {
			const body = xhr.responseText ?? "";
			if (xhr.status >= 200 && xhr.status < 300) {
				try {
					resolve(JSON.parse(body) as RecipePhotoUpload);
				} catch {
					reject(new Error("Could not upload that photo"));
				}
				return;
			}
			const detail = extractErrorDetail(body);
			const fallback = "Could not upload that photo";
			const message =
				xhr.status === 401
					? "Please log in to continue."
					: (detail ?? friendlyMessageForStatus(xhr.status, fallback, detail));
			reject(new ApiError(message, xhr.status, xhr.statusText, body));
		};
		const data = new FormData();
		data.append("photo", file);
		xhr.send(data);
	});
}

export async function deleteRecipePhoto(imageKey: string): Promise<void> {
	const res = await fetch(`${getApiBase()}/api/recipes/photos`, {
		method: "DELETE",
		headers: { "Content-Type": "application/json", ...(await authHeaders()) },
		credentials: "include",
		body: JSON.stringify({ imageKey }),
	});
	if (!res.ok) {
		throw await apiError(res, "Could not remove that photo");
	}
}

export async function createRecipe(body: RecipeWriteBody): Promise<Recipe> {
	const res = await fetch(`${getApiBase()}/api/recipes`, {
		method: "POST",
		headers: { "Content-Type": "application/json", ...(await authHeaders()) },
		body: JSON.stringify(body),
	});
	if (!res.ok) {
		throw await apiError(res, "Could not save recipe");
	}
	return res.json();
}

export async function updateRecipe(id: number, body: RecipeWriteBody): Promise<Recipe> {
	const res = await fetch(`${getApiBase()}/api/recipes/${id}`, {
		method: "PUT",
		headers: { "Content-Type": "application/json", ...(await authHeaders()) },
		body: JSON.stringify(body),
	});
	if (!res.ok) {
		throw await apiError(res, "Could not save recipe");
	}
	return res.json();
}

export async function deleteRecipe(id: number, confirm = false): Promise<{ ok: boolean }> {
	const res = await fetch(`${getApiBase()}/api/recipes/${id}`, {
		method: "DELETE",
		headers: { "Content-Type": "application/json", ...(await authHeaders()) },
		body: JSON.stringify(confirm ? { confirm: true } : {}),
	});
	if (!res.ok) {
		throw await apiError(res, "Could not delete recipe");
	}
	return res.json();
}

export async function logout(): Promise<{ ok: boolean }> {
	const res = await fetch("/api/auth/logout", { method: "POST" });
	if (!res.ok) {
		const body = await res.json().catch(() => ({}));
		throw new Error(body.error ?? `Logout failed (${res.status})`);
	}
	return res.json();
}

export async function getMe(): Promise<{ user: User }> {
	const res = await fetch(`${getApiBase()}/api/auth/me`, {
		cache: "no-store",
		headers: { ...(await authHeaders()) },
	});
	if (!res.ok) {
		const body = await res.text();
		let message = `Not authenticated (${res.status})`;
		try {
			const parsed = JSON.parse(body) as { error?: unknown };
			if (typeof parsed.error === "string") message = parsed.error;
		} catch {
			// Keep the status message when the body is not JSON.
		}
		throw new ApiError(message, res.status, res.statusText, body);
	}
	return res.json();
}