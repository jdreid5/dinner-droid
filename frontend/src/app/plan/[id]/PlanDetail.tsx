"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { Plan, Recipe } from "@/app/types/recipe";
import {
	addPlanItem,
	getUserFacingErrorMessage,
	removePlanItem,
	swapPlanItem,
	updatePlan,
} from "@/lib/api";
import { Button, Input, SectionHeading, Textarea } from "@/app/components/ui";
import PlanItems from "../PlanItems";
import PlanDeleteButton from "./PlanDeleteButton";
import PlanRecipePicker from "./PlanRecipePicker";

const MAX_PLAN_RECIPES = 50;

function formatDate(iso: string) {
	return new Date(iso).toLocaleDateString("en-GB", {
		weekday: "long",
		day: "numeric",
		month: "long",
		year: "numeric",
	});
}

function dateInputValue(iso: string) {
	return iso.slice(0, 10);
}

export default function PlanDetail({ initialPlan }: { initialPlan: Plan }) {
	const router = useRouter();
	const [plan, setPlan] = useState(initialPlan);
	const [startsOn, setStartsOn] = useState(dateInputValue(initialPlan.startsOn));
	const [notes, setNotes] = useState(initialPlan.notes ?? "");
	const [savingDetails, setSavingDetails] = useState(false);
	const [detailsError, setDetailsError] = useState<string | null>(null);
	const [actionError, setActionError] = useState<string | null>(null);
	const [busyRecipeId, setBusyRecipeId] = useState<number | null>(null);
	const [pendingRemoveId, setPendingRemoveId] = useState<number | null>(null);
	const [picker, setPicker] = useState<"add" | { swapRecipeId: number } | null>(null);
	const [pickerBusy, setPickerBusy] = useState(false);

	const pendingRemove = plan.items.find((item) => item.recipeId === pendingRemoveId) ?? null;
	const atRecipeLimit = plan.items.length >= MAX_PLAN_RECIPES;

	const applyPlan = (next: Plan) => {
		setPlan(next);
		setStartsOn(dateInputValue(next.startsOn));
		setNotes(next.notes ?? "");
		router.refresh();
	};

	const saveDetails = async (event: React.FormEvent) => {
		event.preventDefault();
		if (!startsOn) {
			setDetailsError("startsOn must be a valid date");
			return;
		}
		setSavingDetails(true);
		setDetailsError(null);
		try {
			const next = await updatePlan(plan.id, {
				startsOn,
				notes: notes.trim() === "" ? null : notes,
			});
			applyPlan(next);
		} catch (err) {
			setDetailsError(getUserFacingErrorMessage(err, "Could not update the plan"));
		} finally {
			setSavingDetails(false);
		}
	};

	const confirmRemove = async () => {
		if (pendingRemoveId == null) return;
		setBusyRecipeId(pendingRemoveId);
		setActionError(null);
		try {
			const next = await removePlanItem(plan.id, pendingRemoveId);
			applyPlan(next);
			setPendingRemoveId(null);
		} catch (err) {
			setActionError(getUserFacingErrorMessage(err, "Could not remove that recipe"));
		} finally {
			setBusyRecipeId(null);
		}
	};

	const pickRecipe = async (recipe: Recipe) => {
		setPickerBusy(true);
		setActionError(null);
		try {
			const next =
				picker === "add"
					? await addPlanItem(plan.id, recipe.id)
					: picker
						? await swapPlanItem(plan.id, picker.swapRecipeId, recipe.id)
						: plan;
			applyPlan(next);
			setPicker(null);
		} catch (err) {
			setActionError(
				getUserFacingErrorMessage(
					err,
					picker === "add" ? "Could not add that recipe" : "Could not swap that recipe",
				),
			);
		} finally {
			setPickerBusy(false);
		}
	};

	return (
		<>
			<div className="mb-8 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
				<div className="min-w-0 flex-1">
					<SectionHeading>Meal plan</SectionHeading>
					<h1 className="mt-1 text-3xl text-ink">{formatDate(plan.startsOn)}</h1>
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
						/>
					</div>
				</div>
				{detailsError && (
					<p role="alert" className="mt-3 text-sm text-red-600 dark:text-red-400">
						{detailsError}
					</p>
				)}
				<div className="mt-3 flex flex-wrap gap-2">
					<Button type="submit" size="sm" className="min-h-11" disabled={savingDetails}>
						{savingDetails ? "Saving..." : "Save details"}
					</Button>
					<Button
						type="button"
						variant="outline"
						size="sm"
						className="min-h-11"
						disabled={savingDetails || (notes === "" && plan.notes == null)}
						onClick={() => setNotes("")}
					>
						Clear notes
					</Button>
				</div>
			</form>

			<div className="mb-4 flex flex-wrap items-center gap-2">
				<Button
					type="button"
					size="sm"
					className="min-h-11"
					disabled={atRecipeLimit}
					onClick={() => {
						setActionError(null);
						setPicker("add");
					}}
				>
					Add recipe
				</Button>
				{atRecipeLimit && (
					<p className="text-sm text-muted">A plan cannot contain more than 50 recipes.</p>
				)}
			</div>

			{actionError && (
				<p role="alert" className="mb-4 rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-600 dark:border-red-900/50 dark:bg-red-900/30 dark:text-red-400">
					{actionError}
				</p>
			)}

			{pendingRemove && (
				<div
					role="alertdialog"
					aria-modal="true"
					aria-labelledby="remove-recipe-title"
					aria-describedby="remove-recipe-body"
					className="mb-4 rounded-xl border border-red-300 bg-red-50 p-4 dark:border-red-900/50 dark:bg-red-950/40"
				>
					<h2 id="remove-recipe-title" className="text-base font-semibold text-ink">
						Remove {pendingRemove.title}?
					</h2>
					<p id="remove-recipe-body" className="mt-1 text-sm text-ink">
						This recipe will leave the plan. Other recipes keep their portions and order.
					</p>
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
							onClick={() => setPendingRemoveId(null)}
						>
							Keep recipe
						</Button>
					</div>
				</div>
			)}

			<PlanItems
				planId={plan.id}
				items={plan.items}
				canRemove={plan.items.length > 1}
				busyRecipeId={busyRecipeId}
				onRemove={(recipeId) => {
					setActionError(null);
					if (plan.items.length <= 1) {
						setActionError("A plan must keep at least one recipe. Delete the plan instead.");
						return;
					}
					setPendingRemoveId(recipeId);
				}}
				onSwap={(recipeId) => {
					setActionError(null);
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
					onPick={(recipe) => void pickRecipe(recipe)}
					onClose={() => setPicker(null)}
				/>
			)}
		</>
	);
}
