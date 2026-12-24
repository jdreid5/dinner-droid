import { beforeEach, describe, expect, it, vi } from "vitest";
import { RECIPE_COLLECTION } from "./recipeCollection";
import { searchVisibleRecipeIds, SearchUnavailableError } from "./searchVisibleRecipeIds";
import { getTypesenseSearchClient } from "./typesenseClient";

vi.mock("./typesenseClient", () => ({
	getTypesenseSearchClient: vi.fn(),
}));

function installMultiSearch(perform: ReturnType<typeof vi.fn>) {
	vi.mocked(getTypesenseSearchClient).mockReturnValue({
		multiSearch: { perform },
	} as unknown as ReturnType<typeof getTypesenseSearchClient>);
}

describe("searchVisibleRecipeIds", () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	it("returns no ids for a blank query or an empty visible set", async () => {
		const perform = vi.fn();
		installMultiSearch(perform);
		await expect(searchVisibleRecipeIds("  ", [1, 2])).resolves.toEqual([]);
		await expect(searchVisibleRecipeIds("pasta", [])).resolves.toEqual([]);
		expect(perform).not.toHaveBeenCalled();
	});

	it("asks Typesense to rank only the visible ids and pages past 250 hits", async () => {
		const perform = vi
			.fn()
			.mockResolvedValueOnce({
				results: [
					{
						found: 251,
						hits: Array.from({ length: 250 }, (_, index) => ({
							document: { id: String(index + 1), title: "Pasta", ingredients: [] },
						})),
					},
				],
			})
			.mockResolvedValueOnce({
				results: [
					{
						found: 251,
						hits: [{ document: { id: "251", title: "Pasta", ingredients: [] } }],
					},
				],
			});
		installMultiSearch(perform);

		const visible = Array.from({ length: 300 }, (_, index) => index + 1);
		await expect(searchVisibleRecipeIds("pasta", visible)).resolves.toHaveLength(251);

		expect(perform).toHaveBeenCalledTimes(2);
		expect(perform.mock.calls[0]?.[0].searches[0]).toEqual(
			expect.objectContaining({
				collection: RECIPE_COLLECTION,
				q: "pasta",
				filter_by: `id:[${visible.join(",")}]`,
				per_page: 250,
				page: 1,
			}),
		);
		expect(perform.mock.calls[1]?.[0].searches[0].page).toBe(2);
	});

	it("drops hits that are not in the visible id list", async () => {
		installMultiSearch(
			vi.fn().mockResolvedValue({
				results: [
					{
						found: 2,
						hits: [
							{ document: { id: "9", title: "Hidden", ingredients: [] } },
							{ document: { id: "2", title: "Visible", ingredients: [] } },
						],
					},
				],
			}),
		);

		await expect(searchVisibleRecipeIds("stew", [2, 3])).resolves.toEqual([2]);
	});

	it("turns Typesense failures into SearchUnavailableError", async () => {
		installMultiSearch(vi.fn().mockRejectedValue(new Error("offline")));
		await expect(searchVisibleRecipeIds("soup", [1])).rejects.toBeInstanceOf(SearchUnavailableError);
	});
});
