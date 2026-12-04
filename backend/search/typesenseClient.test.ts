import { afterEach, describe, expect, it, vi } from "vitest";
import {
	DEV_DEFAULT_TYPESENSE_API_KEY,
	getTypesenseAdminClient,
	getTypesenseSearchClient,
	resetTypesenseClients,
	resolveTypesenseAdminKey,
	resolveTypesenseSearchKey,
} from "./typesenseClient";

describe("resolveTypesenseAdminKey", () => {
	it("returns TYPESENSE_API_KEY when set", () => {
		expect(
			resolveTypesenseAdminKey({ NODE_ENV: "production", TYPESENSE_API_KEY: "admin-secret" }),
		).toBe("admin-secret");
	});

	it("trims whitespace from TYPESENSE_API_KEY", () => {
		expect(
			resolveTypesenseAdminKey({ NODE_ENV: "development", TYPESENSE_API_KEY: "  admin-key  " }),
		).toBe("admin-key");
	});

	it("falls back to dev default when unset in development", () => {
		expect(resolveTypesenseAdminKey({ NODE_ENV: "development" })).toBe(
			DEV_DEFAULT_TYPESENSE_API_KEY,
		);
		expect(resolveTypesenseAdminKey({})).toBe(DEV_DEFAULT_TYPESENSE_API_KEY);
	});

	it("throws in production when TYPESENSE_API_KEY is unset or blank", () => {
		expect(() => resolveTypesenseAdminKey({ NODE_ENV: "production" })).toThrow(
			/TYPESENSE_API_KEY must be set in production/,
		);
		expect(() =>
			resolveTypesenseAdminKey({ NODE_ENV: "production", TYPESENSE_API_KEY: "   " }),
		).toThrow(/TYPESENSE_API_KEY must be set in production/);
	});
});

describe("resolveTypesenseSearchKey", () => {
	it("prefers TYPESENSE_SEARCH_API_KEY when set", () => {
		expect(
			resolveTypesenseSearchKey({
				NODE_ENV: "production",
				TYPESENSE_API_KEY: "admin-key",
				TYPESENSE_SEARCH_API_KEY: "search-only-key",
			}),
		).toBe("search-only-key");

		expect(
			resolveTypesenseSearchKey({
				NODE_ENV: "development",
				TYPESENSE_API_KEY: "admin-key",
				TYPESENSE_SEARCH_API_KEY: "search-only-key",
			}),
		).toBe("search-only-key");
	});

	it("falls back to TYPESENSE_API_KEY then dev default in development", () => {
		expect(
			resolveTypesenseSearchKey({
				NODE_ENV: "development",
				TYPESENSE_API_KEY: "local-admin-key",
			}),
		).toBe("local-admin-key");

		expect(resolveTypesenseSearchKey({ NODE_ENV: "development" })).toBe(
			DEV_DEFAULT_TYPESENSE_API_KEY,
		);
	});

	it("throws in production when TYPESENSE_SEARCH_API_KEY is unset", () => {
		expect(() =>
			resolveTypesenseSearchKey({
				NODE_ENV: "production",
				TYPESENSE_API_KEY: "admin-key",
			}),
		).toThrow(/TYPESENSE_SEARCH_API_KEY must be set in production/);

		expect(() =>
			resolveTypesenseSearchKey({
				NODE_ENV: "production",
				TYPESENSE_API_KEY: "admin-key",
				TYPESENSE_SEARCH_API_KEY: "   ",
			}),
		).toThrow(/TYPESENSE_SEARCH_API_KEY must be set in production/);
	});
});

describe("Typesense client singletons", () => {
	const originalEnv = { ...process.env };

	afterEach(() => {
		process.env = { ...originalEnv };
		resetTypesenseClients();
		vi.restoreAllMocks();
	});

	it("configures distinct keys for admin and search clients", () => {
		process.env.NODE_ENV = "production";
		process.env.TYPESENSE_API_KEY = "prod-admin-key";
		process.env.TYPESENSE_SEARCH_API_KEY = "prod-search-key";

		const admin = getTypesenseAdminClient();
		const search = getTypesenseSearchClient();

		expect(admin).not.toBe(search);
		expect(admin.configuration.apiKey).toBe("prod-admin-key");
		expect(search.configuration.apiKey).toBe("prod-search-key");
	});

	it("throws in production when required keys are missing", () => {
		process.env.NODE_ENV = "production";
		delete process.env.TYPESENSE_API_KEY;
		delete process.env.TYPESENSE_SEARCH_API_KEY;

		expect(() => getTypesenseAdminClient()).toThrow(/TYPESENSE_API_KEY/);
		expect(() => getTypesenseSearchClient()).toThrow(/TYPESENSE_SEARCH_API_KEY/);
	});

	it("uses the search-only client in searchRecipes", async () => {
		process.env.NODE_ENV = "production";
		process.env.TYPESENSE_API_KEY = "prod-admin-key";
		process.env.TYPESENSE_SEARCH_API_KEY = "prod-search-key";

		const searchClient = getTypesenseSearchClient();
		const adminClient = getTypesenseAdminClient();

		const searchMock = vi.fn().mockResolvedValue({ hits: [] });
		const adminCollectionsSpy = vi.spyOn(adminClient, "collections");
		const searchCollectionsSpy = vi.spyOn(searchClient, "collections").mockReturnValue({
			documents: () => ({ search: searchMock }),
		} as unknown as ReturnType<typeof searchClient.collections>);

		const { searchRecipes } = await import("./searchRecipes");
		const results = await searchRecipes({} as never, "curry");

		expect(results).toEqual([]);
		expect(searchCollectionsSpy).toHaveBeenCalledWith("recipes");
		expect(searchMock).toHaveBeenCalledWith(expect.objectContaining({ q: "curry" }));
		expect(adminCollectionsSpy).not.toHaveBeenCalled();
	});
});
