"use client";

import { usePathname, useRouter } from "next/navigation";
import { navigateBrowse } from "@/lib/browseNavigation";
import type { BrowseQuery } from "@/lib/browseQuery";
import { useBrowseNav } from "./browseNav";

export default function BrowseClearFilters({ query }: { query: BrowseQuery }) {
	const router = useRouter();
	const pathname = usePathname();
	const nav = useBrowseNav();

	return (
		<button
			type="button"
			className="mt-6 inline-flex min-h-11 items-center justify-center rounded-md bg-accent px-4 py-2 text-sm font-medium text-white"
			onClick={() => {
				const next = { ...query, time: null, kcal: null, fav: false, page: 1 };
				const go = () => navigateBrowse(router, pathname, next, "push");
				nav?.requestCountFocus();
				if (nav) nav.startNavigation(go);
				else go();
			}}
		>
			Clear filters
		</button>
	);
}
