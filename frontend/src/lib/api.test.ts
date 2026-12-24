import { afterEach, describe, expect, it, vi } from "vitest";
import {
	ApiError,
	clearProductChoice,
	createPlan,
	deleteAccount,
	getProductChoices,
	getShoppingList,
	getUserFacingErrorMessage,
	BrowseSearchUnavailableError,
	getBrowseRecipes,
	getMe,
	importRecipe,
	signup,
	updatePlanItemPortions,
	upsertProductChoice,
} from "./api";

describe("ApiError", () => {
	it("creates an error with status and body information", () => {
		const error = new ApiError(
			"Not found",
			404,
			"Not Found",
			'{"error": "Resource not found"}'
		);

		expect(error.message).toBe("Not found");
		expect(error.status).toBe(404);
		expect(error.statusText).toBe("Not Found");
		expect(error.body).toBe('{"error": "Resource not found"}');
		expect(error.name).toBe("ApiError");
	});

	it("extends Error correctly", () => {
		const error = new ApiError("Test error", 500, "Server Error", "{}");
		expect(error instanceof Error).toBe(true);
		expect(error instanceof ApiError).toBe(true);
	});
});

describe("getUserFacingErrorMessage", () => {
	it("extracts message from ApiError", () => {
		const error = new ApiError("Please log in", 401, "Unauthorized", "{}");
		const message = getUserFacingErrorMessage(error, "Default message");
		expect(message).toBe("Please log in");
	});

	it("extracts message from standard Error", () => {
		const error = new Error("Network connection failed");
		const message = getUserFacingErrorMessage(error, "Default message");
		expect(message).toBe("Network connection failed");
	});

	it("returns fallback for unknown error types", () => {
		const message = getUserFacingErrorMessage(
			{ random: "object" },
			"Something went wrong"
		);
		expect(message).toBe("Something went wrong");
	});

	it("returns fallback for Error with HTML content", () => {
		const error = new Error("<html><body>Error page</body></html>");
		const message = getUserFacingErrorMessage(error, "Server error");
		expect(message).toBe("Server error");
	});

	it("handles null and undefined errors", () => {
		expect(getUserFacingErrorMessage(null, "Fallback")).toBe("Fallback");
		expect(getUserFacingErrorMessage(undefined, "Fallback")).toBe("Fallback");
	});
});

describe("signup", () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	it("returns the neutral acceptance payload on 202", async () => {
		const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
			new Response(
				JSON.stringify({
					ok: true,
					message:
						"If an account with that email did not already exist, it has been created. You can now log in.",
				}),
				{ status: 202, headers: { "Content-Type": "application/json" } },
			),
		);

		const result = await signup("cook@example.com", "password123", "Cook");

		expect(fetchSpy).toHaveBeenCalledWith("/api/auth/signup", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				email: "cook@example.com",
				password: "password123",
				name: "Cook",
			}),
		});
		expect(result).toEqual({
			ok: true,
			message:
				"If an account with that email did not already exist, it has been created. You can now log in.",
		});
	});

	it("surfaces rate-limit error messages from 429 responses", async () => {
		vi.spyOn(globalThis, "fetch").mockResolvedValue(
			new Response(
				JSON.stringify({ error: "Too many signup attempts. Please try again later." }),
				{ status: 429, headers: { "Content-Type": "application/json" } },
			),
		);

		await expect(signup("cook@example.com", "password123")).rejects.toThrow(
			"Too many signup attempts. Please try again later.",
		);
	});
});

describe("deleteAccount", () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	it("sends DELETE with an explicit confirmation", async () => {
		const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
			new Response(JSON.stringify({ ok: true }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			}),
		);

		await expect(deleteAccount()).resolves.toEqual({ ok: true });
		expect(fetchSpy).toHaveBeenCalledWith("/api/account", {
			method: "DELETE",
			headers: { "Content-Type": "application/json" },
			credentials: "same-origin",
			body: JSON.stringify({ confirm: "DELETE" }),
		});
	});

	it("surfaces the confirmation error from a 400 response", async () => {
		vi.spyOn(globalThis, "fetch").mockResolvedValue(
			new Response(
				JSON.stringify({ error: "Account deletion requires confirm set to DELETE" }),
				{ status: 400, headers: { "Content-Type": "application/json" } },
			),
		);

		await expect(deleteAccount()).rejects.toMatchObject({
			name: "ApiError",
			status: 400,
			message: "Account deletion requires confirm set to DELETE",
		});
	});

	it("uses a generic message for a 500 response", async () => {
		vi.spyOn(globalThis, "fetch").mockResolvedValue(
			new Response(JSON.stringify({ error: "Internal server error" }), {
				status: 500,
				headers: { "Content-Type": "application/json" },
			}),
		);

		await expect(deleteAccount()).rejects.toMatchObject({
			name: "ApiError",
			status: 500,
			message: "Something went wrong on our end. Please try again later.",
		});
	});

	it("asks the user to log in on 401", async () => {
		vi.spyOn(globalThis, "fetch").mockResolvedValue(
			new Response(JSON.stringify({ error: "Authentication required" }), {
				status: 401,
				headers: { "Content-Type": "application/json" },
			}),
		);

		await expect(deleteAccount()).rejects.toMatchObject({
			status: 401,
			message: "Please log in to continue.",
		});
	});
});

describe("product choice and shopping list API helpers", () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	it("fetches shopping list items including ingredientId", async () => {
		const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
			new Response(
				JSON.stringify({
					items: [
						{ ingredientId: 10, name: "chicken breast", qty: 500, unit: "g", isPantry: false },
					],
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			),
		);

		const res = await getShoppingList(42, 4);
		expect(fetchSpy).toHaveBeenCalledWith(
			"/api/plans/42/shopping-list?portions=4",
			expect.objectContaining({ cache: "no-store", credentials: "same-origin" }),
		);
		expect(res.items[0]?.ingredientId).toBe(10);
	});

	it("gets product choices with optional retailer and ingredientIds filters", async () => {
		const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(() =>
			Promise.resolve(
				new Response(JSON.stringify({ choices: [] }), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				}),
			),
		);

		await getProductChoices("tesco", [10, 20]);
		expect(fetchSpy).toHaveBeenCalledWith(
			"/api/product-choices?retailer=tesco&ingredientIds=10%2C20",
			expect.objectContaining({ cache: "no-store", credentials: "same-origin" }),
		);

		await getProductChoices();
		expect(fetchSpy).toHaveBeenLastCalledWith(
			"/api/product-choices",
			expect.objectContaining({ cache: "no-store", credentials: "same-origin" }),
		);
	});

	it("upserts a product choice and surfaces 400 validation errors", async () => {
		const mockChoice = {
			ingredientId: 10,
			retailerSlug: "tesco",
			label: "Free range",
			product: {
				id: 1,
				productId: "299608538",
				name: "Tesco product 299608538",
				productUrl: "https://www.tesco.com/groceries/en-GB/products/299608538",
			},
			updatedAt: "2026-12-05T10:00:00.000Z",
		};
		const fetchSpy = vi
			.spyOn(globalThis, "fetch")
			.mockResolvedValueOnce(
				new Response(JSON.stringify({ choice: mockChoice }), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				}),
			)
			.mockResolvedValueOnce(
				new Response(JSON.stringify({ error: "URL host does not belong to Tesco" }), {
					status: 400,
					headers: { "Content-Type": "application/json" },
				}),
			);

		const saved = await upsertProductChoice({
			ingredientId: 10,
			retailerSlug: "tesco",
			productUrl: "https://www.tesco.com/groceries/en-GB/products/299608538",
			label: "Free range",
		});
		expect(fetchSpy).toHaveBeenCalledWith(
			"/api/product-choices",
			expect.objectContaining({
				method: "PUT",
				credentials: "same-origin",
			}),
		);
		expect(saved.choice).toEqual(mockChoice);

		await expect(
			upsertProductChoice({
				ingredientId: 10,
				retailerSlug: "tesco",
				productUrl: "https://evil.example/products/1",
			}),
		).rejects.toMatchObject({
			status: 400,
			message: "URL host does not belong to Tesco",
		});
	});

	it("clears a product choice and surfaces API errors", async () => {
		const fetchSpy = vi
			.spyOn(globalThis, "fetch")
			.mockResolvedValueOnce(
				new Response(
					JSON.stringify({ ok: true, ingredientId: 10, retailerSlug: "tesco" }),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				),
			)
			.mockResolvedValueOnce(
				new Response(JSON.stringify({ error: "Authentication required" }), {
					status: 401,
					headers: { "Content-Type": "application/json" },
				}),
			);

		const res = await clearProductChoice(10, "tesco");
		expect(fetchSpy).toHaveBeenCalledWith(
			"/api/product-choices/10/tesco",
			expect.objectContaining({ method: "DELETE", credentials: "same-origin" }),
		);
		expect(res).toEqual({ ok: true, ingredientId: 10, retailerSlug: "tesco" });

		await expect(clearProductChoice(10, "tesco")).rejects.toMatchObject({
			status: 401,
		});
	});
});

describe("plan portion API helpers", () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	it("omits portions when creating a plan without them", async () => {
		const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
			new Response(JSON.stringify({ id: 1, items: [] }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			}),
		);

		await createPlan([3, 4], "Friday");

		expect(fetchSpy).toHaveBeenCalledWith(
			"/api/plans",
			expect.objectContaining({
				method: "POST",
				credentials: "same-origin",
				body: JSON.stringify({ recipeIds: [3, 4], notes: "Friday" }),
			}),
		);
	});

	it("sends a portions array aligned with recipe ids, including null", async () => {
		const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
			new Response(JSON.stringify({ id: 2, items: [] }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			}),
		);

		await createPlan([3, 4, 5], undefined, [4, null, 20]);

		const [, init] = fetchSpy.mock.calls[0] ?? [];
		expect(JSON.parse(String(init?.body))).toEqual({
			recipeIds: [3, 4, 5],
			portions: [4, null, 20],
		});
	});

	it("patches one plan item and keeps null in the JSON body", async () => {
		const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
			new Response(
				JSON.stringify({
					recipeId: 11,
					title: "Stew",
					imageUrl: null,
					cookMinutes: 20,
					dayIndex: 0,
					portions: null,
					servings: 4,
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			),
		);

		const saved = await updatePlanItemPortions(8, 11, null);

		expect(fetchSpy).toHaveBeenCalledWith(
			"/api/plans/8/items/11",
			expect.objectContaining({
				method: "PATCH",
				credentials: "same-origin",
				body: JSON.stringify({ portions: null }),
			}),
		);
		expect(saved.portions).toBeNull();
	});

	it("surfaces a 400 when the portions value is rejected", async () => {
		vi.spyOn(globalThis, "fetch").mockResolvedValue(
			new Response(
				JSON.stringify({ error: "portions must be an integer from 1 to 20, or null" }),
				{ status: 400, headers: { "Content-Type": "application/json" } },
			),
		);

		await expect(updatePlanItemPortions(8, 11, 6)).rejects.toMatchObject({
			name: "ApiError",
			status: 400,
			message: "portions must be an integer from 1 to 20, or null",
		});
	});
});

describe("importRecipe", () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	it("posts the page url and returns the draft", async () => {
		const draft = { title: "Soup", sourceUrl: "https://recipes.example/soup" };
		const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
			new Response(JSON.stringify(draft), { status: 200, headers: { "Content-Type": "application/json" } }),
		);
		await expect(importRecipe("https://recipes.example/soup")).resolves.toEqual(draft);
		expect(fetchSpy).toHaveBeenCalledWith(
			"/api/recipes/import",
			expect.objectContaining({
				method: "POST",
				body: JSON.stringify({ url: "https://recipes.example/soup" }),
			}),
		);
	});

	it("surfaces the rate-limit message", async () => {
		vi.spyOn(globalThis, "fetch").mockResolvedValue(
			new Response(JSON.stringify({ error: "Too many recipe imports. Please try again later." }), {
				status: 429,
				headers: { "Content-Type": "application/json" },
			}),
		);
		await expect(importRecipe("https://recipes.example/soup")).rejects.toMatchObject({
			status: 429,
			message: "Too many recipe imports. Please try again later.",
		});
	});
});

const emptyBrowseQuery = {
	q: "",
	time: null,
	kcal: null,
	fav: false,
	sort: "newest" as const,
	page: 1,
};

describe("browse session requests", () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	it("fetches the session and the browse list without caching", async () => {
		const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
			const url = String(input);
			if (url.includes("/api/auth/me")) {
				return new Response(JSON.stringify({ user: { id: 1, email: "cook@example.com", name: "Cook" } }), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				});
			}
			return new Response(
				JSON.stringify({ items: [], total: 0, missingCount: 0, page: 1, pageSize: 24 }),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		});

		await getMe();
		await getBrowseRecipes(emptyBrowseQuery);

		expect(fetchSpy).toHaveBeenCalledWith(
			expect.stringContaining("/api/auth/me"),
			expect.objectContaining({ cache: "no-store" }),
		);
		expect(fetchSpy).toHaveBeenCalledWith(
			expect.stringContaining("/api/browse-recipes"),
			expect.objectContaining({ cache: "no-store" }),
		);
	});
});

describe("getBrowseRecipes", () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	it("treats a 503 without a search as a load failure", async () => {
		vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
			new Response("Service Unavailable", { status: 503, statusText: "Service Unavailable" }),
		);
		await expect(getBrowseRecipes(emptyBrowseQuery)).rejects.toThrow("Failed to fetch recipes");
		await expect(getBrowseRecipes(emptyBrowseQuery)).rejects.not.toBeInstanceOf(BrowseSearchUnavailableError);
	});

	it("treats our search-unavailable 503 as a search failure only when a search is present", async () => {
		vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
			new Response(JSON.stringify({ error: "Search is unavailable" }), {
				status: 503,
				headers: { "Content-Type": "application/json" },
			}),
		);
		await expect(getBrowseRecipes({ ...emptyBrowseQuery, q: "soup", sort: "relevance" })).rejects.toBeInstanceOf(
			BrowseSearchUnavailableError,
		);
		await expect(getBrowseRecipes(emptyBrowseQuery)).rejects.toThrow("Failed to fetch recipes");
	});

	it("treats a generic 503 during a search as a load failure", async () => {
		vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
			new Response("Service Unavailable", { status: 503, statusText: "Service Unavailable" }),
		);
		await expect(getBrowseRecipes({ ...emptyBrowseQuery, q: "soup", sort: "relevance" })).rejects.toThrow(
			"Failed to fetch recipes",
		);
	});
});
