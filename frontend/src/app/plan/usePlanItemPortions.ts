"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { PlanItemSummary } from "@/app/types/recipe";
import { getUserFacingErrorMessage, updatePlanItemPortions } from "@/lib/api";
import { snapshotLegacyTicksBeforePlanEdit } from "@/lib/legacyTickSnapshot";
import { normalizePlanItemPortions } from "@/lib/portions";

export type PlanItemPortionEditor = {
	portionsFor: (recipeId: number) => number | null;
	errorFor: (recipeId: number) => string | null;
	savingFor: (recipeId: number) => boolean;
	setPortions: (recipeId: number, portions: number | null) => void;
};

type Options = {
	onSaved?: (recipeId: number, portions: number | null) => void;
};

function portionRecord(items: PlanItemSummary[]): Record<number, number | null> {
	const record: Record<number, number | null> = {};
	for (const item of items) {
		record[item.recipeId] = normalizePlanItemPortions(item.portions);
	}
	return record;
}

export function usePlanItemPortions(
	planId: number,
	items: PlanItemSummary[],
	options?: Options,
): PlanItemPortionEditor {
	const initial = portionRecord(items);
	const [values, setValues] = useState(initial);
	const [errors, setErrors] = useState<Record<number, string>>({});
	const [saving, setSaving] = useState<Record<number, boolean>>({});
	const valuesRef = useRef(initial);
	const confirmedRef = useRef(portionRecord(items));
	const requestSeq = useRef<Record<number, number>>({});
	const inflightRef = useRef<Set<number>>(new Set());
	const onSavedRef = useRef(options?.onSaved);
	onSavedRef.current = options?.onSaved;

	useEffect(() => {
		setValues((prev) => {
			let changed = false;
			const merged: Record<number, number | null> = { ...prev };
			for (const item of items) {
				if (inflightRef.current.has(item.recipeId)) continue;
				const next = normalizePlanItemPortions(item.portions);
				if (merged[item.recipeId] !== next) {
					merged[item.recipeId] = next;
					confirmedRef.current[item.recipeId] = next;
					changed = true;
				}
			}
			if (!changed) return prev;
			valuesRef.current = merged;
			return merged;
		});
	}, [items]);

	const setPortions = useCallback((recipeId: number, portions: number | null) => {
		const normalized = portions === null ? null : normalizePlanItemPortions(portions);
		if (portions !== null && normalized === null) return;
		if ((valuesRef.current[recipeId] ?? null) === normalized) return;
		if (inflightRef.current.has(recipeId)) return;

		const requestId = (requestSeq.current[recipeId] ?? 0) + 1;
		requestSeq.current[recipeId] = requestId;
		inflightRef.current.add(recipeId);
		valuesRef.current = { ...valuesRef.current, [recipeId]: normalized };
		setValues(valuesRef.current);
		setErrors((prev) => {
			if (!(recipeId in prev)) return prev;
			const next = { ...prev };
			delete next[recipeId];
			return next;
		});
		setSaving((prev) => ({ ...prev, [recipeId]: true }));

		void (async () => {
			try {
				await snapshotLegacyTicksBeforePlanEdit(planId);
				const saved = await updatePlanItemPortions(planId, recipeId, normalized);
				if (requestSeq.current[recipeId] !== requestId) return;
				const stored = normalizePlanItemPortions(saved.portions);
				confirmedRef.current[recipeId] = stored;
				valuesRef.current = { ...valuesRef.current, [recipeId]: stored };
				setValues(valuesRef.current);
				setErrors((prev) => {
					if (!(recipeId in prev)) return prev;
					const next = { ...prev };
					delete next[recipeId];
					return next;
				});
				onSavedRef.current?.(recipeId, stored);
			} catch (error) {
				if (requestSeq.current[recipeId] !== requestId) return;
				const rollback = confirmedRef.current[recipeId] ?? null;
				valuesRef.current = { ...valuesRef.current, [recipeId]: rollback };
				setValues(valuesRef.current);
				setErrors((prev) => ({
					...prev,
					[recipeId]: getUserFacingErrorMessage(error, "Could not update portions"),
				}));
			} finally {
				if (requestSeq.current[recipeId] === requestId) {
					inflightRef.current.delete(recipeId);
					setSaving((prev) => ({ ...prev, [recipeId]: false }));
				}
			}
		})();
	}, [planId]);

	const portionsFor = useCallback(
		(recipeId: number) => values[recipeId] ?? null,
		[values],
	);
	const errorFor = useCallback(
		(recipeId: number) => errors[recipeId] ?? null,
		[errors],
	);
	const savingFor = useCallback(
		(recipeId: number) => saving[recipeId] === true,
		[saving],
	);

	return { portionsFor, errorFor, savingFor, setPortions };
}
