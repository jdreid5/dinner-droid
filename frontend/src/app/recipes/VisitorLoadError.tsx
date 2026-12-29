"use client";

import { useRouter } from "next/navigation";

export default function VisitorLoadError() {
	const router = useRouter();
	return (
		<div className="mx-auto max-w-md py-16 text-center">
			<p className="font-serif text-xl text-ink">Couldn't load recipes</p>
			<button
				type="button"
				className="mt-6 inline-flex min-h-11 items-center justify-center rounded-md bg-accent px-4 py-2 text-sm font-medium text-white"
				onClick={() => router.refresh()}
			>
				Try again
			</button>
		</div>
	);
}
