"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useTransition, type ReactNode } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import SearchBar from "./SearchBar";
import BrowseControls from "./BrowseControls";
import { BrowseNavContext } from "./browseNav";
import { browseHref, parseBrowseSearchParams, type BrowseQuery } from "@/lib/browseQuery";
import {
	clearPendingBrowseSearch,
	noteBrowseAddressLanded,
	navigateBrowse,
	readPendingBrowseSearch,
	settleBrowseAddress,
	subscribeBrowseAddress,
} from "@/lib/browseNavigation";

type BrowseChromeProps = {
	query: BrowseQuery;
	status: "ready" | "error" | "search-error" | "fallback";
	liveText: string;
	showControls: boolean;
	children: ReactNode;
};

function searchFromQuery(query: BrowseQuery): string {
	const href = browseHref("/recipes", query);
	const index = href.indexOf("?");
	return index === -1 ? "" : href.slice(index);
}

function sameSearch(left: string, right: string): boolean {
	return (
		new URLSearchParams(left.replace(/^\?/, "")).toString() ===
		new URLSearchParams(right.replace(/^\?/, "")).toString()
	);
}

export default function BrowseChrome({
	query,
	status,
	liveText,
	showControls,
	children,
}: BrowseChromeProps) {
	const router = useRouter();
	const pathname = usePathname();
	const searchParams = useSearchParams();
	const [pending, startTransition] = useTransition();
	const [navTick, setNavTick] = useState(0);
	const [recovering, setRecovering] = useState(false);
	const [draftRecovery, setDraftRecovery] = useState(false);
	const [routePending, setRoutePending] = useState(false);
	const lastReadyRef = useRef<ReactNode>(null);
	const statusRef = useRef<HTMLParagraphElement>(null);
	const wasPendingRef = useRef(false);
	const countFocusRef = useRef(false);
	const focusOriginRef = useRef<Element | null>(null);
	const scrollListRef = useRef(false);
	const routeOriginRef = useRef<string | null>(null);
	const awaitingAddressRef = useRef(false);

	if (status === "ready" || status === "fallback") {
		lastReadyRef.current = children;
	}

	const displayQuery = useMemo(() => {
		void navTick;
		if (typeof window === "undefined") return query;
		const pendingSearch = readPendingBrowseSearch();
		if (pendingSearch === null) {
			return parseBrowseSearchParams(new URLSearchParams(window.location.search));
		}
		return parseBrowseSearchParams(new URLSearchParams(pendingSearch.replace(/^\?/, "")));
	}, [navTick, query]);

	const listPending =
		displayQuery.q !== query.q ||
		displayQuery.time !== query.time ||
		displayQuery.kcal !== query.kcal ||
		displayQuery.fav !== query.fav ||
		displayQuery.sort !== query.sort ||
		displayQuery.page !== query.page;

	const requestCountFocus = useCallback(() => {
		countFocusRef.current = true;
		focusOriginRef.current = document.activeElement;
	}, []);

	const startNavigation = useCallback((navigate: () => unknown) => {
		startTransition(async () => {
			await navigate();
		});
		setNavTick((tick) => tick + 1);
	}, []);

	const retry = useCallback(() => {
		statusRef.current?.focus();
		setRecovering(true);
		startTransition(async () => {
			await router.refresh();
		});
	}, [router]);

	useEffect(() => {
		return subscribeBrowseAddress(() => {
			setNavTick((tick) => tick + 1);
		});
	}, []);

	useEffect(() => {
		noteBrowseAddressLanded(searchParams.toString() ? `?${searchParams.toString()}` : "");
	}, [searchParams]);

	useEffect(() => {
		setRecovering(false);
		setDraftRecovery(false);
	}, [searchParams, status, liveText]);

	useEffect(() => {
		if (wasPendingRef.current && !pending) {
			const pendingSearch = readPendingBrowseSearch();
			const landed = window.location.search;
			if (pendingSearch !== null && pendingSearch.replace(/^\?/, "") !== landed.replace(/^\?/, "")) {
				settleBrowseAddress();
			}
			setRecovering(false);
			setNavTick((tick) => tick + 1);
		}
		wasPendingRef.current = pending;
	}, [pending]);

	useEffect(() => {
		return () => {
			clearPendingBrowseSearch();
		};
	}, []);

	useEffect(() => {
		const onPopState = () => {
			routeOriginRef.current = searchFromQuery(query);
			awaitingAddressRef.current = !sameSearch(window.location.search, routeOriginRef.current)
				? false
				: true;
			setRoutePending(true);
		};
		const onClick = (event: MouseEvent) => {
			const target = event.target;
			if (!(target instanceof Element)) return;
			const anchor = target.closest("a");
			if (!anchor) return;
			const pages = anchor.closest('nav[aria-label="Recipe pages"]');
			if (!pages) return;
			routeOriginRef.current = window.location.search;
			awaitingAddressRef.current = true;
			setRoutePending(true);
			scrollListRef.current = true;
			const label = anchor.textContent?.trim();
			if (label === "Previous" && query.page - 1 <= 1) {
				requestCountFocus();
				return;
			}
			if (label !== "Next") return;
			const href = anchor.getAttribute("href") ?? "";
			const destination = Number(new URL(href, window.location.origin).searchParams.get("page") || "1");
			const total = Number(pages.getAttribute("data-total") || "0");
			const pageSize = Number(pages.getAttribute("data-page-size") || "0");
			if (total > 0 && pageSize > 0 && destination * pageSize >= total) requestCountFocus();
		};
		window.addEventListener("popstate", onPopState);
		document.addEventListener("click", onClick);
		return () => {
			window.removeEventListener("popstate", onPopState);
			document.removeEventListener("click", onClick);
		};
	}, [query, requestCountFocus]);

	useEffect(() => {
		const addressStillOnOrigin =
			routePending &&
			awaitingAddressRef.current &&
			routeOriginRef.current !== null &&
			sameSearch(window.location.search, routeOriginRef.current);
		if (addressStillOnOrigin || listPending || pending) return;
		awaitingAddressRef.current = false;

		if (routePending) {
			setRoutePending(false);
			routeOriginRef.current = null;
		}

		if (scrollListRef.current) {
			scrollListRef.current = false;
			const results = document.getElementById("browse-results");
			if (results && typeof results.scrollIntoView === "function") {
				results.scrollIntoView({ block: "start" });
			}
		}

		if (!countFocusRef.current) return;
		const active = document.activeElement;
		const userMovedFocus =
			active instanceof HTMLElement &&
			active !== document.body &&
			active !== focusOriginRef.current &&
			active !== statusRef.current;
		countFocusRef.current = false;
		if (!userMovedFocus) statusRef.current?.focus();
	}, [listPending, pending, query, routePending, liveText]);

	const navValue = useMemo(
		() => ({ startNavigation, retry, requestCountFocus }),
		[startNavigation, retry, requestCountFocus],
	);

	const applyQuery = (next: BrowseQuery, mode: "push" | "replace" = "push") => {
		startNavigation(() => navigateBrowse(router, pathname, next, mode));
	};

	const holdingPrevious = (recovering || draftRecovery) && lastReadyRef.current !== null;
	const showUpdating = pending || recovering || draftRecovery || routePending || listPending;
	const visibleLiveText = holdingPrevious || draftRecovery ? "" : liveText;
	const visibleChildren = holdingPrevious ? lastReadyRef.current : children;

	return (
		<BrowseNavContext.Provider value={navValue}>
			<div className="space-y-6">
				<div id="search-bar" className="flex items-center justify-center">
					<SearchBar
						onDraftChange={(value) => {
							setDraftRecovery(status === "search-error" && value.trim() !== query.q);
						}}
					/>
				</div>

				{showControls && (
					<BrowseControls
						query={displayQuery}
						onChange={(next) => applyQuery(next, "push")}
						onClearFilters={() => {
							requestCountFocus();
							applyQuery(
								{ ...displayQuery, time: null, kcal: null, fav: false, page: 1 },
								"push",
							);
						}}
					/>
				)}

				{showUpdating && <p className="text-center text-sm text-muted">Updating</p>}

				<p
					ref={statusRef}
					tabIndex={-1}
					className={
						!holdingPrevious && (status === "error" || status === "search-error")
							? "text-center font-serif text-xl text-ink outline-none"
							: "text-sm text-muted outline-none"
					}
					aria-live="polite"
					aria-atomic="true"
				>
					{visibleLiveText}
				</p>

				<div id="browse-results">{visibleChildren}</div>
			</div>
		</BrowseNavContext.Provider>
	);
}
