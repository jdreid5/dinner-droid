"use client";

import { Badge, Button, Select } from "@/app/components/ui";
import { PLAN_ITEM_PORTION_OPTIONS } from "@/lib/portions";

export type RecipePortionControlProps = {
	planId?: number;
	recipeId: number;
	recipeTitle: string;
	portions: number | null;
	disabled?: boolean;
	busy?: boolean;
	error?: string | null;
	onChange: (portions: number | null) => void;
};

export function recipePortionSelectId(planId: number | "draft", recipeId: number): string {
	return `plan-${planId}-recipe-${recipeId}-portions`;
}

export default function RecipePortionControl({
	planId,
	recipeId,
	recipeTitle,
	portions,
	disabled = false,
	busy = false,
	error = null,
	onChange,
}: RecipePortionControlProps) {
	const selectId = recipePortionSelectId(planId ?? "draft", recipeId);
	const descriptionId = `${selectId}-hint`;
	const errorId = `${selectId}-error`;
	const override = portions !== null;
	const describedBy = [descriptionId, error ? errorId : null].filter(Boolean).join(" ");
	const locked = disabled || busy;

	return (
		<div
			className={`flex w-full min-w-0 flex-wrap items-center gap-x-2 gap-y-1 sm:w-auto ${
				override ? "rounded-md bg-accent/10 px-2 py-1 ring-1 ring-inset ring-accent/50" : ""
			}`}
			data-portion-override={override ? "true" : "false"}
		>
			<label htmlFor={selectId} className="text-xs font-medium text-muted">
				Portions
				<span className="sr-only"> for {recipeTitle}</span>
			</label>
			<Select
				id={selectId}
				value={override ? String(portions) : ""}
				disabled={locked}
				aria-invalid={error ? true : undefined}
				aria-describedby={describedBy}
				aria-busy={busy || undefined}
				onChange={(event) => {
					const raw = event.target.value;
					if (raw === "") {
						onChange(null);
						return;
					}
					const parsed = Number(raw);
					if (Number.isInteger(parsed)) onChange(parsed);
				}}
				className="h-11 w-full min-w-[11.5rem] flex-1 py-1.5 sm:w-auto sm:flex-none"
			>
				<option value="">Use overall setting</option>
				{PLAN_ITEM_PORTION_OPTIONS.map((option) => (
					<option key={option} value={option}>
						{option}
					</option>
				))}
			</Select>
			{override && (
				<Button
					type="button"
					variant="ghost"
					size="sm"
					className="min-h-11 min-w-11 touch-manipulation"
					disabled={locked}
					onClick={() => onChange(null)}
					aria-label={`Reset portions for ${recipeTitle} to the overall setting`}
				>
					Reset
				</Button>
			)}
			{override && <Badge variant="accent">Override</Badge>}
			<p id={descriptionId} className="sr-only">
				{override
					? "Custom portion count. This recipe does not use the overall setting."
					: "Uses the overall portion setting."}
			</p>
			<span className="sr-only" role="status">
				{busy ? `Saving portions for ${recipeTitle}` : ""}
			</span>
			{error && (
				<p
					id={errorId}
					role="alert"
					className="w-full text-xs text-red-600 dark:text-red-400"
				>
					{error}
				</p>
			)}
		</div>
	);
}
