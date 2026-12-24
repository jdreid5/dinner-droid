"use client";

import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Input } from "@/app/components/ui";
import { browseHref, defaultBrowseSort } from "@/lib/browseQuery";
import {
	markBrowseSearchSynced,
	navigateBrowse,
	readBrowseQuery,
	readBrowseSearch,
} from "@/lib/browseNavigation";

const SEARCH_DEBOUNCE_MS = 300;

export default function SearchBar() {
	const router = useRouter();
	const pathname = usePathname();
	const searchParams = useSearchParams();
	const urlQuery = searchParams.get("q") ?? "";

	const [searchTerm, setSearchTerm] = useState(urlQuery);
	const [seenUrlQuery, setSeenUrlQuery] = useState(urlQuery);
	const pendingQuery = useRef<string | null>(null);
	const searchReturnHref = useRef<string | null>(null);

	if (urlQuery !== seenUrlQuery) {
		const landed =
			pendingQuery.current !== null && urlQuery === pendingQuery.current;
		if (!landed) {
			setSearchTerm(urlQuery);
			searchReturnHref.current = null;
		}
		if (urlQuery === "") {
			searchReturnHref.current = null;
		}
		setSeenUrlQuery(urlQuery);
	}

	const handleOnChange = (event: ChangeEvent<HTMLInputElement>) => {
		setSearchTerm(event.target.value);
	};

	useEffect(() => {
		markBrowseSearchSynced(searchParams.toString() ? `?${searchParams.toString()}` : "");
	}, [searchParams]);

	useEffect(() => {
		if (searchTerm === urlQuery) return;

		const timeout = setTimeout(() => {
			const latest = readBrowseQuery();
			const params = new URLSearchParams(readBrowseSearch().replace(/^\?/, ""));
			let sort = latest.sort;
			if (searchTerm === "") {
				if (sort === "relevance") sort = defaultBrowseSort("");
			} else if (latest.q === "" && !params.has("sort")) {
				sort = defaultBrowseSort(searchTerm);
			}

			const next = {
				...latest,
				q: searchTerm,
				page: 1,
				sort,
			};

			pendingQuery.current = searchTerm;

			if (latest.q === "" && searchTerm !== "") {
				searchReturnHref.current = browseHref(pathname, { ...latest, q: "", page: 1 });
				navigateBrowse(router, pathname, next, "push");
				return;
			}

			if (searchTerm === "") {
				const target = browseHref(pathname, next);
				if (searchReturnHref.current !== null && searchReturnHref.current === target) {
					searchReturnHref.current = null;
					router.back();
					return;
				}
				searchReturnHref.current = null;
				navigateBrowse(router, pathname, next, "replace");
				return;
			}

			navigateBrowse(router, pathname, next, "replace");
		}, SEARCH_DEBOUNCE_MS);

		return () => clearTimeout(timeout);
	}, [searchTerm, urlQuery, pathname, router, searchParams]);

	useEffect(() => {
		pendingQuery.current = null;
	}, [urlQuery]);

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
