"use client";

import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Input } from "@/app/components/ui";
import { defaultBrowseSort, hasActiveBrowseFilters, parseBrowseSearchParams } from "@/lib/browseQuery";
import {
	browseAddressEpoch,
	markBrowseSearchSynced,
	navigateBrowse,
	readBrowseQuery,
	readBrowseSearch,
	subscribeBrowseAddress,
} from "@/lib/browseNavigation";
import { useBrowseNav } from "./browseNav";

const SEARCH_DEBOUNCE_MS = 300;

export default function SearchBar({ onDraftChange }: { onDraftChange?: (value: string) => void }) {
	const router = useRouter();
	const pathname = usePathname();
	const searchParams = useSearchParams();
	const browseNav = useBrowseNav();
	const browseNavRef = useRef(browseNav);
	browseNavRef.current = browseNav;
	const urlQuery = parseBrowseSearchParams(searchParams).q;

	const [searchTerm, setSearchTerm] = useState(urlQuery);
	const [seenUrlQuery, setSeenUrlQuery] = useState(urlQuery);
	const pendingQuery = useRef<string | null>(null);
	const draftEpoch = useRef(browseAddressEpoch());

	if (urlQuery !== seenUrlQuery) {
		const landed =
			pendingQuery.current !== null && urlQuery === pendingQuery.current;
		if (!landed) {
			setSearchTerm(urlQuery);
		}
		setSeenUrlQuery(urlQuery);
	}

	const handleOnChange = (event: ChangeEvent<HTMLInputElement>) => {
		draftEpoch.current = browseAddressEpoch();
		setSearchTerm(event.target.value);
		onDraftChange?.(event.target.value);
	};

	useEffect(() => {
		markBrowseSearchSynced(searchParams.toString() ? `?${searchParams.toString()}` : "");
	}, [searchParams]);

	useEffect(() => {
		const addressQuery =
			typeof window === "undefined"
				? urlQuery
				: parseBrowseSearchParams(new URLSearchParams(window.location.search)).q;
		if (searchTerm === urlQuery || searchTerm.trim() === addressQuery) return;

		const scheduledEpoch = draftEpoch.current;
		const timeout = setTimeout(() => {
			if (browseAddressEpoch() !== scheduledEpoch) return;
			const latest = readBrowseQuery();
			const params = new URLSearchParams(readBrowseSearch().replace(/^\?/, ""));
			let sort = latest.sort;
			let sortPinned = Boolean(latest.sortPinned);
			if (searchTerm === "") {
				if (sort === "relevance" || !params.has("sort")) {
					sort = defaultBrowseSort("", hasActiveBrowseFilters(latest));
					sortPinned = false;
				}
			} else if (latest.q === "" && !params.has("sort")) {
				sort = defaultBrowseSort(searchTerm);
				sortPinned = false;
			}

			const next = {
				...latest,
				q: searchTerm,
				page: 1,
				sort,
				sortPinned,
			};

			if (pendingQuery.current === searchTerm) return;
			pendingQuery.current = searchTerm;

			const mode = latest.q === "" && searchTerm !== "" ? "push" : "replace";
			const go = () => navigateBrowse(router, pathname, next, mode);
			const nav = browseNavRef.current;
			if (nav) nav.startNavigation(go);
			else go();
		}, SEARCH_DEBOUNCE_MS);

		return () => clearTimeout(timeout);
	}, [searchTerm, urlQuery, pathname, router, searchParams]);

	useEffect(() => {
		pendingQuery.current = null;
	}, [urlQuery]);

	useEffect(() => {
		return subscribeBrowseAddress(() => {
			const next = parseBrowseSearchParams(new URLSearchParams(window.location.search)).q;
			pendingQuery.current = null;
			draftEpoch.current = browseAddressEpoch();
			setSearchTerm(next);
			setSeenUrlQuery(next);
		});
	}, []);

	return (
		<div className="relative w-full max-w-md">
			<svg
				className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-muted"
				viewBox="0 0 20 20"
				fill="none"
				stroke="currentColor"
				strokeWidth="2"
				strokeLinecap="round"
				strokeLinejoin="round"
				aria-hidden="true"
			>
				<circle cx="9" cy="9" r="6" />
				<path d="m17 17-3.5-3.5" />
			</svg>
			<Input
				type="search"
				value={searchTerm}
				onChange={handleOnChange}
				placeholder="Search recipes"
				aria-label="Search recipes"
				className="min-h-11 rounded-full pl-11"
			/>
		</div>
	);
}
