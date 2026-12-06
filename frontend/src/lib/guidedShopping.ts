import type { ShoppingListItem } from "@/app/types/recipe";
import { groupShoppingList } from "@/lib/aisles";
import {
	buildRetailerSearchUrl,
	isSafeHttpsUrl,
	normalizeIngredientForSearch,
	type RetailerSlug,
} from "@/lib/retailer";
import { shoppingItemKey } from "@/lib/shoppingListHelpers";

export const GUIDED_PROGRESS_PREFIX = "dd_guided_progress_";

export type GuidedPhase = "shop" | "review" | "finished";

export type GuidedProgress = {
	done: string[];
	skipped: string[];
	cursorKey: string | null;
	phase: GuidedPhase;
};

export type GuidedItem = { key: string };

export type GuidedItemState = "pending" | "done" | "skipped";

export type GuidedScreen<T extends GuidedItem> =
	| {
			kind: "item";
			item: T;
			index: number;
			position: number;
			total: number;
			state: GuidedItemState;
			canGoBack: boolean;
	  }
	| {
			kind: "finished";
			doneCount: number;
			skippedCount: number;
			total: number;
			skippedItems: T[];
			canGoBack: boolean;
	  }
	| { kind: "empty" };

export type KeyedShoppingItem = ShoppingListItem & { key: string };

const listeners = new Set<() => void>();
const memoryRaw = new Map<number, string>();
let memoryOnly = false;

export function guidedProgressStorageKey(planId: number): string {
	return `${GUIDED_PROGRESS_PREFIX}${planId}`;
}

export function emptyGuidedProgress(): GuidedProgress {
	return { done: [], skipped: [], cursorKey: null, phase: "shop" };
}

export function serializeGuidedProgress(progress: GuidedProgress): string {
	return JSON.stringify({
		done: progress.done,
		skipped: progress.skipped,
		cursorKey: progress.cursorKey,
		phase: progress.phase,
	});
}

function isStringArray(value: unknown): value is string[] {
	return Array.isArray(value) && value.every((item) => typeof item === "string");
}

export function parseGuidedProgress(raw: string): GuidedProgress {
	if (!raw) return emptyGuidedProgress();
	try {
		const data: unknown = JSON.parse(raw);
		if (!data || typeof data !== "object") return emptyGuidedProgress();
		const record = data as Record<string, unknown>;
		const done = isStringArray(record.done) ? [...new Set(record.done)] : [];
		const doneSet = new Set(done);
		const skipped = isStringArray(record.skipped)
			? [...new Set(record.skipped)].filter((key) => !doneSet.has(key))
			: [];
		const cursorKey =
			typeof record.cursorKey === "string" && record.cursorKey.length > 0
				? record.cursorKey
				: null;
		const phase: GuidedPhase =
			record.phase === "review" || record.phase === "finished" || record.phase === "shop"
				? record.phase
				: "shop";
		return { done, skipped, cursorKey, phase };
	} catch {
		return emptyGuidedProgress();
	}
}

export function resetGuidedProgressCache() {
	memoryOnly = false;
	memoryRaw.clear();
}

export function subscribeGuidedProgress(listener: () => void) {
	listeners.add(listener);
	if (typeof window === "undefined") {
		return () => {
			listeners.delete(listener);
		};
	}
	const onStorage = (event: StorageEvent) => {
		if (event.key === null || (event.key !== null && event.key.startsWith(GUIDED_PROGRESS_PREFIX))) {
			listener();
		}
	};
	window.addEventListener("storage", onStorage);
	return () => {
		listeners.delete(listener);
		window.removeEventListener("storage", onStorage);
	};
}

function notifyGuidedProgress() {
	listeners.forEach((listener) => listener());
}

export function readGuidedProgressRaw(planId: number): string {
	if (memoryOnly) return memoryRaw.get(planId) ?? "";
	try {
		if (typeof window === "undefined") return "";
		return window.localStorage.getItem(guidedProgressStorageKey(planId)) ?? "";
	} catch {
		memoryOnly = true;
		return memoryRaw.get(planId) ?? "";
	}
}

export function getEmptyProgressSnapshot(): string {
	return "";
}

export function writeGuidedProgress(planId: number, progress: GuidedProgress) {
	const raw = serializeGuidedProgress(progress);
	memoryRaw.set(planId, raw);
	if (!memoryOnly) {
		try {
			window.localStorage.setItem(guidedProgressStorageKey(planId), raw);
		} catch {
			memoryOnly = true;
		}
	}
	notifyGuidedProgress();
}

export function updateGuidedProgress(
	planId: number,
	updater: (prev: GuidedProgress) => GuidedProgress,
) {
	const prevRaw = readGuidedProgressRaw(planId);
	const next = updater(parseGuidedProgress(prevRaw));
	const nextRaw = serializeGuidedProgress(next);
	if (nextRaw === prevRaw) return;
	writeGuidedProgress(planId, next);
}

/** Shopping items in aisle order, then pantry items. Hidden pantry items are dropped. */
export function toKeyedShoppingItems(
	items: ShoppingListItem[],
	hidePantry: boolean,
): KeyedShoppingItem[] {
	const { aisles, pantryItems } = groupShoppingList(items);
	const shopping = aisles.flatMap((group) => group.items);
	const visible = hidePantry ? shopping : [...shopping, ...pantryItems];
	return visible.map((item) => ({ ...item, key: shoppingItemKey(item) }));
}

export function resolveRetailerLink(args: {
	retailerSlug: RetailerSlug;
	ingredientName: string;
	pinnedUrl?: string | null;
}): { href: string; pinned: boolean } {
	if (isSafeHttpsUrl(args.pinnedUrl)) {
		return { href: args.pinnedUrl, pinned: true };
	}
	return {
		href: buildRetailerSearchUrl(
			args.retailerSlug,
			normalizeIngredientForSearch(args.ingredientName),
		),
		pinned: false,
	};
}

function isOpenSkip(progress: GuidedProgress, key: string) {
	return progress.skipped.includes(key) && !progress.done.includes(key);
}

function itemState(progress: GuidedProgress, key: string): GuidedItemState {
	if (progress.done.includes(key)) return "done";
	if (progress.skipped.includes(key)) return "skipped";
	return "pending";
}

function findIndexFrom(visible: GuidedItem[], start: number, pred: (key: string) => boolean): number {
	for (let index = Math.max(0, start); index < visible.length; index += 1) {
		if (pred(visible[index].key)) return index;
	}
	return -1;
}

function showItem(progress: GuidedProgress, key: string, phase: GuidedPhase): GuidedProgress {
	return { ...progress, cursorKey: key, phase };
}

function showFinished(progress: GuidedProgress): GuidedProgress {
	return { ...progress, cursorKey: null, phase: "finished" };
}

function screenFor<T extends GuidedItem>(
	visible: T[],
	progress: GuidedProgress,
	index: number,
): GuidedScreen<T> {
	const item = visible[index];
	return {
		kind: "item",
		item,
		index,
		position: index + 1,
		total: visible.length,
		state: itemState(progress, item.key),
		canGoBack: index > 0,
	};
}

function finishedScreen<T extends GuidedItem>(
	visible: T[],
	progress: GuidedProgress,
): GuidedScreen<T> {
	const skippedItems = visible.filter((item) => isOpenSkip(progress, item.key));
	const doneCount = visible.filter((item) => progress.done.includes(item.key)).length;
	return {
		kind: "finished",
		doneCount,
		skippedCount: skippedItems.length,
		total: visible.length,
		skippedItems,
		canGoBack: visible.length > 0,
	};
}

export function getGuidedScreen<T extends GuidedItem>(
	visible: T[],
	progress: GuidedProgress,
): GuidedScreen<T> {
	if (visible.length === 0) return { kind: "empty" };
	if (progress.phase === "finished") return finishedScreen(visible, progress);

	if (progress.cursorKey) {
		const index = visible.findIndex((item) => item.key === progress.cursorKey);
		if (index !== -1) return screenFor(visible, progress, index);
	}

	if (progress.phase === "review") {
		const skipIndex = visible.findIndex((item) => isOpenSkip(progress, item.key));
		if (skipIndex !== -1) return screenFor(visible, progress, skipIndex);
	}

	const pendingIndex = visible.findIndex(
		(item) => !progress.done.includes(item.key) && !isOpenSkip(progress, item.key),
	);
	if (pendingIndex !== -1) return screenFor(visible, progress, pendingIndex);

	const skipIndex = visible.findIndex((item) => isOpenSkip(progress, item.key));
	if (skipIndex !== -1) return screenFor(visible, progress, skipIndex);

	return finishedScreen(visible, progress);
}

/**
 * Advance past `fromKey`.
 * Shop pass walks pending items, then any pending ones left behind, then
 * opens the skipped list once. Review only moves forward through skips so
 * Skip cannot cycle the same items forever. A single skipped item is not
 * shown again immediately — the finished screen offers another look.
 */
function moveForward<T extends GuidedItem>(
	visible: T[],
	progress: GuidedProgress,
	fromKey: string,
): GuidedProgress {
	const fromIndex = visible.findIndex((item) => item.key === fromKey);
	const start = fromIndex === -1 ? 0 : fromIndex + 1;
	const isPending = (key: string) => !progress.done.includes(key) && !isOpenSkip(progress, key);
	const pendingAt = (index: number) => findIndexFrom(visible, index, isPending);
	const openSkips = visible.filter((item) => isOpenSkip(progress, item.key));

	if (progress.phase === "review") {
		const laterSkip = openSkips.find(
			(item) => visible.findIndex((candidate) => candidate.key === item.key) > fromIndex,
		);
		if (laterSkip) return showItem(progress, laterSkip.key, "review");
		const pending = pendingAt(0);
		if (pending !== -1) return showItem(progress, visible[pending].key, "shop");
		return showFinished(progress);
	}

	const nextPending = pendingAt(start);
	if (nextPending !== -1) return showItem(progress, visible[nextPending].key, "shop");

	const pendingBehind = pendingAt(0);
	if (pendingBehind !== -1) return showItem(progress, visible[pendingBehind].key, "shop");

	if (openSkips.length === 0) return showFinished(progress);
	const startSkip = openSkips[0].key === fromKey ? openSkips[1] : openSkips[0];
	if (!startSkip) return showFinished(progress);
	return showItem(progress, startSkip.key, "review");
}

function withKey(keys: string[], key: string): string[] {
	return keys.includes(key) ? keys : [...keys, key];
}

function withoutKey(keys: string[], key: string): string[] {
	return keys.filter((existing) => existing !== key);
}

export function markItemDone<T extends GuidedItem>(
	visible: T[],
	progress: GuidedProgress,
	key: string,
): GuidedProgress {
	return moveForward(
		visible,
		{
			...progress,
			done: withKey(progress.done, key),
			skipped: withoutKey(progress.skipped, key),
		},
		key,
	);
}

export function markItemSkipped<T extends GuidedItem>(
	visible: T[],
	progress: GuidedProgress,
	key: string,
): GuidedProgress {
	return moveForward(
		visible,
		{
			...progress,
			done: withoutKey(progress.done, key),
			skipped: withKey(progress.skipped, key),
		},
		key,
	);
}

export function goToPreviousItem<T extends GuidedItem>(
	visible: T[],
	progress: GuidedProgress,
): GuidedProgress {
	if (visible.length === 0) return progress;
	if (progress.phase === "finished") {
		return showItem(progress, visible[visible.length - 1].key, "shop");
	}
	const screen = getGuidedScreen(visible, progress);
	if (screen.kind === "finished") {
		return showItem(progress, visible[visible.length - 1].key, "shop");
	}
	if (screen.kind !== "item" || screen.index <= 0) return progress;
	const prev = visible[screen.index - 1];
	const phase: GuidedPhase =
		progress.phase === "review" && isOpenSkip(progress, prev.key) ? "review" : "shop";
	return showItem(progress, prev.key, phase);
}

export function reviewSkippedItems<T extends GuidedItem>(
	visible: T[],
	progress: GuidedProgress,
): GuidedProgress {
	const index = visible.findIndex((item) => isOpenSkip(progress, item.key));
	if (index === -1) return showFinished(progress);
	return showItem(progress, visible[index].key, "review");
}

export function applyChecklistToggle<T extends GuidedItem>(
	visible: T[],
	progress: GuidedProgress,
	key: string,
	isChecked: boolean,
): GuidedProgress {
	if (!isChecked) {
		const done = withoutKey(progress.done, key);
		if (progress.phase === "finished") {
			return showItem({ ...progress, done }, key, "shop");
		}
		return { ...progress, done };
	}

	const screen = getGuidedScreen(visible, progress);
	if (screen.kind === "item" && screen.item.key === key) {
		return markItemDone(visible, progress, key);
	}

	const updated: GuidedProgress = {
		...progress,
		done: withKey(progress.done, key),
		skipped: withoutKey(progress.skipped, key),
	};
	const stillPending = visible.some(
		(item) => !updated.done.includes(item.key) && !isOpenSkip(updated, item.key),
	);
	const stillSkipped = visible.some((item) => isOpenSkip(updated, item.key));
	if (!stillPending && !stillSkipped) return showFinished(updated);
	if (updated.cursorKey === key) return moveForward(visible, updated, key);
	return updated;
}
