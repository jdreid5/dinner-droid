import { describe, expect, it } from "vitest";
import {
	browseHref,
	parseBrowseSearchParams,
} from "./browseQuery";

describe("parseBrowseSearchParams", () => {
	it("ignores unknown, repeated, and malformed values", () => {
		const params = new URLSearchParams("q=pasta&q=soup&time=12&kcal=500&kcal=650&fav=1&sort=nope&page=abc");
		expect(parseBrowseSearchParams(params)).toEqual({
			q: "",
			time: null,
			kcal: null,
			fav: true,
			sort: "newest",
			sortPinned: false,
			page: 1,
		});
	});

	it("defaults to random, and to newest when a filter is on", () => {
		expect(parseBrowseSearchParams(new URLSearchParams())).toMatchObject({ sort: "random", page: 1 });
		expect(parseBrowseSearchParams(new URLSearchParams("page=3"))).toMatchObject({ sort: "random", page: 1 });
		expect(parseBrowseSearchParams(new URLSearchParams("time=30"))).toMatchObject({ sort: "newest" });
		expect(browseHref("/recipes", parseBrowseSearchParams(new URLSearchParams("sort=newest")))).toBe(
			"/recipes?sort=newest",
		);
	});

	it("omits defaults from the address", () => {
		expect(
			browseHref("/recipes", {
				q: "",
				time: null,
				kcal: null,
				fav: false,
				sort: "random",
				page: 1,
			}),
		).toBe("/recipes");
		expect(
			browseHref("/recipes", {
				q: "stew",
				time: 30,
				kcal: null,
				fav: false,
				sort: "relevance",
				page: 2,
			}),
		).toBe("/recipes?q=stew&time=30&page=2");
	});
});
