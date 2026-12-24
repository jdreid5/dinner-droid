import { browseHref, parseBrowseSearchParams, type BrowseQuery } from "./browseQuery";

type RouterLike = {
	push: (href: string, options?: { scroll?: boolean }) => void | Promise<void>;
	replace: (href: string, options?: { scroll?: boolean }) => void | Promise<void>;
};

let pendingSearch: string | null = null;
let addressEpoch = 0;
let lastLandedSearch: string | null = null;
let listeningForHistory = false;
const listeners = new Set<() => void>();

function normalizeSearch(search: string): string {
	const trimmed = search.startsWith("?") ? search.slice(1) : search;
	return new URLSearchParams(trimmed).toString();
}

function emitAddressChange(): void {
	listeners.forEach((listener) => listener());
}

function ensureHistoryListener(): void {
	if (listeningForHistory || typeof window === "undefined") return;
	listeningForHistory = true;
	window.addEventListener("popstate", () => {
		settleBrowseAddress();
	});
	document.addEventListener(
		"click",
		(event) => {
			const target = event.target;
			if (!(target instanceof Element)) return;
			const anchor = target.closest("a");
			if (!anchor || anchor.target === "_blank" || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
				return;
			}
			settleBrowseAddress();
		},
		true,
	);
}

export function subscribeBrowseAddress(listener: () => void): () => void {
	ensureHistoryListener();
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}

export function browseAddressEpoch(): number {
	return addressEpoch;
}

export function settleBrowseAddress(): void {
	pendingSearch = null;
	addressEpoch += 1;
	emitAddressChange();
}

export function clearPendingBrowseSearch(): void {
	pendingSearch = null;
}

export function readPendingBrowseSearch(): string | null {
	ensureHistoryListener();
	return pendingSearch;
}

export function readBrowseSearch(): string {
	ensureHistoryListener();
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

export function noteBrowseAddressLanded(search: string): void {
	const normalized = normalizeSearch(search);
	if (pendingSearch !== null && normalized === normalizeSearch(pendingSearch)) {
		pendingSearch = null;
		lastLandedSearch = normalized;
		return;
	}
	if (lastLandedSearch === null) {
		lastLandedSearch = normalized;
		return;
	}
	if (normalized === lastLandedSearch && pendingSearch === null) return;
	lastLandedSearch = normalized;
	settleBrowseAddress();
}

export function navigateBrowse(
	router: RouterLike,
	pathname: string,
	query: BrowseQuery,
	mode: "push" | "replace",
): string | Promise<string> {
	ensureHistoryListener();
	const href = browseHref(pathname, query);
	pendingSearch = href.includes("?") ? href.slice(href.indexOf("?")) : "";
	const navigation =
		mode === "push" ? router.push(href, { scroll: false }) : router.replace(href, { scroll: false });
	return navigation instanceof Promise ? navigation.then(() => href) : href;
}

export function resetBrowseNavigationForTests(): void {
	pendingSearch = null;
	addressEpoch = 0;
	lastLandedSearch = null;
}
