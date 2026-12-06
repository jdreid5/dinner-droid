import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import PlanBuilder from "./PlanBuilder";
import { PlanDraftProvider } from "@/app/context/PlanDraftContext";
import * as api from "@/lib/api";
import type { Plan } from "@/app/types/recipe";

const { push } = vi.hoisted(() => ({ push: vi.fn() }));

vi.mock("next/navigation", () => ({
	useRouter: () => ({ push, refresh: vi.fn() }),
}));

vi.mock("@/lib/api", async (importOriginal) => {
	const actual = await importOriginal<typeof import("@/lib/api")>();
	return {
		...actual,
		createPlan: vi.fn(),
	};
});

const createdPlan = {
	id: 9,
	startsOn: "2026-12-06T00:00:00.000Z",
	notes: null,
	createdAt: "2026-12-06T00:00:00.000Z",
	items: [],
} as Plan;

function renderBuilder() {
	return render(
		<PlanDraftProvider>
			<PlanBuilder />
		</PlanDraftProvider>,
	);
}

describe("PlanBuilder per-recipe portions", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		window.localStorage.clear();
		vi.mocked(api.createPlan).mockResolvedValue(createdPlan);
		vi.stubGlobal(
			"fetch",
			vi.fn().mockResolvedValue({
				ok: true,
				json: async () => [
					{ id: 11, title: "Stew", imageUrl: null, cookMinutes: 20, servings: 4 },
					{ id: 12, title: "Soup", imageUrl: null, cookMinutes: 15, servings: 2 },
				],
			}),
		);
	});

	it("sends collected portions in recipe order and omits them when every recipe uses the overall setting", async () => {
		const user = userEvent.setup();
		renderBuilder();

		await user.click(await screen.findByRole("button", { name: /Stew/ }));
		await user.click(screen.getByRole("button", { name: /Soup/ }));
		expect(screen.getByLabelText("Portions for Stew")).toHaveValue("");
		expect(screen.getByLabelText("Portions for Soup")).toHaveValue("");

		await user.selectOptions(screen.getByLabelText("Portions for Stew"), "6");
		expect(screen.getByLabelText("Portions for Stew").closest("[data-portion-override]")).toHaveAttribute(
			"data-portion-override",
			"true",
		);

		await user.click(screen.getByRole("button", { name: "Create Plan" }));

		await waitFor(() =>
			expect(api.createPlan).toHaveBeenCalledWith([11, 12], undefined, [6, null]),
		);
		expect(push).toHaveBeenCalledWith("/plan/9");
	});

	it("omits the portions array when the only override is reset before create", async () => {
		const user = userEvent.setup();
		renderBuilder();

		await user.click(await screen.findByRole("button", { name: /Stew/ }));
		await user.selectOptions(screen.getByLabelText("Portions for Stew"), "4");
		await user.click(screen.getByRole("button", { name: "Reset portions for Stew to the overall setting" }));
		await user.click(screen.getByRole("button", { name: "Create Plan" }));

		await waitFor(() => expect(api.createPlan).toHaveBeenCalledWith([11], undefined, undefined));
	});

	it("restores valid draft portions and ignores invalid stored values", async () => {
		window.localStorage.setItem(
			"dd_plan_draft",
			JSON.stringify({
				recipes: [
					{ id: 11, title: "Stew", imageUrl: null, cookMinutes: 20, portions: 5 },
					{ id: 12, title: "Soup", imageUrl: null, cookMinutes: 15, portions: 99 },
					{ id: 13, title: "Salad", imageUrl: null, cookMinutes: null, portions: "4" },
				],
				notes: "Weeknight",
				updatedAt: "2026-12-06T00:00:00.000Z",
			}),
		);
		const user = userEvent.setup();
		const first = renderBuilder();

		expect(screen.getByLabelText("Portions for Stew")).toHaveValue("5");
		expect(screen.getByLabelText("Portions for Soup")).toHaveValue("");
		expect(screen.getByLabelText("Portions for Salad")).toHaveValue("");

		await user.selectOptions(screen.getByLabelText("Portions for Soup"), "2");
		first.unmount();
		renderBuilder();

		expect(screen.getByLabelText("Portions for Stew")).toHaveValue("5");
		expect(screen.getByLabelText("Portions for Soup")).toHaveValue("2");
		expect(screen.getByLabelText("Portions for Salad")).toHaveValue("");

		await user.click(screen.getByRole("button", { name: "Create Plan" }));
		await waitFor(() =>
			expect(api.createPlan).toHaveBeenCalledWith([11, 12, 13], "Weeknight", [5, 2, null]),
		);
	});
});
