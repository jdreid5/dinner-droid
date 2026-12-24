"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useTransition, type ReactNode } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import SearchBar from "./SearchBar";
import BrowseControls from "./BrowseControls";
import { BrowseNavContext } from "./browseNav";
import { parseBrowseSearchParams, type BrowseQuery } from "@/lib/browseQuery";
import {
	clearPendingBrowseSearch,
	markBrowseSearchSynced,
	navigateBrowse,
	readBrowseSearch,
} from "@/lib/browseNavigation";

type BrowseChromeProps = {
	query: BrowseQuery;
	status: "ready" | "error" | "search-error" | "fallback";
	liveText: string;
	showControls: boolean;
	children: ReactNode;
};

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
	const lastReadyRef = useRef<ReactNode>(null);
	const statusRef = useRef<HTMLParagraphElement>(null);

	if (status === "ready" || status === "fallback") {
		lastReadyRef.current = children;
	}

	const displayQuery = useMemo(() => {
		void navTick;
		if (typeof window === "undefined") return query;
		const pendingSearch = readBrowseSearch();
		if (!pendingSearch) return query;
		return parseBrowseSearchParams(new URLSearchParams(pendingSearch.replace(/^\?/, "")));
	}, [navTick, query]);

	useEffect(() => {
		markBrowseSearchSynced(searchParams.toString() ? `?${searchParams.toString()}` : "");
		setRecovering(false);
		setDraftRecovery(false);
	}, [searchParams, status, liveText]);

	useEffect(() => {
		return () => {
			clearPendingBrowseSearch();
		};
	}, []);

	const startNavigation = useCallback((navigate: () => void) => {
		startTransition(() => {
			navigate();
		});
		setNavTick((tick) => tick + 1);
	}, []);

	const applyQuery = (next: BrowseQuery, mode: "push" | "replace" = "push") => {
		startNavigation(() => {
			navigateBrowse(router, pathname, next, mode);
		});
	};

	const retry = useCallback(() => {
		statusRef.current?.focus();
		setRecovering(true);
		startTransition(() => {
			router.refresh();
		});
	}, [router]);

	const noteSearchDraft = useCallback((value: string) => {
		if (status === "search-error" && value !== query.q) {
			setDraftRecovery(true);
		}
	}, [query.q, status]);

	const navValue = useMemo(
		() => ({ startNavigation, retry, noteSearchDraft }),
		[startNavigation, retry, noteSearchDraft],
	);

	const holdingPrevious = (recovering || draftRecovery) && lastReadyRef.current !== null;
	const showUpdating = pending || recovering || draftRecovery;
	const visibleLiveText = holdingPrevious || draftRecovery ? "" : liveText;
	const visibleChildren = holdingPrevious ? lastReadyRef.current : children;

	return (
		<BrowseNavContext.Provider value={navValue}>
			<div className="space-y-6">
				<div id="search-bar" className="flex items-center justify-center">
					<SearchBar
						onDraftChange={(value) => {
							if (status === "search-error" && value !== query.q) {
								setDraftRecovery(true);
							}
						}}
					/>
				</div>

				{showControls && (
					<BrowseControls
						query={displayQuery}
						onChange={(next) => applyQuery(next, "push")}
						onClearFilters={() =>
							applyQuery(
								{ ...displayQuery, time: null, kcal: null, fav: false, page: 1 },
								"push",
							)
						}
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

				{visibleChildren}
			</div>
		</BrowseNavContext.Provider>
	);
}
