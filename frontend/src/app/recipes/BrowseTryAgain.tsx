"use client";

import { useBrowseNav } from "./browseNav";

export default function BrowseTryAgain() {
	const nav = useBrowseNav();
	return (
		<button
			type="button"
			className="mt-6 inline-flex min-h-11 items-center justify-center rounded-md bg-accent px-4 py-2 text-sm font-medium text-white"
			onClick={() => nav?.retry()}
		>
			Try again
		</button>
	);
}
