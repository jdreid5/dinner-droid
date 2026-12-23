import { getShoppingList } from "@/lib/api";
import {
	doneKeysMissingQty,
	markMissingTickQuantitiesUnknown,
	parseGuidedProgress,
	readGuidedProgressRaw,
	snapshotMissingTickQuantities,
	updateGuidedProgress,
} from "@/lib/guidedShopping";
import { readOverallPortions } from "@/lib/portions";
import { shoppingItemKey } from "@/lib/shoppingListHelpers";

export const LEGACY_TICK_SNAPSHOT_TIMEOUT_MS = 3000;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
	return new Promise<T>((resolve, reject) => {
		const timer = setTimeout(() => reject(new Error("Shopping list snapshot timed out")), ms);
		promise.then(
			(value) => {
				clearTimeout(timer);
				resolve(value);
			},
			(error: unknown) => {
				clearTimeout(timer);
				reject(error);
			},
		);
	});
}

/** Record current amounts for old-format ticks before a plan or portions edit. */
export async function snapshotLegacyTicksBeforePlanEdit(planId: number): Promise<void> {
	const progress = parseGuidedProgress(readGuidedProgressRaw(planId));
	if (doneKeysMissingQty(progress).length === 0) return;
	try {
		const data = await withTimeout(
			getShoppingList(planId, readOverallPortions()),
			LEGACY_TICK_SNAPSHOT_TIMEOUT_MS,
		);
		updateGuidedProgress(planId, (prev) =>
			snapshotMissingTickQuantities(
				prev,
				data.items.map((item) => ({
					key: shoppingItemKey(item),
					qty: item.qty,
					isPantry: item.isPantry,
				})),
			),
		);
	} catch {
		updateGuidedProgress(planId, markMissingTickQuantitiesUnknown);
	}
}
