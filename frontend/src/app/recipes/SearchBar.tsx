"use client";

import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Input } from "@/app/components/ui";

const SEARCH_DEBOUNCE_MS = 300;

function recipeSearchHref(
	pathname: string,
	current: { toString(): string },
	term: string,
): string {
	const params = new URLSearchParams(current.toString());
	if (term) {
		params.set("q", term);
	} else {
		params.delete("q");
	}
	const query = params.toString();
	return query ? `${pathname}?${query}` : pathname;
}

export default function SearchBar() {
	const router = useRouter();
	const pathname = usePathname();
	const searchParams = useSearchParams();
	const urlQuery = searchParams.get("q") ?? "";

	const [searchTerm, setSearchTerm] = useState(urlQuery);
	const [seenUrlQuery, setSeenUrlQuery] = useState(urlQuery);
	// Query this bar last asked the router to show. Read on the render that
	// observes the matching URL so a late update does not wipe newer keystrokes.
	const pendingQuery = useRef<string | null>(null);
	// True after this visit pushed the first query, so clearing it can pop
	// that history entry instead of leaving a second copy of the bare path.
	const returnToUnfiltered = useRef(false);

	if (urlQuery !== seenUrlQuery) {
		const landed =
			pendingQuery.current !== null && urlQuery === pendingQuery.current;
		if (!landed) {
			setSearchTerm(urlQuery);
			returnToUnfiltered.current = false;
		}
		if (urlQuery === "") {
			returnToUnfiltered.current = false;
		}
		setSeenUrlQuery(urlQuery);
	}

	const handleOnChange = (event: ChangeEvent<HTMLInputElement>) => {
		setSearchTerm(event.target.value);
	};

	useEffect(() => {
		if (searchTerm === urlQuery) return;

		const timeout = setTimeout(() => {
			const href = recipeSearchHref(pathname, searchParams, searchTerm);
			pendingQuery.current = searchTerm;

			// The first query gets its own history entry so Back returns to the
			// unfiltered list. Further edits replace that entry.
			if (urlQuery === "" && searchTerm !== "") {
				returnToUnfiltered.current = true;
				router.push(href, { scroll: false });
				return;
			}

			if (searchTerm === "" && returnToUnfiltered.current && href === pathname) {
				router.back();
				return;
			}

			router.replace(href, { scroll: false });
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
				className="rounded-full pl-11"
			/>
		</div>
	);
}
