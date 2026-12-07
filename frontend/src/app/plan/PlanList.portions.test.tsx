import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import PlanList from "./PlanList";
import { ApiError } from "@/lib/api";
import * as api from "@/lib/api";
import type { Plan } from "@/app/types/recipe";

vi.mock("next/navigation", () => ({
	useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

vi.mock("@/lib/api", async (importOriginal) => {
	const actual = await importOriginal<typeof import("@/lib/api")>();
	return {
		...actual,
		updatePlanItemPortions: vi.fn(),
		deletePlan: vi.fn(),
	};
});

const plan: Plan = {
	id: 5,
	startsOn: "2026-12-06T00:00:00.000Z",
	notes: "Busy week",
	createdAt: "2026-12-01T00:00:00.000Z",
	items: [
		{
			recipeId: 21,
			title: "Stew",
			imageUrl: null,
			cookMinutes: 25,
			dayIndex: 0,
			portions: null,
			servings: 2,
		},
		{
			recipeId: 22,
			title: "Salad",
			imageUrl: null,
			cookMinutes: 10,
			dayIndex: 1,
			portions: 3,
			servings: 2,
		},
	],
};

async function openPlan(user: ReturnType<typeof userEvent.setup>) {
	await user.click(screen.getByText("2 recipes"));
}

describe("PlanList portion overrides", () => {
	beforeEach(() => {
		vi.resetAllMocks();
		vi.mocked(api.updatePlanItemPortions).mockImplementation(async (_planId, recipeId, portions) => ({
			...plan.items.find((item) => item.recipeId === recipeId)!,
			portions,
		}));
	});

	it("keeps portion controls inside the collapsed plan until it is opened", async () => {
		const user = userEvent.setup();
		render(<PlanList plans={[plan]} />);

		const details = document.querySelector("details");
		expect(details?.open).toBe(false);
		expect(details?.querySelector("#plan-5-recipe-21-portions")).not.toBeNull();

		await openPlan(user);

		expect(details?.open).toBe(true);
		expect(screen.getByLabelText("Portions for Stew")).toHaveValue("");
		expect(screen.getByLabelText("Portions for Salad")).toHaveValue("3");
		expect(screen.getByText("Override")).toBeInTheDocument();
		expect(screen.getAllByText("Serves 2")).toHaveLength(2);
	});

	it("saves a per-recipe override from the plan list", async () => {
		const user = userEvent.setup();
		render(<PlanList plans={[plan]} />);
		await openPlan(user);

		await user.selectOptions(screen.getByLabelText("Portions for Stew"), "20");

		await waitFor(() => expect(api.updatePlanItemPortions).toHaveBeenCalledWith(5, 21, 20));
		expect(screen.getByLabelText("Portions for Stew")).toHaveValue("20");
		expect(screen.getAllByText("Override")).toHaveLength(2);
	});

	it("rolls the plan list control back when the update fails", async () => {
		vi.mocked(api.updatePlanItemPortions).mockRejectedValue(
			new ApiError("portions must be an integer from 1 to 20, or null", 400, "Bad Request", "{}"),
		);
		const user = userEvent.setup();
		render(<PlanList plans={[plan]} />);
		await openPlan(user);

		await user.selectOptions(screen.getByLabelText("Portions for Salad"), "");

		await waitFor(() => expect(screen.getByLabelText("Portions for Salad")).toHaveValue("3"));
		expect(screen.getByRole("alert")).toHaveTextContent(
			"portions must be an integer from 1 to 20, or null",
		);
	});
});
