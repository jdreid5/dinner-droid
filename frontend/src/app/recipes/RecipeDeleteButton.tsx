"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/app/components/ui";
import { ApiError, deleteRecipe, getUserFacingErrorMessage } from "@/lib/api";

type AffectedPlan = { id: number; name: string };

function plansFromDeleteError(error: unknown): AffectedPlan[] | null {
	if (!(error instanceof ApiError) || error.status !== 409) return null;
	try {
		const body = JSON.parse(error.body) as { plans?: unknown };
		if (!Array.isArray(body.plans)) return null;
		return body.plans.flatMap((plan) => {
			if (!plan || typeof plan !== "object") return [];
			const row = plan as { id?: unknown; name?: unknown };
			if (typeof row.id !== "number" || typeof row.name !== "string") return [];
			return [{ id: row.id, name: row.name }];
		});
	} catch {
		return null;
	}
}

export default function RecipeDeleteButton({ recipeId }: { recipeId: number }) {
	const router = useRouter();
	const [plans, setPlans] = useState<AffectedPlan[] | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);

	async function remove(confirm: boolean) {
		setBusy(true);
		setError(null);
		try {
			await deleteRecipe(recipeId, confirm);
			router.push("/recipes");
			router.refresh();
		} catch (err) {
			const listed = plansFromDeleteError(err);
			if (listed) {
				setPlans(listed);
				return;
			}
			setError(getUserFacingErrorMessage(err, "Could not delete recipe"));
		} finally {
			setBusy(false);
		}
	}

	return (
		<div className="flex flex-col gap-2">
			{plans === null && (
				<Button
					type="button"
					variant="danger"
					size="sm"
					disabled={busy}
					onClick={() => void remove(false)}
				>
					Delete recipe
				</Button>
			)}
			{plans !== null && (
				<div
					role="alertdialog"
					aria-modal="true"
					aria-labelledby="delete-recipe-title"
					aria-describedby="delete-recipe-body"
					className="max-w-md rounded-xl border border-red-300 bg-red-50 p-4 dark:border-red-900/50 dark:bg-red-950/40"
				>
					<h2 id="delete-recipe-title" className="text-base font-semibold text-ink">
						This recipe is in your plans
					</h2>
					<p id="delete-recipe-body" className="mt-1 text-sm text-ink">
						Deleting it also removes it from these plans.
					</p>
					{plans.length > 0 ? (
						<ul className="mt-3 list-disc pl-5 text-sm text-ink">
							{plans.map((plan) => (
								<li key={plan.id}>{plan.name}</li>
							))}
						</ul>
					) : (
						<p className="mt-3 text-sm text-ink">The recipe is still used by a plan.</p>
					)}
					<div className="mt-4 flex flex-wrap gap-2">
						<Button
							type="button"
							variant="danger"
							size="sm"
							disabled={busy}
							onClick={() => void remove(true)}
						>
							Delete recipe anyway
						</Button>
						<Button
							type="button"
							variant="outline"
							size="sm"
							disabled={busy}
							onClick={() => setPlans(null)}
						>
							Keep recipe
						</Button>
					</div>
				</div>
			)}
			{error && (
				<p role="alert" className="text-sm text-red-600 dark:text-red-400">
					{error}
				</p>
			)}
		</div>
	);
}
