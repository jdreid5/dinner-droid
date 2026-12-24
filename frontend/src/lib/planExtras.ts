import type { PlanExtra, ShoppingListItem } from "@/app/types/recipe";
import { ApiError } from "@/lib/api";

export const MAX_PLAN_EXTRAS = 50;
export const MAX_EXTRA_NAME_LENGTH = 80;
export const MAX_EXTRA_AMOUNT_LENGTH = 40;

export const EXTRA_NAME_REQUIRED_ERROR = "Enter an item name.";
export const EXTRA_NAME_TOO_LONG_ERROR = "Name must be 80 characters or fewer.";
export const EXTRA_AMOUNT_TOO_LONG_ERROR = "Amount must be 40 characters or fewer.";
export const EXTRA_LIMIT_ERROR = "A plan can have at most 50 extras.";
export const EXTRA_DUPLICATE_ERROR = "That extra is already on the list.";
export const EXTRA_NOT_FOUND_ERROR = "Extra not found";

export const EXTRA_KEY_PREFIX = "extra:";

export function extraShoppingKey(id: number): string {
	return `${EXTRA_KEY_PREFIX}${id}`;
}

export function isExtraKey(key: string): boolean {
	return key.startsWith(EXTRA_KEY_PREFIX);
}

export function extraNameKey(name: string): string {
	return name.trim().toLowerCase().replace(/\s+/g, " ");
}

export function extraToShoppingItem(extra: PlanExtra): ShoppingListItem {
	return {
		extraId: extra.id,
		name: extra.name,
		qty: null,
		unit: null,
		qtyText: extra.qtyText,
		isPantry: false,
	};
}

export function extrasFromResponse(data: { extras?: unknown }): PlanExtra[] | undefined {
	if (!("extras" in data) || data.extras === undefined) return undefined;
	if (!Array.isArray(data.extras)) return undefined;
	const extras: PlanExtra[] = [];
	for (const entry of data.extras) {
		if (!entry || typeof entry !== "object") continue;
		const record = entry as Record<string, unknown>;
		if (typeof record.id !== "number" || !Number.isInteger(record.id) || record.id <= 0) continue;
		if (typeof record.name !== "string") continue;
		const qtyText =
			record.qtyText === null || record.qtyText === undefined
				? null
				: typeof record.qtyText === "string"
					? record.qtyText
					: null;
		extras.push({ id: record.id, name: record.name, qtyText });
	}
	return extras;
}

export function validateExtraDraft(
	name: string,
	amount: string,
	existing: readonly PlanExtra[],
): { ok: true; name: string; qtyText: string | null } | { ok: false; error: string } {
	const trimmedName = name.trim().replace(/\s+/g, " ");
	if (trimmedName.length === 0) {
		return { ok: false, error: EXTRA_NAME_REQUIRED_ERROR };
	}
	if (trimmedName.length > MAX_EXTRA_NAME_LENGTH) {
		return { ok: false, error: EXTRA_NAME_TOO_LONG_ERROR };
	}
	const trimmedAmount = amount.trim();
	if (trimmedAmount.length > MAX_EXTRA_AMOUNT_LENGTH) {
		return { ok: false, error: EXTRA_AMOUNT_TOO_LONG_ERROR };
	}
	if (existing.length >= MAX_PLAN_EXTRAS) {
		return { ok: false, error: EXTRA_LIMIT_ERROR };
	}
	const key = extraNameKey(trimmedName);
	if (existing.some((extra) => extraNameKey(extra.name) === key)) {
		return { ok: false, error: EXTRA_DUPLICATE_ERROR };
	}
	return {
		ok: true,
		name: trimmedName,
		qtyText: trimmedAmount.length === 0 ? null : trimmedAmount,
	};
}

export function formatExtraCopyLine(extra: PlanExtra): string {
	return extra.qtyText ? `• ${extra.name} (${extra.qtyText})` : `• ${extra.name}`;
}

export function formatExtraAmount(item: Pick<ShoppingListItem, "qtyText">): string | null {
	const amount = item.qtyText?.trim();
	return amount ? amount : null;
}

/** True only when this backend says the extra itself is gone. */
export function isMissingPlanExtraError(error: unknown): boolean {
	if (!(error instanceof ApiError) || error.status !== 404) return false;
	try {
		const parsed: unknown = JSON.parse(error.body);
		return Boolean(
			parsed &&
				typeof parsed === "object" &&
				"error" in parsed &&
				(parsed as { error?: unknown }).error === EXTRA_NOT_FOUND_ERROR,
		);
	} catch {
		return false;
	}
}
