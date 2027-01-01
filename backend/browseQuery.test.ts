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
	it("uses random without a search or filter, newest with a filter, and relevance with a search", () => {
		expect(parseBrowseQuery({}).sort).toBe("random");
		expect(parseBrowseQuery({ time: "30" }).sort).toBe("newest");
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
			sort: "random",
			page: 1,
		});
	});

	it("falls back from relevance when the search is empty", () => {
		expect(parseBrowseQuery({ sort: "relevance" }).sort).toBe("random");
		expect(parseBrowseQuery({ sort: "relevance", time: "30" }).sort).toBe("newest");
	});

	it("ignores page on the random view and rejects random while searching or filtering", () => {
		expect(parseBrowseQuery({ page: "2" })).toMatchObject({ sort: "random", page: 1 });
		expect(parseBrowseQuery({ sort: "random", q: "pasta" }).sort).toBe("relevance");
		expect(parseBrowseQuery({ sort: "random", fav: "1" }).sort).toBe("newest");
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

	it("breaks newest ties with the higher id", () => {
		const createdAt = new Date("2024-07-01T00:00:00.000Z");
		const rows = [
			recipe({ id: 1, title: "Older id", createdAt }),
			recipe({ id: 2, title: "Newer id", createdAt }),
		];
		expect(sortBrowseRecipes(rows, "newest", null).map((row) => row.id)).toEqual([2, 1]);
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
