import { describe, expect, it } from "vitest";
import {
	paginateBrowseRecipes,
	parseBrowseQuery,
	recipeMissingOnlyFilteredValues,
	recipePassesValueFilters,
	sortBrowseRecipes,
	type BrowseRecipeRow,
} from "./lib/browseQuery";

function recipe(partial: Partial<BrowseRecipeRow> & Pick<BrowseRecipeRow, "id" | "title">): BrowseRecipeRow {
	return {
		imageUrl: null,
		cookMinutes: 20,
		calories: 400,
		protein: 20,
		createdAt: new Date("2024-01-01T00:00:00.000Z"),
		...partial,
	};
}

describe("parseBrowseQuery", () => {
	it("uses newest without a search and relevance with a search", () => {
		expect(parseBrowseQuery({}).sort).toBe("newest");
		expect(parseBrowseQuery({ q: "pasta" }).sort).toBe("relevance");
	});

	it("ignores unknown, repeated, and badly formed values", () => {
		expect(
			parseBrowseQuery({
				q: ["pasta", "soup"],
				time: ["30", "20"],
				kcal: "999",
				fav: "yes",
				sort: "spicy",
				page: "0",
			}),
		).toEqual({
			q: "",
			time: null,
			kcal: null,
			fav: false,
			sort: "newest",
			page: 1,
		});
	});

	it("falls back from relevance when the search is empty", () => {
		expect(parseBrowseQuery({ sort: "relevance" }).sort).toBe("newest");
	});
});

describe("browse filters and missing values", () => {
	it("includes the limit itself and excludes missing values", () => {
		expect(recipePassesValueFilters({ cookMinutes: 30, calories: 500 }, { time: 30, kcal: 500 })).toBe(true);
		expect(recipePassesValueFilters({ cookMinutes: 31, calories: 500 }, { time: 30, kcal: null })).toBe(false);
		expect(recipePassesValueFilters({ cookMinutes: null, calories: 400 }, { time: 30, kcal: null })).toBe(false);
		expect(recipePassesValueFilters({ cookMinutes: 0, calories: 0 }, { time: 20, kcal: 500 })).toBe(true);
	});

	it("counts a recipe as missing only when every present limit still matches", () => {
		expect(recipeMissingOnlyFilteredValues({ cookMinutes: 60, calories: null }, { time: 30, kcal: 500 })).toBe(false);
		expect(recipeMissingOnlyFilteredValues({ cookMinutes: 20, calories: null }, { time: 30, kcal: 500 })).toBe(true);
		expect(recipeMissingOnlyFilteredValues({ cookMinutes: null, calories: null }, { time: 30, kcal: null })).toBe(true);
	});
});

describe("browse sorting and paging", () => {
	it("puts missing sort values last and keeps 0 first for quickest", () => {
		const rows = [
			recipe({ id: 1, title: "Slow", cookMinutes: 40 }),
			recipe({ id: 2, title: "Unknown", cookMinutes: null }),
			recipe({ id: 3, title: "Instant", cookMinutes: 0 }),
		];
		expect(sortBrowseRecipes(rows, "quickest", null).map((row) => row.id)).toEqual([3, 1, 2]);
	});

	it("breaks title ties with id and ignores capitals", () => {
		const rows = [
			recipe({ id: 2, title: "apple cake", cookMinutes: 10 }),
			recipe({ id: 1, title: "Apple Cake", cookMinutes: 10 }),
		];
		expect(sortBrowseRecipes(rows, "quickest", null).map((row) => row.id)).toEqual([1, 2]);
	});

	it("clamps a page past the end to the last page", () => {
		const rows = Array.from({ length: 60 }, (_, index) => index + 1);
		expect(paginateBrowseRecipes(rows, 999)).toEqual({
			items: rows.slice(48, 60),
			page: 3,
			total: 60,
		});
	});
});
