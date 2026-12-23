import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ShoppingListItem } from "@/app/types/recipe";
import { getAllRetailers } from "@/lib/retailer";
import {
	applyChecklistToggle,
	emptyGuidedProgress,
	getGuidedScreen,
	goToPreviousItem,
	guidedProgressStorageKey,
	markItemDone,
	markItemSkipped,
	markMissingTickQuantitiesUnknown,
	markQuantityChecked,
	parseGuidedProgress,
	readGuidedProgressRaw,
	reconcileShoppingProgress,
	resetGuidedProgressCache,
	resolveRetailerLink,
	reviewSkippedItems,
	serializeGuidedProgress,
	snapshotMissingTickQuantities,
	subscribeGuidedProgress,
	toKeyedShoppingItems,
	updateGuidedProgress,
	type GuidedItem,
	type GuidedProgress,
} from "./guidedShopping";

const list: GuidedItem[] = [{ key: "a" }, { key: "b" }, { key: "c" }, { key: "d" }];

function screenKey(progress: GuidedProgress, visible: GuidedItem[] = list) {
	const screen = getGuidedScreen(visible, progress);
	if (screen.kind !== "item") return screen.kind;
	return screen.item.key;
}

describe("guided shopping navigation", () => {
	it("starts on the first pending item", () => {
		const screen = getGuidedScreen(list, emptyGuidedProgress());
		expect(screen).toMatchObject({ kind: "item", position: 1, total: 4, state: "pending", canGoBack: false });
		if (screen.kind === "item") expect(screen.item.key).toBe("a");
	});

	it("returns an empty screen when nothing is visible", () => {
		expect(getGuidedScreen([], emptyGuidedProgress())).toEqual({ kind: "empty" });
	});

	it("Done walks forward and finishes when every item is done", () => {
		let progress = emptyGuidedProgress();
		progress = markItemDone(list, progress, "a");
		expect(progress).toMatchObject({ cursorKey: "b", phase: "shop", done: ["a"], skipped: [] });
		progress = markItemDone(list, progress, "b");
		progress = markItemDone(list, progress, "c");
		expect(screenKey(progress)).toBe("d");
		progress = markItemDone(list, progress, "d");
		expect(progress.phase).toBe("finished");
		expect(progress.cursorKey).toBeNull();
		const screen = getGuidedScreen(list, progress);
		expect(screen).toMatchObject({ kind: "finished", doneCount: 4, skippedCount: 0, total: 4, canGoBack: true });
	});

	it("Skip defers the item and revisits skipped items once at the end", () => {
		let progress = emptyGuidedProgress();
		progress = markItemSkipped(list, progress, "a");
		expect(progress).toMatchObject({ cursorKey: "b", phase: "shop", skipped: ["a"], done: [] });
		expect(screenKey(progress)).toBe("b");

		progress = markItemSkipped(list, progress, "b");
		progress = markItemSkipped(list, progress, "c");
		expect(screenKey(progress)).toBe("d");

		progress = markItemSkipped(list, progress, "d");
		expect(progress.phase).toBe("review");
		expect(progress.cursorKey).toBe("a");
		expect(getGuidedScreen(list, progress)).toMatchObject({
			kind: "item",
			position: 1,
			state: "skipped",
		});

		progress = markItemSkipped(list, progress, "a");
		expect(progress.cursorKey).toBe("b");
		progress = markItemSkipped(list, progress, "b");
		progress = markItemSkipped(list, progress, "c");
		progress = markItemSkipped(list, progress, "d");
		expect(progress.phase).toBe("finished");
		const screen = getGuidedScreen(list, progress);
		expect(screen.kind).toBe("finished");
		if (screen.kind === "finished") {
			expect(screen.skippedItems.map((item) => item.key)).toEqual(["a", "b", "c", "d"]);
		}
	});

	it("does not immediately re-show the only item after Skip", () => {
		const only = [{ key: "a" }];
		const progress = markItemSkipped(only, emptyGuidedProgress(), "a");
		expect(progress.phase).toBe("finished");
		expect(getGuidedScreen(only, progress).kind).toBe("finished");
	});

	it("reviews an earlier skip after the last pending item is done", () => {
		let progress = markItemSkipped(list, emptyGuidedProgress(), "a");
		progress = markItemDone(list, progress, "b");
		progress = markItemDone(list, progress, "c");
		progress = markItemDone(list, progress, "d");
		expect(progress).toMatchObject({ phase: "review", cursorKey: "a" });
		expect(progress.done).toEqual(["b", "c", "d"]);
		expect(progress.skipped).toEqual(["a"]);

		progress = markItemDone(list, progress, "a");
		expect(progress.phase).toBe("finished");
		expect(progress.done).toContain("a");
		expect(progress.skipped).not.toContain("a");
	});

	it("Done during review moves to the next skipped item instead of restarting", () => {
		let progress = emptyGuidedProgress();
		for (const key of ["a", "b", "c", "d"]) {
			progress = markItemSkipped(list, progress, key);
		}
		expect(progress.cursorKey).toBe("a");
		progress = markItemDone(list, progress, "a");
		expect(progress.cursorKey).toBe("b");
		expect(progress.phase).toBe("review");
		expect(progress.done).toEqual(["a"]);
		expect(progress.skipped).toEqual(["b", "c", "d"]);
	});

	it("visits a pending item left behind before finishing", () => {
		let progress = emptyGuidedProgress();
		progress = markItemDone(list, progress, "a");
		progress = markItemDone(list, progress, "b");
		progress = markItemDone(list, progress, "c");
		expect(progress.cursorKey).toBe("d");
		progress = applyChecklistToggle(list, progress, "a", false);
		expect(progress.cursorKey).toBe("d");
		expect(progress.done).not.toContain("a");

		progress = markItemDone(list, progress, "d");
		expect(progress).toMatchObject({ phase: "shop", cursorKey: "a" });
		progress = markItemDone(list, progress, "a");
		expect(progress.phase).toBe("finished");
	});

	it("Back moves to the previous visible item and is a no-op on the first", () => {
		const start = emptyGuidedProgress();
		expect(serializeGuidedProgress(goToPreviousItem(list, start))).toBe(serializeGuidedProgress(start));

		let progress = markItemDone(list, start, "a");
		expect(getGuidedScreen(list, progress)).toMatchObject({ canGoBack: true, position: 2 });
		progress = goToPreviousItem(list, progress);
		expect(progress.cursorKey).toBe("a");
		expect(getGuidedScreen(list, progress)).toMatchObject({ state: "done", canGoBack: false, position: 1 });
	});

	it("Back from the finished screen opens the last item", () => {
		let progress = emptyGuidedProgress();
		for (const key of ["a", "b", "c", "d"]) progress = markItemDone(list, progress, key);
		progress = goToPreviousItem(list, progress);
		expect(progress).toMatchObject({ phase: "shop", cursorKey: "d" });
		expect(getGuidedScreen(list, progress)).toMatchObject({ state: "done", position: 4 });
	});

	it("Back during review stays in review when the previous item is still skipped", () => {
		let progress = emptyGuidedProgress();
		for (const key of ["a", "b", "c", "d"]) progress = markItemSkipped(list, progress, key);
		expect(progress.cursorKey).toBe("a");
		progress = markItemSkipped(list, progress, "a");
		expect(progress.cursorKey).toBe("b");
		progress = goToPreviousItem(list, progress);
		expect(progress).toMatchObject({ cursorKey: "a", phase: "review" });
		progress = markItemSkipped(list, progress, "a");
		expect(progress.cursorKey).toBe("b");
		expect(progress.phase).toBe("review");
	});

	it("reviewSkipped reopens the first skipped item and finishes when there are none", () => {
		let progress = emptyGuidedProgress();
		progress = markItemSkipped(list, progress, "b");
		progress = markItemDone(list, progress, "a");
		progress = markItemDone(list, progress, "c");
		progress = markItemDone(list, progress, "d");
		expect(progress.phase).toBe("review");
		progress = markItemSkipped(list, progress, "b");
		expect(progress.phase).toBe("finished");

		progress = reviewSkippedItems(list, progress);
		expect(progress).toMatchObject({ phase: "review", cursorKey: "b" });

		progress = markItemDone(list, progress, "b");
		expect(progress.phase).toBe("finished");
		expect(reviewSkippedItems(list, progress).phase).toBe("finished");
	});

	it("checklist ticks on the current item advance, and other ticks do not move the cursor", () => {
		let progress = emptyGuidedProgress();
		progress = applyChecklistToggle(list, progress, "c", true);
		expect(progress.cursorKey).toBeNull();
		expect(progress.done).toEqual(["c"]);
		expect(screenKey(progress)).toBe("a");

		progress = applyChecklistToggle(list, progress, "a", true);
		expect(progress.cursorKey).toBe("b");
		expect(progress.done).toEqual(["c", "a"]);
	});

	it("checking the last remaining items from the checklist finishes the list", () => {
		let progress = emptyGuidedProgress();
		for (const key of ["b", "c", "d", "a"]) {
			progress = applyChecklistToggle(list, progress, key, true);
		}
		expect(progress.phase).toBe("finished");
		expect(getGuidedScreen(list, progress)).toMatchObject({ kind: "finished", doneCount: 4 });
	});

	it("unticking the finished list reopens that item", () => {
		let progress = emptyGuidedProgress();
		for (const key of ["a", "b", "c", "d"]) progress = markItemDone(list, progress, key);
		progress = applyChecklistToggle(list, progress, "b", false);
		expect(progress).toMatchObject({ phase: "shop", cursorKey: "b" });
		expect(progress.done).not.toContain("b");
		expect(getGuidedScreen(list, progress)).toMatchObject({ state: "pending", position: 2 });
	});

	it("unticking a done item behind the cursor leaves the current item in place", () => {
		let progress = markItemDone(list, emptyGuidedProgress(), "a");
		progress = applyChecklistToggle(list, progress, "a", false);
		expect(progress.cursorKey).toBe("b");
		expect(progress.done).toEqual([]);
		expect(screenKey(progress)).toBe("b");
		progress = goToPreviousItem(list, progress);
		expect(getGuidedScreen(list, progress)).toMatchObject({ state: "pending" });
		if (getGuidedScreen(list, progress).kind === "item") {
			expect(getGuidedScreen(list, progress)).toMatchObject({ item: { key: "a" } });
		}
	});

	it("Skip on a done item clears the tick and sends it to the review pass", () => {
		let progress = markItemDone(list, emptyGuidedProgress(), "a");
		progress = goToPreviousItem(list, progress);
		progress = markItemSkipped(list, progress, "a");
		expect(progress.done).not.toContain("a");
		expect(progress.skipped).toContain("a");
		expect(progress.cursorKey).toBe("b");
	});

	it("falls back when the saved cursor is not in the visible list", () => {
		const visible = [{ key: "a" }, { key: "b" }];
		const hiddenCursor = { ...emptyGuidedProgress(), cursorKey: "salt|" };
		expect(screenKey(hiddenCursor, visible)).toBe("a");

		const allDone = { ...hiddenCursor, done: ["a", "b"] };
		expect(getGuidedScreen(visible, allDone).kind).toBe("finished");
	});

	it("ignores a stored cursor that points at a hidden pantry item and resumes it when shown again", () => {
		const withPantry = [{ key: "a" }, { key: "salt|" }];
		const progress = { ...emptyGuidedProgress(), cursorKey: "salt|" };
		expect(screenKey(progress, [{ key: "a" }])).toBe("a");
		expect(screenKey(progress, withPantry)).toBe("salt|");
	});
});

describe("guided shopping list ordering", () => {
	const items: ShoppingListItem[] = [
		{ name: "salt", qty: null, unit: null, isPantry: true },
		{ name: "chicken breast", qty: 500, unit: "g", isPantry: false },
		{ name: "pepper", qty: null, unit: null, isPantry: true },
		{ name: "onions", qty: 2, unit: null, isPantry: false },
	];

	it("orders shopping items by aisle before pantry items", () => {
		expect(toKeyedShoppingItems(items, false).map((item) => item.key)).toEqual([
			"onions|",
			"chicken breast|g",
			"salt|",
			"pepper|",
		]);
	});

	it("drops pantry items when they are hidden", () => {
		expect(toKeyedShoppingItems(items, true).map((item) => item.name)).toEqual([
			"onions",
			"chicken breast",
		]);
	});

	it("follows aisle order for a mixed basket", () => {
		const basket: ShoppingListItem[] = [
			{ name: "rice", qty: 1, unit: null, isPantry: false },
			{ name: "cheddar", qty: 1, unit: null, isPantry: false },
			{ name: "salt", qty: null, unit: null, isPantry: true },
			{ name: "chicken breast", qty: 1, unit: null, isPantry: false },
			{ name: "onions", qty: 1, unit: null, isPantry: false },
			{ name: "pepper", qty: null, unit: null, isPantry: true },
			{ name: "bread", qty: 1, unit: null, isPantry: false },
		];
		expect(toKeyedShoppingItems(basket, false).map((item) => item.name)).toEqual([
			"onions",
			"chicken breast",
			"cheddar",
			"bread",
			"rice",
			"salt",
			"pepper",
		]);
	});
});

describe("resolveRetailerLink", () => {
	it("uses a safe pinned https URL", () => {
		expect(resolveRetailerLink({
			retailerSlug: "tesco",
			ingredientName: "chicken breast",
			pinnedUrl: "https://www.tesco.com/groceries/en-GB/products/299608538",
		})).toEqual({
			href: "https://www.tesco.com/groceries/en-GB/products/299608538",
			pinned: true,
		});
	});

	it.each([
		"http://www.tesco.com/groceries/en-GB/products/1",
		"javascript:alert(1)",
		"HTTPS://www.tesco.com/products/1",
		"",
		"   ",
		null,
		undefined,
	])("falls back to search for unsafe pinned url %s", (pinnedUrl) => {
		const link = resolveRetailerLink({
			retailerSlug: "tesco",
			ingredientName: "chicken breast",
			pinnedUrl,
		});
		expect(link.pinned).toBe(false);
		expect(link.href).toBe("https://www.tesco.com/shop/en-GB/search?query=chicken%20breast");
	});

	it("builds a normalised search URL for every retailer", () => {
		for (const retailer of getAllRetailers()) {
			const link = resolveRetailerLink({
				retailerSlug: retailer.slug,
				ingredientName: "large fresh chicken breast",
			});
			expect(link.pinned).toBe(false);
			expect(link.href).toBe(
				retailer.searchUrlTemplate.replace("{query}", "chicken%20breast"),
			);
		}
	});
});

describe("guided progress persistence", () => {
	beforeEach(() => {
		resetGuidedProgressCache();
		window.localStorage.clear();
	});

	it("round-trips progress and drops invalid values", () => {
		const progress: GuidedProgress = {
			done: ["a", "a"],
			skipped: ["b", "a", "c"],
			cursorKey: "c",
			phase: "review",
		};
		const parsed = parseGuidedProgress(serializeGuidedProgress({
			...progress,
			done: ["a"],
			skipped: ["b", "c"],
		}));
		expect(parsed).toEqual({
			done: ["a"],
			skipped: ["b", "c"],
			cursorKey: "c",
			phase: "review",
			checkedQty: {},
			lastSeenQty: {},
			review: [],
			unknownQty: [],
		});

		expect(parseGuidedProgress("")).toEqual(emptyGuidedProgress());
		expect(parseGuidedProgress("not-json")).toEqual(emptyGuidedProgress());
		expect(parseGuidedProgress("null")).toEqual(emptyGuidedProgress());
		expect(parseGuidedProgress(JSON.stringify({
			done: ["ok", 4],
			skipped: "nope",
			cursorKey: "",
			phase: "nope",
		}))).toEqual({
			done: [],
			skipped: [],
			cursorKey: null,
			phase: "shop",
			checkedQty: {},
			lastSeenQty: {},
			review: [],
			unknownQty: [],
		});
	});

	it("keeps ticks saved in the previous name-and-unit format", () => {
		const parsed = parseGuidedProgress(JSON.stringify({
			done: ["onions|"],
			skipped: [],
			cursorKey: null,
			phase: "shop",
		}));
		expect(parsed.done).toEqual(["onions|"]);
		expect(parsed.checkedQty).toEqual({});
		expect(parsed.lastSeenQty).toEqual({});
	});

	it("done wins when a key is stored as both done and skipped", () => {
		expect(parseGuidedProgress(JSON.stringify({
			done: ["a"],
			skipped: ["a", "b"],
			cursorKey: null,
			phase: "shop",
		}))).toMatchObject({ done: ["a"], skipped: ["b"] });
	});

	it("stores progress per plan and notifies subscribers", () => {
		const listener = vi.fn();
		const unsubscribe = subscribeGuidedProgress(listener);

		updateGuidedProgress(7, (prev) => markItemDone(list, prev, "a"));
		expect(listener).toHaveBeenCalledTimes(1);
		expect(window.localStorage.getItem(guidedProgressStorageKey(7))).toContain("\"cursorKey\":\"b\"");
		expect(readGuidedProgressRaw(8)).toBe("");
		expect(parseGuidedProgress(readGuidedProgressRaw(7)).cursorKey).toBe("b");

		updateGuidedProgress(7, (prev) => prev);
		expect(listener).toHaveBeenCalledTimes(1);

		unsubscribe();
		updateGuidedProgress(7, (prev) => markItemDone(list, prev, "b"));
		expect(listener).toHaveBeenCalledTimes(1);
	});

	it("keeps the session going when localStorage throws", () => {
		const getItem = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
			throw new Error("disabled");
		});
		const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
			throw new Error("disabled");
		});

		updateGuidedProgress(4, (prev) => markItemDone([{ key: "a" }, { key: "b" }], prev, "a"));
		expect(parseGuidedProgress(readGuidedProgressRaw(4))).toMatchObject({
			done: ["a"],
			cursorKey: "b",
		});

		getItem.mockRestore();
		setItem.mockRestore();
	});

	it("uses memory after a write fails even if later reads would succeed", () => {
		const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
			throw new Error("full");
		});

		updateGuidedProgress(5, (prev) => markItemSkipped([{ key: "a" }, { key: "b" }], prev, "a"));
		setItem.mockRestore();
		window.localStorage.setItem(guidedProgressStorageKey(5), "{\"done\":[],\"skipped\":[],\"cursorKey\":null,\"phase\":\"shop\"}");

		expect(parseGuidedProgress(readGuidedProgressRaw(5)).cursorKey).toBe("b");
	});
});

describe("shopping progress after a plan edit", () => {
	it("keeps ticks for items whose amount did not change", () => {
		const progress = reconcileShoppingProgress(
			{
				...emptyGuidedProgress(),
				done: ["onions|", "salt|"],
				checkedQty: { "onions|": 2, "salt|": null },
				lastSeenQty: { "onions|": 2, "salt|": null, "carrot|g": 100 },
			},
			[
				{ key: "onions|", qty: 2 },
				{ key: "salt|", qty: null },
				{ key: "carrot|g", qty: 100 },
			],
		);
		expect(progress.done).toEqual(["onions|", "salt|"]);
		expect(progress.review).toEqual([]);
	});

	it("clears a tick and marks another look when a ticked amount goes up", () => {
		const progress = reconcileShoppingProgress(
			{
				...emptyGuidedProgress(),
				done: ["onions|", "salt|"],
				checkedQty: { "onions|": 2, "salt|": null },
				lastSeenQty: { "onions|": 2, "salt|": null },
			},
			[
				{ key: "onions|", qty: 4 },
				{ key: "salt|", qty: null },
			],
		);
		expect(progress.done).toEqual(["salt|"]);
		expect(progress.review).toEqual(["onions|"]);
	});

	it("drops ticks for ingredients that left the list", () => {
		const progress = reconcileShoppingProgress(
			{
				...emptyGuidedProgress(),
				done: ["onions|", "carrot|g"],
				checkedQty: { "onions|": 2, "carrot|g": 100 },
				lastSeenQty: { "onions|": 2, "carrot|g": 100 },
			},
			[{ key: "onions|", qty: 2 }],
		);
		expect(progress.done).toEqual(["onions|"]);
		expect(progress.lastSeenQty).toEqual({ "onions|": 2 });
	});

	it("records amounts for legacy ticks without unchecking them", () => {
		const legacy = parseGuidedProgress(JSON.stringify({
			done: ["onions|"],
			skipped: [],
			cursorKey: null,
			phase: "shop",
		}));
		const progress = reconcileShoppingProgress(legacy, [{ key: "onions|", qty: 2 }]);
		expect(progress.done).toEqual(["onions|"]);
		expect(progress.checkedQty).toEqual({ "onions|": 2 });
		expect(progress.review).toEqual([]);
	});

	it("flags a legacy tick for another look once its recorded amount goes up", () => {
		const legacy = parseGuidedProgress(JSON.stringify({
			done: ["onions|", "salt|"],
			skipped: [],
			cursorKey: null,
			phase: "finished",
		}));
		const snapshotted = reconcileShoppingProgress(legacy, [
			{ key: "onions|", qty: 2 },
			{ key: "salt|", qty: null },
		]);
		expect(snapshotted.done).toEqual(["onions|", "salt|"]);
		expect(snapshotted.phase).toBe("finished");

		const afterEdit = reconcileShoppingProgress(snapshotted, [
			{ key: "onions|", qty: 5 },
			{ key: "salt|", qty: null },
		]);
		expect(afterEdit.done).toEqual(["salt|"]);
		expect(afterEdit.review).toEqual(["onions|"]);
		expect(afterEdit.phase).toBe("shop");
		const screen = getGuidedScreen([{ key: "onions|" }, { key: "salt|" }], afterEdit);
		expect(screen.kind).toBe("item");
		if (screen.kind === "item") expect(screen.item.key).toBe("onions|");
	});

	it("leaves the finished screen when a new item appears", () => {
		const finished = {
			...emptyGuidedProgress(),
			done: ["a", "b"],
			phase: "finished" as const,
			checkedQty: { a: 1, b: 1 },
			lastSeenQty: { a: 1, b: 1 },
		};
		const next = reconcileShoppingProgress(finished, [
			{ key: "a", qty: 1 },
			{ key: "b", qty: 1 },
			{ key: "c", qty: 2 },
		]);
		expect(next.phase).toBe("shop");
		expect(next.done).toEqual(["a", "b"]);
		const screen = getGuidedScreen([{ key: "a" }, { key: "b" }, { key: "c" }], next);
		expect(screen.kind).toBe("item");
		if (screen.kind === "item") expect(screen.item.key).toBe("c");
	});

	it("restores a tick when a raised amount later returns to the ticked quantity", () => {
		const ticked = {
			...emptyGuidedProgress(),
			done: ["onions|"],
			checkedQty: { "onions|": 2 },
			lastSeenQty: { "onions|": 2 },
		};
		const raised = reconcileShoppingProgress(ticked, [{ key: "onions|", qty: 4 }]);
		expect(raised.done).toEqual([]);
		expect(raised.review).toEqual(["onions|"]);
		expect(raised.checkedQty).toEqual({ "onions|": 2 });

		const restored = reconcileShoppingProgress(raised, [{ key: "onions|", qty: 2 }]);
		expect(restored.done).toEqual(["onions|"]);
		expect(restored.review).toEqual([]);
		expect(restored.checkedQty).toEqual({ "onions|": 2 });
	});

	it("restores a tick after a refresh at the higher amount and then a drop", () => {
		const ticked = {
			...emptyGuidedProgress(),
			done: ["onions|"],
			checkedQty: { "onions|": 2 },
			lastSeenQty: { "onions|": 2 },
		};
		const raised = reconcileShoppingProgress(ticked, [{ key: "onions|", qty: 5 }]);
		const refreshed = reconcileShoppingProgress(raised, [{ key: "onions|", qty: 5 }]);
		expect(refreshed.done).toEqual([]);
		expect(refreshed.review).toEqual(["onions|"]);
		expect(refreshed.checkedQty).toEqual({ "onions|": 2 });

		const restored = reconcileShoppingProgress(refreshed, [{ key: "onions|", qty: 2 }]);
		expect(restored.done).toEqual(["onions|"]);
		expect(restored.review).toEqual([]);
	});

	it("does not restore a tick the user explicitly cleared after an increase", () => {
		const ticked = {
			...emptyGuidedProgress(),
			done: ["onions|"],
			checkedQty: { "onions|": 2 },
			lastSeenQty: { "onions|": 2 },
		};
		const raised = reconcileShoppingProgress(ticked, [{ key: "onions|", qty: 4 }]);
		const reticked = markQuantityChecked(
			{ ...raised, done: ["onions|"] },
			"onions|",
			4,
		);
		const unticked = applyChecklistToggle([{ key: "onions|" }], reticked, "onions|", false);
		expect(unticked.done).toEqual([]);
		expect(unticked.review).toEqual([]);
		expect(unticked.checkedQty).toEqual({});

		const lowered = reconcileShoppingProgress(unticked, [{ key: "onions|", qty: 2 }]);
		expect(lowered.done).toEqual([]);
		expect(lowered.review).toEqual([]);
	});

	it("does not flag a pantry item when its stored quantity changes", () => {
		const progress = reconcileShoppingProgress(
			{
				...emptyGuidedProgress(),
				done: ["salt|"],
				checkedQty: { "salt|": 1 },
				lastSeenQty: { "salt|": 1 },
			},
			[{ key: "salt|", qty: 4, isPantry: true }],
		);
		expect(progress.done).toEqual(["salt|"]);
		expect(progress.review).toEqual([]);
	});

	it("flags old-format ticks whose starting amount is unknown after a failed snapshot", () => {
		const unknown = markMissingTickQuantitiesUnknown(
			parseGuidedProgress(JSON.stringify({
				done: ["onions|", "chicken breast|g"],
				skipped: [],
				cursorKey: null,
				phase: "finished",
			})),
		);
		expect(unknown.done).toEqual(["onions|", "chicken breast|g"]);

		const opened = reconcileShoppingProgress(unknown, [
			{ key: "onions|", qty: 5 },
			{ key: "chicken breast|g", qty: 500 },
		]);
		expect(opened.done).toEqual([]);
		expect(opened.review).toEqual(["onions|", "chicken breast|g"]);
		expect(opened.phase).toBe("shop");
	});

	it("keeps a snapshotted old tick when the amount is unchanged after an edit", () => {
		const legacy = parseGuidedProgress(JSON.stringify({
			done: ["onions|", "chicken breast|g"],
			skipped: [],
			cursorKey: null,
			phase: "shop",
		}));
		const snapshotted = snapshotMissingTickQuantities(legacy, [
			{ key: "onions|", qty: 2 },
			{ key: "chicken breast|g", qty: 500 },
		]);
		expect(snapshotted.done).toEqual(["onions|", "chicken breast|g"]);
		expect(snapshotted.checkedQty).toEqual({ "onions|": 2, "chicken breast|g": 500 });

		const afterEdit = reconcileShoppingProgress(snapshotted, [
			{ key: "onions|", qty: 5 },
			{ key: "chicken breast|g", qty: 500 },
		]);
		expect(afterEdit.done).toEqual(["chicken breast|g"]);
		expect(afterEdit.review).toEqual(["onions|"]);
		expect(afterEdit.checkedQty["onions|"]).toBe(2);

		const restored = reconcileShoppingProgress(afterEdit, [
			{ key: "onions|", qty: 2 },
			{ key: "chicken breast|g", qty: 500 },
		]);
		expect(restored.done).toEqual(["chicken breast|g", "onions|"]);
		expect(restored.review).toEqual([]);
		expect(restored.phase).toBe("finished");
	});

	it("keeps an unknown starting amount after a later successful snapshot", () => {
		const unknown = markMissingTickQuantitiesUnknown(
			parseGuidedProgress(JSON.stringify({
				done: ["onions|"],
				skipped: [],
				cursorKey: null,
				phase: "finished",
			})),
		);
		const later = snapshotMissingTickQuantities(unknown, [{ key: "onions|", qty: 5 }]);
		expect(later.checkedQty).toEqual({});
		expect(later.unknownQty).toEqual(["onions|"]);

		const opened = reconcileShoppingProgress(later, [{ key: "onions|", qty: 5 }]);
		expect(opened.done).toEqual([]);
		expect(opened.review).toEqual(["onions|"]);
	});

	it("returns to finished when every item is done again after a quantity drop", () => {
		const raised = reconcileShoppingProgress(
			{
				...emptyGuidedProgress(),
				done: ["onions|", "chicken breast|g"],
				phase: "finished",
				checkedQty: { "onions|": 2, "chicken breast|g": 500 },
				lastSeenQty: { "onions|": 2, "chicken breast|g": 500 },
			},
			[
				{ key: "onions|", qty: 4 },
				{ key: "chicken breast|g", qty: 500 },
			],
		);
		expect(raised.phase).toBe("shop");
		expect(raised.review).toEqual(["onions|"]);

		const lowered = reconcileShoppingProgress(raised, [
			{ key: "onions|", qty: 2 },
			{ key: "chicken breast|g", qty: 500 },
		]);
		expect(lowered.done).toEqual(["chicken breast|g", "onions|"]);
		expect(lowered.review).toEqual([]);
		expect(lowered.phase).toBe("finished");
		expect(lowered.cursorKey).toBeNull();
	});

	it("does not stay finished when a ticked amount now needs more", () => {
		const finished = {
			...emptyGuidedProgress(),
			done: ["onions|", "salt|"],
			phase: "finished" as const,
			checkedQty: { "onions|": 2, "salt|": null },
			lastSeenQty: { "onions|": 2, "salt|": null },
		};
		const next = reconcileShoppingProgress(finished, [
			{ key: "onions|", qty: 5 },
			{ key: "salt|", qty: null },
		]);
		expect(next.done).toEqual(["salt|"]);
		expect(next.review).toEqual(["onions|"]);
		expect(next.phase).toBe("shop");
		const screen = getGuidedScreen([{ key: "onions|" }, { key: "salt|" }], {
			...next,
			phase: "finished",
		});
		expect(screen.kind).toBe("item");
		if (screen.kind === "item") expect(screen.item.key).toBe("onions|");
	});
});
