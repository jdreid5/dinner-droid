import { afterEach, describe, expect, it } from "vitest";
import {
	clearPendingBrowseSearch,
	navigateBrowse,
	readBrowseQuery,
	resetBrowseNavigationForTests,
} from "./browseNavigation";

describe("browseNavigation", () => {
	afterEach(() => {
		resetBrowseNavigationForTests();
		window.history.replaceState({}, "", "/recipes");
	});

	it("does not keep a pending address after Back", () => {
		window.history.replaceState({}, "", "/recipes");
		navigateBrowse(
			{
				push: (href) => window.history.pushState({}, "", href),
				replace: (href) => window.history.replaceState({}, "", href),
			},
			"/recipes",
			{ q: "", time: 30, kcal: null, fav: false, sort: "newest", page: 1 },
			"push",
		);
		expect(readBrowseQuery().time).toBe(30);

		window.history.replaceState({}, "", "/recipes");
		window.dispatchEvent(new PopStateEvent("popstate"));

		expect(readBrowseQuery().time).toBeNull();
		expect(readBrowseQuery().kcal).toBeNull();
	});

	it("does not keep a pending address after leaving Browse", () => {
		window.history.replaceState({}, "", "/recipes");
		navigateBrowse(
			{
				push: (href) => window.history.pushState({}, "", href),
				replace: (href) => window.history.replaceState({}, "", href),
			},
			"/recipes",
			{ q: "", time: 30, kcal: null, fav: false, sort: "newest", page: 1 },
			"push",
		);
		expect(readBrowseQuery().time).toBe(30);

		clearPendingBrowseSearch();
		window.history.replaceState({}, "", "/recipes");

		expect(readBrowseQuery().time).toBeNull();
	});
});
