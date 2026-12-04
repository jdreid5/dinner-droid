import type { ShoppingListItem } from "@/app/types/recipe";

export interface ShoppingListCounts {
	totalItems: number;
	checkedCount: number;
}

export function buildPlainTextList(
	shoppingItems: ShoppingListItem[],
	pantryItems: ShoppingListItem[],
	portions: number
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
	return typeof navigator !== "undefined" && "share" in navigator;
}
