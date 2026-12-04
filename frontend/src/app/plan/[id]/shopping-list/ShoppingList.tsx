"use client";

import { useState, useEffect, useCallback, useSyncExternalStore } from "react";
import type { ShoppingListItem } from "@/app/types/recipe";
import { getShoppingList } from "@/lib/api";
import { Button, Input, SectionHeading, Select } from "@/app/components/ui";
import {
	buildRetailerSearchUrl,
	DEFAULT_RETAILER,
	getAllRetailers,
	isValidRetailerSlug,
	normalizeIngredientForSearch,
	RETAILER_STORAGE_KEY,
	RETAILERS,
	type RetailerSlug,
} from "@/lib/retailer";
import {
	buildPlainTextList,
	calculateProgress,
	shouldUseShare,
} from "@/lib/shoppingListHelpers";

const CSV_HEADERS = ["Name", "Quantity", "Unit"];
const MIN_PORTIONS = 1;
const MAX_PORTIONS = 10;

const retailerListeners = new Set<() => void>();

function notifyRetailerListeners() {
	retailerListeners.forEach((listener) => listener());
}

function subscribeRetailer(listener: () => void) {
	retailerListeners.add(listener);
	const onStorage = (event: StorageEvent) => {
		if (event.key === null || event.key === RETAILER_STORAGE_KEY) {
			listener();
		}
	};
	window.addEventListener("storage", onStorage);
	return () => {
		retailerListeners.delete(listener);
		window.removeEventListener("storage", onStorage);
	};
}

function getRetailerSnapshot(): RetailerSlug {
	try {
		const stored = window.localStorage.getItem(RETAILER_STORAGE_KEY);
		if (stored !== null && isValidRetailerSlug(stored)) {
			return stored;
		}
		return DEFAULT_RETAILER;
	} catch {
		return DEFAULT_RETAILER;
	}
}

function getRetailerServerSnapshot(): RetailerSlug {
	return DEFAULT_RETAILER;
}

const itemKey = (item: ShoppingListItem) =>
	`${item.name}|${item.unit ?? ""}`;

function escapeCsvValue(value: string | number | null | undefined) {
	const stringValue = value == null ? "" : String(value);
	const safeValue = /^[=+\-@]/.test(stringValue)
		? `'${stringValue}`
		: stringValue;
	const escapedValue = safeValue.replaceAll('"', '""');

	if (/[",\r\n]/.test(escapedValue)) {
		return `"${escapedValue}"`;
	}

	return escapedValue;
}

function buildShoppingListCsv(
	shoppingItems: ShoppingListItem[],
	pantryItems: ShoppingListItem[],
) {
	const rows = [
		CSV_HEADERS,
		...shoppingItems.map((item) => [
			item.name,
			item.qty,
			item.unit,
		]),
		...pantryItems.map((item) => [
			item.name,
			item.qty,
			item.unit,
		]),
	];

	return `\uFEFF${rows
		.map((row) => row.map(escapeCsvValue).join(","))
		.join("\r\n")}\r\n`;
}

type ViewMode = "default" | "shop";

const ALL_RETAILERS = getAllRetailers();

export default function ShoppingList({ planId }: { planId: number }) {
	const [portions, setPortions] = useState(2);
	const [items, setItems] = useState<ShoppingListItem[]>([]);
	const [checked, setChecked] = useState<Set<string>>(new Set());
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState<string | null>(null);
	const [viewMode, setViewMode] = useState<ViewMode>("default");
	const [hidePantry, setHidePantry] = useState(false);

	const storedRetailer = useSyncExternalStore(
		subscribeRetailer,
		getRetailerSnapshot,
		getRetailerServerSnapshot,
	);
	const [fallbackRetailer, setFallbackRetailer] = useState<RetailerSlug | null>(null);
	const selectedRetailer = fallbackRetailer ?? storedRetailer;
	const currentRetailer = RETAILERS[selectedRetailer];

	const handleRetailerChange = (slug: RetailerSlug) => {
		try {
			window.localStorage.setItem(RETAILER_STORAGE_KEY, slug);
			setFallbackRetailer(null);
			notifyRetailerListeners();
		} catch {
			setFallbackRetailer(slug);
		}
	};

	const fetchList = useCallback(async (p: number) => {
		setLoading(true);
		setError(null);
		try {
			const data = await getShoppingList(planId, p);
			setItems(data.items);
		} catch (err) {
			setError(err instanceof Error ? err.message : "Something went wrong");
		} finally {
			setLoading(false);
		}
	}, [planId]);

	useEffect(() => {
		fetchList(portions);
	}, [portions, fetchList]);

	const toggleItem = (key: string) => {
		setChecked((prev) => {
			const next = new Set(prev);
			if (next.has(key)) {
				next.delete(key);
			} else {
				next.add(key);
			}
			return next;
		});
	};

	const shoppingItems = items.filter((i) => !i.isPantry);
	const pantryItems = items.filter((i) => i.isPantry);
	const canExportCsv = !loading && !error && items.length > 0;
	const canShare = shouldUseShare();

	const updatePortions = (nextPortions: number) => {
		if (!Number.isInteger(nextPortions)) return;
		setPortions(Math.min(MAX_PORTIONS, Math.max(MIN_PORTIONS, nextPortions)));
	};

	const decrementPortions = () => updatePortions(portions - 1);
	const incrementPortions = () => updatePortions(portions + 1);

	const formatQty = (item: ShoppingListItem) => {
		const unit = item.unit ? ` ${item.unit}` : "";
		if (item.isPantry) {
			return `${item.name}`;
		}
		return `${item.qty}${unit} ${item.name}`;
	};

	const handleExportCsv = () => {
		const csv = buildShoppingListCsv(shoppingItems, pantryItems);
		const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
		const url = URL.createObjectURL(blob);
		const link = document.createElement("a");

		link.href = url;
		link.download = `shopping-list-plan-${planId}-${portions}-portions.csv`;
		document.body.appendChild(link);
		link.click();
		link.remove();
		URL.revokeObjectURL(url);
	};


	const handleCopyText = async () => {
		const allShoppingItems = items.filter(i => !i.isPantry);
		const allPantryItems = items.filter(i => i.isPantry);
		const text = buildPlainTextList(allShoppingItems, allPantryItems, portions);
		try {
			await navigator.clipboard.writeText(text);
		} catch (err) {
			console.error("Failed to copy:", err);
		}
	};

	const handleShare = async () => {
		const allShoppingItems = items.filter(i => !i.isPantry);
		const allPantryItems = items.filter(i => i.isPantry);
		const text = buildPlainTextList(allShoppingItems, allPantryItems, portions);
		if (navigator.share) {
			try {
				await navigator.share({
					title: `Shopping List - Plan ${planId}`,
					text: text,
				});
			} catch (err) {
				console.error("Share failed:", err);
			}
		} else {
			await handleCopyText();
		}
	};

	const renderSection = (title: string, sectionItems: ShoppingListItem[]) => {
		if (sectionItems.length === 0) return null;

		const isShopMode = viewMode === "shop";

		return (
			<div className="mb-6">
				{title && <SectionHeading as="h2" className="mb-3">{title}</SectionHeading>}
				<ul className="flex flex-col gap-1">
					{sectionItems.map((item) => {
						const key = itemKey(item);
						const isChecked = checked.has(key);
						
						return (
							<li key={key}>
								<label
									className={`flex cursor-pointer items-center gap-3 rounded-md px-3 py-2 transition-colors hover:bg-surface ${
										isChecked ? "opacity-50" : ""
									}`}
								>
									<input
										type="checkbox"
										checked={isChecked}
										onChange={() => toggleItem(key)}
										className="h-4 w-4 flex-shrink-0 rounded border-border accent-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
									/>
									<span
										className={`flex-1 text-sm text-ink ${
											isChecked ? "line-through" : ""
										}`}
									>
										{formatQty(item)}
									</span>
									{isShopMode && (
										<a
											href={buildRetailerSearchUrl(
												selectedRetailer,
												normalizeIngredientForSearch(item.name)
											)}
											target="_blank"
											rel="noopener noreferrer"
											aria-label={`Search ${currentRetailer.name} for ${item.name}`}
											className="flex-shrink-0 text-xs text-accent underline hover:text-accent/80"
											onClick={(e) => e.stopPropagation()}
										>
											Search
										</a>
									)}
								</label>
							</li>
						);
					})}
				</ul>
			</div>
		);
	};

	const { totalItems, checkedCount } = calculateProgress(items, checked, hidePantry, itemKey);

	return (
		<div>
			<div className="mb-6 space-y-3">
				<div className="flex flex-wrap items-center gap-3">
					<div className="flex items-center gap-2">
						<label htmlFor="portions" className="text-sm font-medium text-ink">
							Portions
						</label>
						<div className="inline-flex overflow-hidden rounded-md border border-border bg-surface">
							<button
								type="button"
								onClick={decrementPortions}
								disabled={portions <= MIN_PORTIONS}
								aria-label="Decrease portions"
								className="flex h-11 w-11 items-center justify-center text-lg font-medium text-ink transition-colors hover:bg-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-40"
							>
								-
							</button>
							<Input
								id="portions"
								type="text"
								inputMode="numeric"
								pattern="[0-9]*"
								value={portions}
								aria-label="Portion count"
								onChange={(e) => {
									const val = Number(e.target.value.trim());
									updatePortions(val);
								}}
								className="h-11 w-14 rounded-none border-y-0 border-x border-border px-2 text-center tabular-nums focus-visible:ring-inset"
							/>
							<button
								type="button"
								onClick={incrementPortions}
								disabled={portions >= MAX_PORTIONS}
								aria-label="Increase portions"
								className="flex h-11 w-11 items-center justify-center text-lg font-medium text-ink transition-colors hover:bg-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-40"
							>
								+
							</button>
						</div>
					</div>
					<Button
						variant="outline"
						size="sm"
						onClick={handleExportCsv}
						disabled={!canExportCsv}
					>
						Export CSV
					</Button>
					<Button
						variant="outline"
						size="sm"
						onClick={canShare ? handleShare : handleCopyText}
						disabled={!canExportCsv}
					>
						{canShare ? "Share" : "Copy"}
					</Button>
				</div>

				<div className="flex flex-wrap items-center gap-3">
					<Button
						variant={viewMode === "shop" ? "primary" : "outline"}
						size="sm"
						onClick={() => setViewMode(viewMode === "shop" ? "default" : "shop")}
						disabled={!canExportCsv}
					>
						{viewMode === "shop" ? "Exit Shop Mode" : `Shop at ${currentRetailer.name}`}
					</Button>
					<div className="flex items-center gap-2">
						<label htmlFor="supermarket-select" className="text-sm font-medium text-ink">
							Supermarket
						</label>
						<Select
							id="supermarket-select"
							value={selectedRetailer}
							onChange={(e) => {
								const value = e.target.value;
								if (isValidRetailerSlug(value)) {
									handleRetailerChange(value);
								}
							}}
							className="w-auto py-1.5"
						>
							{ALL_RETAILERS.map((retailer) => (
								<option key={retailer.slug} value={retailer.slug}>
									{retailer.name}
								</option>
							))}
						</Select>
					</div>
					{pantryItems.length > 0 && (
						<label className="flex cursor-pointer items-center gap-2 text-sm text-ink">
							<input
								type="checkbox"
								checked={hidePantry}
								onChange={(e) => setHidePantry(e.target.checked)}
								className="h-4 w-4 rounded border-border accent-accent"
							/>
							<span>Hide pantry items</span>
						</label>
					)}
				</div>

				{viewMode === "shop" && totalItems > 0 && (
					<div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-surface px-3 py-2 text-sm text-muted">
						<span>
							Shopping at <strong className="font-medium text-ink">{currentRetailer.name}</strong>
						</span>
						<span>Progress: {checkedCount} of {totalItems} items checked</span>
					</div>
				)}
			</div>

			{loading && (
				<p className="py-4 text-sm text-muted">Loading...</p>
			)}

			{error && (
				<p className="mb-4 rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-600 dark:border-red-900/50 dark:bg-red-900/30 dark:text-red-400">
					{error}
				</p>
			)}

			{!loading && !error && items.length === 0 && (
				<p className="py-4 text-sm text-muted">No ingredients found for this plan.</p>
			)}

			{!loading && !error && items.length > 0 && (
				<>
					{renderSection("", shoppingItems)}
					{!hidePantry && renderSection("Pantry Ingredients", pantryItems)}
				</>
			)}
		</div>
	);
}
