"use client";

import { useEffect, useRef, useState } from "react";
import type { ProductChoice } from "@/app/types/recipe";
import { Badge, Button } from "@/app/components/ui";
import type { RetailerSlug } from "@/lib/retailer";
import { formatExtraAmount } from "@/lib/planExtras";
import {
	getGuidedScreen,
	resolveRetailerLink,
	type GuidedProgress,
	type KeyedShoppingItem,
} from "@/lib/guidedShopping";

const openLinkClass =
	"inline-flex min-h-14 w-full touch-manipulation items-center justify-center rounded-md bg-accent px-4 text-center text-base font-medium text-white transition-colors hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-background";

type GuidedShoppingProps = {
	items: KeyedShoppingItem[];
	retailerName: string;
	retailerSlug: RetailerSlug;
	choices: Record<number, ProductChoice>;
	progress: GuidedProgress;
	reviewKeys?: Set<string>;
	notice: string | null;
	onDone: (key: string) => void;
	onSkip: (key: string) => void;
	onBack: () => void;
	onReset: () => void;
	onReviewSkipped: () => void;
	onCopy: () => void;
	onShare: () => void;
	onRemoveExtra?: (extraId: number) => void;
	removingExtraIds?: readonly number[];
	removeError?: string | null;
	focusNonce?: number;
	removeFocusNonce?: number;
};

function quantityLabel(item: KeyedShoppingItem): string | null {
	if (item.extraId != null) return formatExtraAmount(item);
	if (item.isPantry || item.qty == null) return null;
	return item.unit ? `${item.qty} ${item.unit}` : `${item.qty}`;
}

export default function GuidedShopping({
	items,
	retailerName,
	retailerSlug,
	choices,
	progress,
	reviewKeys,
	notice,
	onDone,
	onSkip,
	onBack,
	onReset,
	onReviewSkipped,
	onCopy,
	onShare,
	onRemoveExtra,
	removingExtraIds = [],
	removeError,
	focusNonce = 0,
	removeFocusNonce = 0,
}: GuidedShoppingProps) {
	const headingRef = useRef<HTMLHeadingElement>(null);
	const removeButtonRef = useRef<HTMLButtonElement>(null);
	const focusedRemoveNonceRef = useRef(removeFocusNonce);
	const focusedHeadingNonceRef = useRef(focusNonce);
	const [focusGeneration, setFocusGeneration] = useState(0);
	const screen = getGuidedScreen(items, progress);

	useEffect(() => {
		if (focusGeneration === 0) return;
		headingRef.current?.focus();
	}, [focusGeneration]);

	useEffect(() => {
		if (focusNonce === 0 || focusedHeadingNonceRef.current === focusNonce) return;
		headingRef.current?.focus({ preventScroll: true });
		focusedHeadingNonceRef.current = focusNonce;
	}, [focusNonce]);

	useEffect(() => {
		if (removeFocusNonce === 0 || focusedRemoveNonceRef.current === removeFocusNonce) return;
		const button = removeButtonRef.current;
		if (!button || button.disabled) return;
		button.focus({ preventScroll: true });
		focusedRemoveNonceRef.current = removeFocusNonce;
	}, [removeFocusNonce, removingExtraIds]);

	const advance = (action: () => void) => {
		action();
		setFocusGeneration((generation) => generation + 1);
	};

	const current = screen.kind === "item" ? screen.item : null;
	const choice = current?.ingredientId != null ? choices[current.ingredientId] : undefined;
	const link = current
		? resolveRetailerLink({
				retailerSlug,
				ingredientName: current.name,
				pinnedUrl: choice?.product.productUrl,
			})
		: null;
	const pinnedLabel =
		link?.pinned && choice ? choice.label?.trim() || choice.product.name?.trim() || null : null;
	const amount = current ? quantityLabel(current) : null;
	const needsReview = Boolean(current && current.extraId == null && reviewKeys?.has(current.key));
	const extraRemoving = Boolean(current?.extraId != null && removingExtraIds.includes(current.extraId));

	return (
		<div className="mx-auto w-full max-w-md">
			<div className="rounded-lg border border-border bg-surface p-4">
				<div className="mb-4 flex items-start justify-between gap-3">
					<div className="min-w-0">
						{screen.kind === "item" ? (
							<>
								<p className="text-sm font-medium text-muted">{screen.position} of {screen.total}</p>
								{progress.phase === "review" && (
									<p className="text-sm font-medium text-accent">Reviewing skipped</p>
								)}
							</>
						) : screen.kind === "finished" ? (
							<p className="text-sm font-medium text-muted">{screen.doneCount} of {screen.total} done</p>
						) : (
							<p className="text-sm font-medium text-muted">Shopping</p>
						)}
					</div>
					<Button
						variant="ghost"
						size="sm"
						className="min-h-11 shrink-0 scroll-mt-24"
						onClick={() => advance(onReset)}
						aria-label="Reset shopping progress"
					>
						Reset
					</Button>
				</div>

				{screen.kind === "empty" && (
					<p className="py-6 text-base text-muted">
						Nothing to shop right now. Pantry items are hidden.
					</p>
				)}

				{screen.kind === "finished" && (
					<div className="space-y-4">
						<h2
							ref={headingRef}
							tabIndex={-1}
							className="text-3xl text-ink outline-none"
						>
							Finished
							<span className="sr-only">
								, {screen.doneCount} of {screen.total} done
							</span>
						</h2>
						<p className="text-base text-ink">
							{screen.skippedCount > 0
								? `${screen.doneCount} done and ${screen.skippedCount} skipped.`
								: "Every item is done."}
						</p>
						{screen.skippedItems.length > 0 && (
							<div>
								<h3 className="mb-2 text-sm font-medium text-ink">Skipped</h3>
								<ul className="mb-4 list-disc space-y-1 pl-5 text-base text-ink">
									{screen.skippedItems.map((item) => (
										<li key={item.key} className="break-words">{item.name}</li>
									))}
								</ul>
								<Button
									size="lg"
									className="w-full"
									onClick={() => advance(onReviewSkipped)}
								>
									Review skipped
								</Button>
							</div>
						)}
						<Button
							variant="outline"
							size="lg"
							className="w-full"
							onClick={() => advance(onBack)}
							disabled={!screen.canGoBack}
							aria-label="Back to previous item"
						>
							Back
						</Button>
					</div>
				)}

				{screen.kind === "item" && current && link && (
					<div className="space-y-4">
						<div className="flex flex-wrap gap-2">
							{screen.state === "skipped" && <Badge>Skipped</Badge>}
							{screen.state === "done" && <Badge variant="secondary">Done</Badge>}
							{needsReview && <Badge variant="accent">Needs another look</Badge>}
							{current.isPantry && <Badge>Pantry</Badge>}
							{current.extraId != null && <Badge>Extra</Badge>}
							{link.pinned && <Badge variant="accent">Pinned</Badge>}
						</div>
						<h2
							ref={headingRef}
							tabIndex={-1}
							className="break-words text-3xl leading-tight text-ink outline-none"
						>
							{current.name}
							<span className="sr-only">
								, item {screen.position} of {screen.total}
							</span>
						</h2>
						{amount && (
							<p className="break-words text-2xl tabular-nums text-ink">{amount}</p>
						)}
						{needsReview && (
							<p className="text-base text-ink">
								The amount went up. Check this item again before you buy it.
							</p>
						)}
						{pinnedLabel && (
							<p className="break-words text-base text-ink">
								Pinned product: {pinnedLabel}
							</p>
						)}
						<a
							href={link.href}
							target="_blank"
							rel="noopener noreferrer"
							className={openLinkClass}
							aria-label={`Open at ${retailerName} for ${current.name}`}
						>
							Open at {retailerName}
						</a>
						<div className="grid grid-cols-2 gap-3">
							<Button
								size="lg"
								className="w-full"
								onClick={() => advance(() => onDone(current.key))}
								aria-label={`Done ${current.name}`}
							>
								Done
							</Button>
							<Button
								variant="outline"
								size="lg"
								className="w-full"
								onClick={() => advance(() => onSkip(current.key))}
								aria-label={`Skip ${current.name}`}
							>
								Skip
							</Button>
						</div>
						<Button
							variant="outline"
							size="lg"
							className="w-full"
							onClick={() => advance(onBack)}
							disabled={!screen.canGoBack}
							aria-label="Back to previous item"
						>
							Back
						</Button>
						{current.extraId != null && onRemoveExtra && (
							<Button
								ref={removeButtonRef}
								variant="outline"
								size="lg"
								className="w-full scroll-mt-24"
								onClick={() => onRemoveExtra(current.extraId!)}
								disabled={extraRemoving}
								aria-busy={extraRemoving}
								aria-label={`Remove ${current.name}`}
							>
								{extraRemoving ? "Removing..." : "Remove"}
							</Button>
						)}
						{current.extraId != null && removeError && (
							<p role="alert" className="text-sm text-red-600 dark:text-red-400">
								{removeError}
							</p>
						)}
					</div>
				)}
			</div>

			<div className="mt-4 grid grid-cols-2 gap-3">
				<Button variant="outline" size="lg" className="w-full" onClick={onCopy}>
					Copy list
				</Button>
				<Button variant="outline" size="lg" className="w-full" onClick={onShare}>
					Share list
				</Button>
			</div>
			<p role="status" aria-live="polite" className={notice ? "mt-3 text-sm text-muted" : "sr-only"}>
				{notice ?? ""}
			</p>
		</div>
	);
}
