import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import PlanItems from "./PlanItems";
import type { PlanItemSummary, RecipeNutrition } from "@/app/types/recipe";

vi.mock("@/lib/api", async (importOriginal) => {
	const actual = await importOriginal<typeof import("@/lib/api")>();
	return {
		...actual,
		updatePlanItemPortions: vi.fn(),
	};
});

function item(
	overrides: Partial<PlanItemSummary> & Pick<PlanItemSummary, "recipeId" | "title">,
): PlanItemSummary {
	return {
		imageUrl: null,
		cookMinutes: null,
		dayIndex: null,
		portions: null,
		servings: null,
		...overrides,
	};
}

const empty: RecipeNutrition = {
	calories: null,
	protein: null,
	carbohydrate: null,
	fat: null,
	fibre: null,
	salt: null,
};

describe("plan nutrition", () => {
	it("shows Not set and excludes recipes without nutrition from the total", () => {
		render(
			<PlanItems
				planId={3}
				items={[
					item({
						recipeId: 1,
						title: "Stew",
						portions: null,
						nutrition: empty,
					}),
					item({
						recipeId: 2,
						title: "Soup",
						portions: 8,
						nutrition: { ...empty, calories: 100, protein: 10 },
					}),
				]}
			/>,
		);

		expect(screen.getAllByText("Not set").length).toBeGreaterThan(0);
		expect(screen.getByText("100 kcal")).toBeInTheDocument();
		expect(screen.getByText("800 kcal")).toBeInTheDocument();
		expect(screen.getByText("80 g")).toBeInTheDocument();
		expect(screen.getByText("excludes 1 recipe without nutrition")).toBeInTheDocument();
		expect(
			screen.getByText("Nutrients left blank on an included recipe are left out of these totals."),
		).toBeInTheDocument();
	});

	it("does not show a nutrition total when items have no nutrition payload", () => {
		render(
			<PlanItems
				planId={3}
				items={[item({ recipeId: 1, title: "Stew" })]}
			/>,
		);

		expect(screen.queryByRole("region", { name: "Plan nutrition" })).not.toBeInTheDocument();
		expect(screen.queryByText("Not set")).not.toBeInTheDocument();
		expect(screen.queryByText(/without nutrition/)).not.toBeInTheDocument();
	});
});
