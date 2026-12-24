import { Suspense } from "react";
import Link from "next/link";
import { PageContainer, SectionHeading } from "@/app/components/ui";
import BrowseClient from "./BrowseClient";

export default function RecipesPage() {
	return (
		<PageContainer>
			<header className="mb-8 text-center">
				<SectionHeading className="mb-2">Browse</SectionHeading>
				<h1 className="text-3xl font-semibold tracking-tight text-ink sm:text-4xl">
					Recipes
				</h1>
				<div className="mt-4">
					<Link
						href="/recipes/new"
						className="inline-flex min-h-11 items-center justify-center rounded-md bg-accent px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-background"
					>
						Add a recipe
					</Link>
				</div>
			</header>
			<Suspense fallback={<p className="text-center text-sm text-muted">Loading recipes…</p>}>
				<BrowseClient />
			</Suspense>
		</PageContainer>
	);
}
