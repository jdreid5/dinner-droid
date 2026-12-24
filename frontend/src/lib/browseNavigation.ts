import { browseHref, parseBrowseSearchParams, type BrowseQuery } from "./browseQuery";

type RouterLike = {
	push: (href: string, options?: { scroll?: boolean }) => void;
	replace: (href: string, options?: { scroll?: boolean }) => void;
};

let pendingSearch: string | null = null;

function normalizeSearch(search: string): string {
	const trimmed = search.startsWith("?") ? search.slice(1) : search;
	return new URLSearchParams(trimmed).toString();
}

export function readBrowseSearch(): string {
	if (pendingSearch !== null) return pendingSearch;
	if (typeof window === "undefined") return "";
	return window.location.search;
}

export function readBrowseQuery(): BrowseQuery {
	return parseBrowseSearchParams(new URLSearchParams(readBrowseSearch().replace(/^\?/, "")));
}

export function markBrowseSearchSynced(search: string): void {
	if (pendingSearch === null) return;
	if (normalizeSearch(search) === normalizeSearch(pendingSearch)) {
		pendingSearch = null;
	}
}

export function navigateBrowse(
	router: RouterLike,
	pathname: string,
	query: BrowseQuery,
	mode: "push" | "replace",
): string {
	const href = browseHref(pathname, query);
	pendingSearch = href.includes("?") ? href.slice(href.indexOf("?")) : "";
	if (mode === "push") {
		router.push(href, { scroll: false });
	} else {
		router.replace(href, { scroll: false });
	}
	return href;
}

export function resetBrowseNavigationForTests(): void {
	pendingSearch = null;
}
