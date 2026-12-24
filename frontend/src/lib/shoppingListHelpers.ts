import type { PlanExtra, ShoppingListItem } from "@/app/types/recipe";
import { extraShoppingKey, formatExtraCopyLine } from "@/lib/planExtras";

export interface ShoppingListCounts {
	totalItems: number;
	checkedCount: number;
}

export function buildPlainTextList(
	shoppingItems: ShoppingListItem[],
	pantryItems: ShoppingListItem[],
	portions: number,
	extras: PlanExtra[] = [],
): string {
	const lines: string[] = [`Shopping List - ${portions} portions`, ""];
	
	if (shoppingItems.length > 0) {
		shoppingItems.forEach(item => {
			const unit = item.unit ? ` ${item.unit}` : "";
			const formatted = item.isPantry 
				? item.name 
				: `${item.qty}${unit} ${item.name}`;
			lines.push(`• ${formatted}`);
		});
	}

	if (extras.length > 0) {
		lines.push("", "Extras:");
		extras.forEach((extra) => {
			lines.push(formatExtraCopyLine(extra));
		});
	}

	if (pantryItems.length > 0) {
		lines.push("", "Pantry Items:");
		pantryItems.forEach(item => {
			lines.push(`• ${item.name}`);
		});
	}

	return lines.join("\n");
}

export function calculateProgress(
	items: ShoppingListItem[],
	checked: Set<string>,
	hidePantry: boolean,
	itemKey: (item: ShoppingListItem) => string
): ShoppingListCounts {
	const visibleItems = hidePantry ? items.filter(i => !i.isPantry) : items;
	const totalItems = visibleItems.length;
	
	const checkedCount = Array.from(checked).filter(key => {
		const item = items.find(i => itemKey(i) === key);
		return item && (!hidePantry || !item.isPantry);
	}).length;

	return { totalItems, checkedCount };
}

export function filterPantryItems(
	items: ShoppingListItem[],
	hidePantry: boolean
): { shoppingItems: ShoppingListItem[]; pantryItems: ShoppingListItem[] } {
	const shoppingItems = items.filter(i => !i.isPantry);
	const pantryItems = hidePantry ? [] : items.filter(i => i.isPantry);
	
	return { shoppingItems, pantryItems };
}

export function shouldUseShare(): boolean {
	return typeof navigator !== "undefined" && typeof navigator.share === "function";
}

export type ShareListResult = "shared" | "copied" | "cancelled" | "failed";

function errorName(err: unknown): string {
	if (typeof err === "object" && err !== null && "name" in err && typeof (err as { name: unknown }).name === "string") {
		return (err as { name: string }).name;
	}
	return "";
}

/** Copy text with the Clipboard API. Returns false when the write is unavailable or rejected. */
export async function copyListText(text: string): Promise<boolean> {
	try {
		if (typeof navigator === "undefined" || typeof navigator.clipboard?.writeText !== "function") {
			return false;
		}
		await navigator.clipboard.writeText(text);
		return true;
	} catch {
		return false;
	}
}

/**
 * Share via the Web Share API. If sharing is missing or fails for a reason
 * other than the user dismissing the sheet, copy the same text instead.
 */
export async function shareListText(title: string, text: string): Promise<ShareListResult> {
	if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
		try {
			await navigator.share({ title, text });
			return "shared";
		} catch (err) {
			if (errorName(err) === "AbortError") return "cancelled";
		}
	}

	const copied = await copyListText(text);
	return copied ? "copied" : "failed";
}

export function shoppingItemKey(
	item: Pick<ShoppingListItem, "name" | "unit"> &
		Partial<Pick<ShoppingListItem, "private" | "userIngredientId" | "extraId">>,
): string {
	if (item.extraId != null) {
		return extraShoppingKey(item.extraId);
	}
	if (item.private && item.userIngredientId != null) {
		return `private:${item.userIngredientId}|${item.unit ?? ""}`;
	}
	return `${item.name}|${item.unit ?? ""}`;
}
