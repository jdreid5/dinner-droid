import { getShoppingList } from "@/lib/api";
import {
	doneKeysMissingQty,
	markMissingTickQuantitiesUnknown,
	parseGuidedProgress,
	qtyItemsForShoppingReconcile,
	readGuidedProgressRaw,
	snapshotMissingTickQuantities,
	updateGuidedProgress,
} from "@/lib/guidedShopping";
import { extrasFromResponse } from "@/lib/planExtras";
import { readOverallPortions } from "@/lib/portions";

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
				qtyItemsForShoppingReconcile(data.items, extrasFromResponse(data), prev),
			),
		);
	} catch {
		updateGuidedProgress(planId, markMissingTickQuantitiesUnknown);
	}
}
