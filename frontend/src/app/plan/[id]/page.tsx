import { cookies } from "next/headers";
import { ApiError, getPlan } from "@/lib/api";
import { notFound, redirect } from "next/navigation";
import { PageContainer } from "@/app/components/ui";
import PlanDetail from "./PlanDetail";

export default async function PlanDetailPage({
	params,
}: {
	params: Promise<{ id: string }>;
}) {
	const { id } = await params;
	const nextPath = `/plan/${id}`;
	const cookieStore = await cookies();
	if (!cookieStore.get("dd_session")) {
		redirect(`/login?next=${encodeURIComponent(nextPath)}`);
	}

	let plan;
	try {
		plan = await getPlan(id);
	} catch (error) {
		if (error instanceof ApiError) {
			if (error.status === 401) {
				redirect(`/login?next=${encodeURIComponent(nextPath)}`);
			}
			if (error.status === 404) notFound();
			if (error.status === 403) {
				return (
					<PageContainer className="max-w-3xl">
						<h1 className="mb-3 text-3xl text-ink">Plan unavailable</h1>
						<p className="text-muted">
							You do not have permission to view this plan.
						</p>
					</PageContainer>
				);
			}
		}

		const message = error instanceof Error ? error.message : "Failed to load plan.";
		return (
			<PageContainer className="max-w-3xl">
				<h1 className="mb-3 text-3xl text-ink">Could not load plan</h1>
				<p className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-600 dark:border-red-900/50 dark:bg-red-900/30 dark:text-red-400">
					{message}
				</p>
			</PageContainer>
		);
	}

	return (
		<PageContainer className="max-w-3xl">
			<PlanDetail initialPlan={plan} />
		</PageContainer>
	);
}
