export const MAX_PLAN_EXTRAS = 50;
export const MAX_EXTRA_NAME_LENGTH = 80;
export const MAX_EXTRA_AMOUNT_LENGTH = 40;

export const EXTRA_NAME_REQUIRED_ERROR = "Enter an item name.";
export const EXTRA_NAME_TOO_LONG_ERROR = "Name must be 80 characters or fewer.";
export const EXTRA_AMOUNT_TOO_LONG_ERROR = "Amount must be 40 characters or fewer.";
export const EXTRA_LIMIT_ERROR = "A plan can have at most 50 extras.";
export const EXTRA_DUPLICATE_ERROR = "That extra is already on the list.";
export const EXTRA_NOT_FOUND_ERROR = "Extra not found";
export const EXTRA_BODY_ERROR = "Invalid request body";

export type PlanExtraJson = {
	id: number;
	name: string;
	qtyText: string | null;
};

export type ValidatedPlanExtra = {
	name: string;
	nameKey: string;
	qtyText: string | null;
};

/** Lower case, trimmed, with runs of whitespace collapsed to a single space. */
export function extraNameKey(name: string): string {
	return name.trim().toLowerCase().replace(/\s+/g, " ");
}

export function serializePlanExtra(extra: {
	id: number;
	name: string;
	qtyText: string | null;
}): PlanExtraJson {
	return {
		id: extra.id,
		name: extra.name,
		qtyText: extra.qtyText,
	};
}

export function validatePlanExtraBody(
	body: unknown,
): { ok: true; extra: ValidatedPlanExtra } | { ok: false; error: string } {
	if (!body || typeof body !== "object" || Array.isArray(body)) {
		return { ok: false, error: EXTRA_BODY_ERROR };
	}

	const record = body as Record<string, unknown>;
	if (typeof record.name !== "string") {
		return { ok: false, error: EXTRA_NAME_REQUIRED_ERROR };
	}

	const name = record.name.trim().replace(/\s+/g, " ");
	if (name.length === 0) {
		return { ok: false, error: EXTRA_NAME_REQUIRED_ERROR };
	}
	if (name.length > MAX_EXTRA_NAME_LENGTH) {
		return { ok: false, error: EXTRA_NAME_TOO_LONG_ERROR };
	}

	let qtyText: string | null = null;
	if (record.qtyText !== undefined && record.qtyText !== null) {
		if (typeof record.qtyText !== "string") {
			return { ok: false, error: EXTRA_AMOUNT_TOO_LONG_ERROR };
		}
		const trimmed = record.qtyText.trim();
		if (trimmed.length > MAX_EXTRA_AMOUNT_LENGTH) {
			return { ok: false, error: EXTRA_AMOUNT_TOO_LONG_ERROR };
		}
		qtyText = trimmed.length === 0 ? null : trimmed;
	}

	return {
		ok: true,
		extra: {
			name,
			nameKey: extraNameKey(name),
			qtyText,
		},
	};
}
