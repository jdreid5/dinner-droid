import type { BrowseRecipesResult } from "./browseQuery";

type BrowseCacheEntry = {
	userId: number;
	href: string;
	result: BrowseRecipesResult;
	fallback: boolean;
	scrollY: number;
};

let cache: BrowseCacheEntry | null = null;

export function readBrowseCache(userId: number, href: string): BrowseCacheEntry | null {
	if (!cache) return null;
	if (cache.userId !== userId || cache.href !== href) return null;
	return cache;
}

export function browseCacheUserId(): number | null {
	return cache?.userId ?? null;
}

export function writeBrowseCache(entry: Omit<BrowseCacheEntry, "scrollY"> & { scrollY?: number }): void {
	const scrollY =
		entry.scrollY ??
		(cache && cache.userId === entry.userId && cache.href === entry.href ? cache.scrollY : 0);
	cache = { ...entry, scrollY };
}

export function rememberBrowseScroll(userId: number, href: string, scrollY: number): void {
	if (!cache || cache.userId !== userId || cache.href !== href) return;
	cache = { ...cache, scrollY };
}

export function clearBrowseCache(): void {
	cache = null;
}
