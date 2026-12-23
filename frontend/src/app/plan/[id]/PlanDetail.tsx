"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { Plan, Recipe } from "@/app/types/recipe";
import {
	addPlanItem,
	ApiError,
	getPlan,
	getUserFacingErrorMessage,
	removePlanItem,
	swapPlanItem,
	updatePlan,
} from "@/lib/api";
import { snapshotLegacyTicksBeforePlanEdit } from "@/lib/legacyTickSnapshot";
import { formatPlanDate, planDateInputValue } from "@/lib/planDates";
import { Button, Input, SectionHeading, Textarea } from "@/app/components/ui";
import PlanItems from "../PlanItems";
import PlanDeleteButton from "./PlanDeleteButton";
import PlanRecipePicker from "./PlanRecipePicker";

const MAX_PLAN_RECIPES = 50;
const PLAN_ITEM_GONE_MESSAGE = "That recipe is no longer on this plan.";

function isPlanItemMissing(error: unknown): boolean {
	if (!(error instanceof ApiError) || error.status !== 404) return false;
	try {
		const parsed = JSON.parse(error.body) as { error?: unknown };
		return parsed.error === "Plan item not found";
	} catch {
		return error.message === "Plan item not found";
	}
}

function focusableElements(root: HTMLElement): HTMLElement[] {
	return Array.from(
		root.querySelectorAll<HTMLElement>(
			'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
		),
	);
}

export default function PlanDetail({ initialPlan }: { initialPlan: Plan }) {
	const router = useRouter();
	const [plan, setPlan] = useState(initialPlan);
	const [startsOn, setStartsOn] = useState(planDateInputValue(initialPlan.startsOn));
	const [notes, setNotes] = useState(initialPlan.notes ?? "");
	const [savingDetails, setSavingDetails] = useState(false);
	const [detailsError, setDetailsError] = useState<string | null>(null);
	const [actionError, setActionError] = useState<string | null>(null);
	const [busyRecipeId, setBusyRecipeId] = useState<number | null>(null);
	const [pendingRemoveId, setPendingRemoveId] = useState<number | null>(null);
	const [picker, setPicker] = useState<"add" | { swapRecipeId: number } | null>(null);
	const [pickerBusy, setPickerBusy] = useState(false);
	const addButtonRef = useRef<HTMLButtonElement>(null);
	const removeDialogRef = useRef<HTMLDivElement>(null);
	const removeOpenerRef = useRef<HTMLElement | null>(null);
	const pickerOpenerRef = useRef<HTMLElement | null>(null);
	const [pendingFocus, setPendingFocus] = useState<{
		recipeId: number | undefined;
		scrollY: number;
	} | null>(null);

	const pendingRemove = plan.items.find((item) => item.recipeId === pendingRemoveId) ?? null;
	const atRecipeLimit = plan.items.length >= MAX_PLAN_RECIPES;
	const planBusy = savingDetails || pickerBusy || busyRecipeId != null;

	const applyPlan = (next: Plan, resetDetails = false) => {
		setPlan(next);
		if (resetDetails) {
			setStartsOn(planDateInputValue(next.startsOn));
			setNotes(next.notes ?? "");
		}
		router.refresh();
	};

	const neighbourRecipeId = (items: Plan["items"], removedIndex: number) => {
		if (removedIndex < 0) return items[0]?.recipeId;
		return items[removedIndex]?.recipeId ?? items[removedIndex - 1]?.recipeId;
	};

	const focusRecipeControl = (recipeId: number | undefined, scrollY: number) => {
		setPendingFocus({ recipeId, scrollY });
	};

	const refreshAfterMissingItem = async (removedIndex: number, scrollY: number) => {
		setActionError(PLAN_ITEM_GONE_MESSAGE);
		setPendingRemoveId(null);
		setPicker(null);
		try {
			const next = await getPlan(plan.id);
			applyPlan(next);
			focusRecipeControl(neighbourRecipeId(next.items, removedIndex), scrollY);
		} catch {
			router.refresh();
			focusRecipeControl(undefined, scrollY);
		}
	};

	const saveDetails = async (event: React.FormEvent) => {
		event.preventDefault();
		if (planBusy) return;
		if (!startsOn) {
			setDetailsError("startsOn must be a valid date");
			return;
		}
		setSavingDetails(true);
		setDetailsError(null);
		try {
			const savedDate = planDateInputValue(plan.startsOn);
			const body: { startsOn?: string; notes?: string | null } = {
				notes: notes.trim() === "" ? null : notes,
			};
			if (startsOn !== savedDate) {
				body.startsOn = startsOn;
			}
			const next = await updatePlan(plan.id, body);
			applyPlan(next, true);
		} catch (err) {
			setDetailsError(getUserFacingErrorMessage(err, "Could not update the plan"));
		} finally {
			setSavingDetails(false);
		}
	};

	const closeRemoveDialog = () => {
		if (busyRecipeId != null) return;
		setPendingRemoveId(null);
		queueMicrotask(() => {
			const opener = removeOpenerRef.current;
			if (opener && document.contains(opener)) {
				opener.focus();
				return;
			}
			addButtonRef.current?.focus();
		});
	};

	const confirmRemove = async () => {
		if (pendingRemoveId == null || planBusy) return;
		const removedIndex = plan.items.findIndex((item) => item.recipeId === pendingRemoveId);
		const scrollY = window.scrollY;
		setBusyRecipeId(pendingRemoveId);
		setActionError(null);
		try {
			await snapshotLegacyTicksBeforePlanEdit(plan.id);
			const next = await removePlanItem(plan.id, pendingRemoveId);
			applyPlan(next);
			setPendingRemoveId(null);
			focusRecipeControl(neighbourRecipeId(next.items, removedIndex), scrollY);
		} catch (err) {
			if (isPlanItemMissing(err)) {
				await refreshAfterMissingItem(removedIndex, scrollY);
			} else {
				setActionError(getUserFacingErrorMessage(err, "Could not remove that recipe"));
			}
		} finally {
			setBusyRecipeId(null);
		}
	};

	const pickRecipe = async (recipe: Recipe) => {
		if (pickerBusy) return;
		const swapping = picker !== "add" && picker != null;
		const swappedIndex =
			picker !== "add" && picker != null
				? plan.items.findIndex((item) => item.recipeId === picker.swapRecipeId)
				: -1;
		const scrollY = window.scrollY;
		setPickerBusy(true);
		setActionError(null);
		try {
			await snapshotLegacyTicksBeforePlanEdit(plan.id);
			const next =
				picker === "add"
					? await addPlanItem(plan.id, recipe.id)
					: picker
						? await swapPlanItem(plan.id, picker.swapRecipeId, recipe.id)
						: plan;
			applyPlan(next);
			setPicker(null);
			if (swapping) focusRecipeControl(recipe.id, scrollY);
		} catch (err) {
			if (isPlanItemMissing(err)) {
				await refreshAfterMissingItem(swappedIndex, scrollY);
			} else {
				setActionError(
					getUserFacingErrorMessage(
						err,
						picker === "add" ? "Could not add that recipe" : "Could not swap that recipe",
					),
				);
			}
		} finally {
			setPickerBusy(false);
		}
	};

	useEffect(() => {
		if (!pendingFocus) return;
		if (planBusy || picker != null || pendingRemoveId != null) return;

		const row =
			pendingFocus.recipeId != null
				? document.querySelector(`[data-plan-recipe-id="${pendingFocus.recipeId}"]`)
				: null;
		const control =
			row?.querySelector<HTMLButtonElement>('button[aria-label^="Swap "]:not([disabled])') ??
			row?.querySelector<HTMLButtonElement>('button[aria-label^="Remove "]:not([disabled])');
		if (control) {
			control.focus({ preventScroll: true });
		} else if (addButtonRef.current && !addButtonRef.current.disabled) {
			addButtonRef.current.focus({ preventScroll: true });
		} else {
			return;
		}
		window.scrollTo(0, pendingFocus.scrollY);
		setPendingFocus(null);
	}, [pendingFocus, plan, planBusy, picker, pendingRemoveId]);

	useEffect(() => {
		if (!pendingRemove) return;
		const dialog = removeDialogRef.current;
		const first = dialog ? focusableElements(dialog)[0] : null;
		first?.focus();

		const onKey = (event: KeyboardEvent) => {
			if (event.key === "Escape") {
				event.preventDefault();
				closeRemoveDialog();
				return;
			}
			if (event.key !== "Tab" || !dialog) return;
			const items = focusableElements(dialog);
			if (items.length === 0) return;
			const firstItem = items[0];
			const lastItem = items[items.length - 1];
			if (event.shiftKey && document.activeElement === firstItem) {
				event.preventDefault();
				lastItem.focus();
			} else if (!event.shiftKey && document.activeElement === lastItem) {
				event.preventDefault();
				firstItem.focus();
			}
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [pendingRemove, busyRecipeId]);

	return (
		<>
			<div className="mb-8 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
				<div className="min-w-0 flex-1">
					<SectionHeading>Meal plan</SectionHeading>
					<h1 className="mt-1 text-3xl text-ink">{formatPlanDate(plan.startsOn)}</h1>
					{plan.notes && <p className="mt-2 text-muted">{plan.notes}</p>}
				</div>
				<PlanDeleteButton planId={plan.id} />
			</div>

			<form
				onSubmit={(event) => void saveDetails(event)}
				className="mb-8 rounded-xl border border-border bg-surface px-4 py-4"
				aria-labelledby="edit-plan-details-heading"
			>
				<h2 id="edit-plan-details-heading" className="text-sm font-medium text-ink">
					Plan details
				</h2>
				<div className="mt-3 grid gap-3 sm:grid-cols-2">
					<div>
						<label htmlFor="plan-starts-on" className="mb-1 block text-sm font-medium text-ink">
							Start date
						</label>
						<Input
							id="plan-starts-on"
							type="date"
							value={startsOn}
							onChange={(event) => setStartsOn(event.target.value)}
							className="min-h-11"
							required
							disabled={planBusy}
						/>
					</div>
					<div className="sm:col-span-2">
						<label htmlFor="plan-notes" className="mb-1 block text-sm font-medium text-ink">
							Notes
						</label>
						<Textarea
							id="plan-notes"
							value={notes}
							onChange={(event) => setNotes(event.target.value)}
							placeholder="Notes (optional)"
							rows={2}
							className="min-h-0"
							disabled={planBusy}
						/>
					</div>
				</div>
				{detailsError && (
					<p role="alert" className="mt-3 text-sm text-red-600 dark:text-red-400">
						{detailsError}
					</p>
				)}
				<div className="mt-3 flex flex-wrap gap-2">
					<Button type="submit" size="sm" className="min-h-11" disabled={planBusy}>
						{savingDetails ? "Saving..." : "Save details"}
					</Button>
					<Button
						type="button"
						variant="outline"
						size="sm"
						className="min-h-11"
						disabled={planBusy || (notes === "" && plan.notes == null)}
						onClick={() => setNotes("")}
					>
						Clear notes
					</Button>
				</div>
			</form>

			<div className="mb-4 flex flex-wrap items-center gap-2">
				<Button
					ref={addButtonRef}
					type="button"
					size="sm"
					className="min-h-11"
					disabled={atRecipeLimit || planBusy || picker != null || pendingRemoveId != null}
					onClick={(event) => {
						setActionError(null);
						pickerOpenerRef.current = event.currentTarget;
						setPicker("add");
					}}
				>
					Add recipe
				</Button>
				{atRecipeLimit && (
					<p className="text-sm text-muted">A plan cannot contain more than 50 recipes.</p>
				)}
			</div>

			{actionError && !picker && (
				<p
					role="alert"
					className="fixed bottom-4 left-1/2 z-50 w-[min(calc(100%-1.5rem),36rem)] -translate-x-1/2 rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-600 shadow-lg dark:border-red-900/50 dark:bg-red-900/30 dark:text-red-400"
				>
					{actionError}
				</p>
			)}

			{pendingRemove && (
				<div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-3 sm:items-center">
					<div
						ref={removeDialogRef}
						role="alertdialog"
						aria-modal="true"
						aria-labelledby="remove-recipe-title"
						aria-describedby="remove-recipe-body"
						className="w-full max-w-lg rounded-xl border border-red-300 bg-background p-4 shadow-lg dark:border-red-900/50"
					>
						<h2 id="remove-recipe-title" className="text-base font-semibold text-ink">
							Remove {pendingRemove.title}?
						</h2>
						<p id="remove-recipe-body" className="mt-1 text-sm text-ink">
							This recipe will leave the plan. Other recipes keep their portions and order.
						</p>
						{actionError && (
							<p role="alert" className="mt-3 text-sm text-red-600 dark:text-red-400">
								{actionError}
							</p>
						)}
						<div className="mt-4 flex flex-wrap gap-2">
							<Button
								type="button"
								variant="danger"
								size="sm"
								className="min-h-11"
								disabled={busyRecipeId === pendingRemove.recipeId}
								onClick={() => void confirmRemove()}
							>
								Remove recipe
							</Button>
							<Button
								type="button"
								variant="outline"
								size="sm"
								className="min-h-11"
								disabled={busyRecipeId === pendingRemove.recipeId}
								onClick={closeRemoveDialog}
							>
								Keep recipe
							</Button>
						</div>
					</div>
				</div>
			)}

			<PlanItems
				planId={plan.id}
				items={plan.items}
				canRemove={plan.items.length > 1}
				busyRecipeId={busyRecipeId}
				actionsDisabled={planBusy || picker != null || pendingRemoveId != null}
				onRemove={(recipeId) => {
					if (planBusy || picker != null || pendingRemoveId != null) return;
					setActionError(null);
					if (plan.items.length <= 1) {
						setActionError("A plan must keep at least one recipe. Delete the plan instead.");
						return;
					}
					removeOpenerRef.current =
						document.activeElement instanceof HTMLElement ? document.activeElement : null;
					setPendingRemoveId(recipeId);
				}}
				onSwap={(recipeId) => {
					if (planBusy || picker != null || pendingRemoveId != null) return;
					setActionError(null);
					pickerOpenerRef.current =
						document.activeElement instanceof HTMLElement ? document.activeElement : null;
					setPicker({ swapRecipeId: recipeId });
				}}
			/>

			{plan.items.length <= 1 && (
				<p className="mb-6 text-sm text-muted">
					A plan must keep at least one recipe. Delete the plan instead.
				</p>
			)}

			<Link
				href={`/plan/${plan.id}/shopping-list`}
				className="inline-flex items-center justify-center gap-2 rounded-md bg-accent px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-background"
			>
				Generate Shopping List
			</Link>

			{picker && (
				<PlanRecipePicker
					title={picker === "add" ? "Add a recipe" : "Swap recipe"}
					excludedRecipeIds={plan.items.map((item) => item.recipeId)}
					busy={pickerBusy}
					actionError={actionError}
					returnFocusRef={pickerOpenerRef}
					onPick={(recipe) => void pickRecipe(recipe)}
					onClose={() => {
						if (pickerBusy) return;
						setPicker(null);
					}}
				/>
			)}
		</>
	);
}
