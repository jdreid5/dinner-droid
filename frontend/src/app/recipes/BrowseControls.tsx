"use client";

import { Select } from "@/app/components/ui";
import {
	BROWSE_KCAL_LIMITS,
	BROWSE_TIME_LIMITS,
	defaultBrowseSort,
	hasActiveBrowseFilters,
	type BrowseQuery,
	type BrowseSort,
} from "@/lib/browseQuery";
import { readBrowseQuery } from "@/lib/browseNavigation";

type BrowseControlsProps = {
	query: BrowseQuery;
	onChange: (next: BrowseQuery) => void;
	onClearFilters: () => void;
};

const selectClass = "min-h-11 !px-2 !pr-6";

function withFilterChange(patch: Partial<BrowseQuery>): BrowseQuery {
	const current = readBrowseQuery();
	const next = { ...current, ...patch, page: 1 };
	if (!current.sortPinned) {
		next.sort = defaultBrowseSort(next.q, hasActiveBrowseFilters(next));
		next.sortPinned = false;
	}
	return next;
}

export default function BrowseControls({ query, onChange, onClearFilters }: BrowseControlsProps) {
	const searching = query.q.length > 0;
	const filtersOn = hasActiveBrowseFilters(query);

	return (
		<div className="space-y-3">
			<div className="grid grid-cols-1 gap-3 min-[360px]:grid-cols-2 md:grid-cols-4 md:items-end">
				<label className="flex min-w-0 flex-col gap-1 text-sm text-muted">
					Cook time
					<Select
						aria-label="Cook time"
						className={selectClass}
						value={query.time ?? ""}
						onChange={(event) => {
							const value = event.target.value;
							onChange(
								withFilterChange({
									time: value === "20" || value === "30" || value === "45" ? (Number(value) as 20 | 30 | 45) : null,
								}),
							);
						}}
					>
						<option value="">Any</option>
						{BROWSE_TIME_LIMITS.map((limit) => (
							<option key={limit} value={limit}>
								Up to {limit} min
							</option>
						))}
					</Select>
				</label>
				<label className="flex min-w-0 flex-col gap-1 text-sm text-muted">
					Calories per portion
					<Select
						aria-label="Calories per portion"
						className={selectClass}
						value={query.kcal ?? ""}
						onChange={(event) => {
							const value = event.target.value;
							onChange(
								withFilterChange({
									kcal:
										value === "500" || value === "650" || value === "800"
											? (Number(value) as 500 | 650 | 800)
											: null,
								}),
							);
						}}
					>
						<option value="">Any</option>
						{BROWSE_KCAL_LIMITS.map((limit) => (
							<option key={limit} value={limit}>
								Up to {limit} kcal
							</option>
						))}
					</Select>
				</label>
				<label className="flex min-w-0 flex-col gap-1 text-sm text-muted">
					Sort
					<Select
						aria-label="Sort recipes"
						className={selectClass}
						value={query.sort}
						onChange={(event) => {
							onChange({
								...readBrowseQuery(),
								sort: event.target.value as BrowseSort,
								sortPinned: true,
								page: 1,
							});
						}}
					>
						{!searching && !filtersOn && <option value="random">Random</option>}
						{searching && <option value="relevance">Best match</option>}
						<option value="newest">Newest</option>
						<option value="quickest">Quickest</option>
						<option value="calories">Lowest kcal</option>
						<option value="protein">Most protein</option>
					</Select>
				</label>
				<div className="flex min-w-0 flex-col gap-1 text-sm text-muted">
					<span id="favourites-only-label">Favourites</span>
					<button
						type="button"
						aria-label="Favourites only"
						aria-pressed={query.fav}
						className={`inline-flex min-h-11 items-center justify-center rounded-md border px-3 py-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-background ${
							query.fav
								? "border-accent bg-accent/10 text-accent"
								: "border-border bg-surface text-ink hover:bg-background"
						}`}
						onClick={() => {
							const current = readBrowseQuery();
							onChange(withFilterChange({ fav: !current.fav }));
						}}
					>
						Favourites only
					</button>
				</div>
			</div>
			{filtersOn && (
				<div className="flex justify-end">
					<button
						type="button"
						className="inline-flex min-h-11 items-center justify-center rounded-md px-3 py-2 text-sm font-medium text-accent hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
						onClick={() => {
							onClearFilters();
						}}
					>
						Clear filters
					</button>
				</div>
			)}
		</div>
	);
}
