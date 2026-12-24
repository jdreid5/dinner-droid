import { afterEach, describe, expect, it } from "vitest";
import {
	clearBrowseCache,
	readBrowseCache,
	rememberBrowseScroll,
	writeBrowseCache,
} from "./browseCache";

const result = {
	items: [{ id: 1, title: "Stew", imageUrl: null, cookMinutes: 20, calories: 400, protein: 20 }],
	total: 1,
	missingCount: 0,
	page: 1,
	pageSize: 24,
};

describe("browseCache", () => {
	afterEach(() => {
		clearBrowseCache();
	});

	it("returns a result only for the same user and exact address", () => {
		writeBrowseCache({ userId: 1, href: "/recipes?page=3", result, fallback: false });
		expect(readBrowseCache(1, "/recipes?page=3")?.result.items[0]?.title).toBe("Stew");
		expect(readBrowseCache(1, "/recipes")).toBeNull();
		expect(readBrowseCache(2, "/recipes?page=3")).toBeNull();
	});

	it("drops the cached list when it is cleared", () => {
		writeBrowseCache({ userId: 1, href: "/recipes", result, fallback: false });
		rememberBrowseScroll(1, "/recipes", 1200);
		clearBrowseCache();
		expect(readBrowseCache(1, "/recipes")).toBeNull();
	});
});
