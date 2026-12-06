/**
 * Overall shopping-list portions are a local preference (1–10).
 * Per-recipe overrides are stored on the plan (1–20, or null for the overall setting).
 */

export const OVERALL_PORTIONS_STORAGE_KEY = "dd_overall_portions";
export const DEFAULT_OVERALL_PORTIONS = 2;
export const MIN_OVERALL_PORTIONS = 1;
export const MAX_OVERALL_PORTIONS = 10;

export const MIN_PLAN_ITEM_PORTIONS = 1;
export const MAX_PLAN_ITEM_PORTIONS = 20;

export const PLAN_ITEM_PORTION_OPTIONS: readonly number[] = Array.from(
	{ length: MAX_PLAN_ITEM_PORTIONS - MIN_PLAN_ITEM_PORTIONS + 1 },
	(_, index) => MIN_PLAN_ITEM_PORTIONS + index,
);

const overallListeners = new Set<() => void>();

/** Used when localStorage is unavailable so the control still updates. */
let memoryPortions: number | null = null;

export function resetOverallPortionsCache(): void {
	memoryPortions = null;
}

export function parseOverallPortions(raw: string | null | undefined): number {
	if (typeof raw !== "string") return DEFAULT_OVERALL_PORTIONS;
	const trimmed = raw.trim();
	if (!/^[0-9]+$/.test(trimmed)) return DEFAULT_OVERALL_PORTIONS;
	const parsed = Number(trimmed);
	if (
		!Number.isInteger(parsed) ||
		parsed < MIN_OVERALL_PORTIONS ||
		parsed > MAX_OVERALL_PORTIONS
	) {
		return DEFAULT_OVERALL_PORTIONS;
	}
	return parsed;
}

export function normalizePlanItemPortions(value: unknown): number | null {
	if (typeof value !== "number" || !Number.isInteger(value)) return null;
	if (value < MIN_PLAN_ITEM_PORTIONS || value > MAX_PLAN_ITEM_PORTIONS) return null;
	return value;
}

function clampOverallPortions(value: number): number {
	if (!Number.isInteger(value)) return DEFAULT_OVERALL_PORTIONS;
	return Math.min(MAX_OVERALL_PORTIONS, Math.max(MIN_OVERALL_PORTIONS, value));
}

export function readOverallPortions(): number {
	if (memoryPortions !== null) return memoryPortions;
	if (typeof window === "undefined") return DEFAULT_OVERALL_PORTIONS;
	try {
		return parseOverallPortions(window.localStorage.getItem(OVERALL_PORTIONS_STORAGE_KEY));
	} catch {
		return DEFAULT_OVERALL_PORTIONS;
	}
}

export function writeOverallPortions(value: number): void {
	const next = clampOverallPortions(value);
	try {
		window.localStorage.setItem(OVERALL_PORTIONS_STORAGE_KEY, String(next));
		memoryPortions = null;
	} catch {
		memoryPortions = next;
	}
	for (const listener of overallListeners) listener();
}

export function subscribeOverallPortions(listener: () => void): () => void {
	overallListeners.add(listener);
	const onStorage = (event: StorageEvent) => {
		if (event.key !== null && event.key !== OVERALL_PORTIONS_STORAGE_KEY) return;
		memoryPortions = null;
		listener();
	};
	if (typeof window !== "undefined") {
		window.addEventListener("storage", onStorage);
	}
	return () => {
		overallListeners.delete(listener);
		if (typeof window !== "undefined") {
			window.removeEventListener("storage", onStorage);
		}
	};
}

export function getOverallPortionsServerSnapshot(): number {
	return DEFAULT_OVERALL_PORTIONS;
}
