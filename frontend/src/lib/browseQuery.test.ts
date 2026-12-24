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
			page: 1,
		});
	});

	it("omits defaults from the address", () => {
		expect(
			browseHref("/recipes", {
				q: "",
				time: null,
				kcal: null,
				fav: false,
				sort: "newest",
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
