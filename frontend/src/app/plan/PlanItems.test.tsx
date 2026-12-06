import { describe, expect, it, vi, beforeEach } from "vitest";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import PlanItems from "./PlanItems";
import { ApiError } from "@/lib/api";
import * as api from "@/lib/api";
import type { PlanItemSummary } from "@/app/types/recipe";

vi.mock("@/lib/api", async (importOriginal) => {
	const actual = await importOriginal<typeof import("@/lib/api")>();
	return {
		...actual,
		updatePlanItemPortions: vi.fn(),
	};
});

const stew: PlanItemSummary = {
	recipeId: 11,
	title: "Stew",
	imageUrl: "https://example.com/stew.jpg",
	cookMinutes: 30,
	dayIndex: 0,
	portions: null,
	servings: 4,
};

const soup: PlanItemSummary = {
	recipeId: 12,
	title: "Soup",
	imageUrl: null,
	cookMinutes: null,
	dayIndex: 1,
	portions: 8,
	servings: null,
};

function saved(recipeId: number, portions: number | null, title: string): PlanItemSummary {
	const source = recipeId === soup.recipeId ? soup : stew;
	return { ...source, recipeId, title, portions };
}

function stewSelect() {
	return screen.getByLabelText("Portions for Stew");
}

function soupSelect() {
	return screen.getByLabelText("Portions for Soup");
}

describe("PlanItems portion overrides", () => {
	beforeEach(() => {
		vi.resetAllMocks();
		vi.mocked(api.updatePlanItemPortions).mockImplementation(async (_planId, recipeId, portions) =>
			saved(recipeId, portions, recipeId === soup.recipeId ? "Soup" : "Stew"),
		);
	});

	it("defaults to the overall setting and marks an existing override", () => {
		render(<PlanItems planId={3} items={[stew, soup]} />);

		expect(stewSelect()).toHaveValue("");
		expect(stewSelect()).toHaveClass("h-11");
		expect(within(stewSelect()).getByRole("option", { name: "Use overall setting" })).toBeInTheDocument();
		expect(within(stewSelect()).getByRole("option", { name: "1" })).toBeInTheDocument();
		expect(within(stewSelect()).getByRole("option", { name: "20" })).toBeInTheDocument();
		expect(within(stewSelect()).queryByRole("option", { name: "0" })).not.toBeInTheDocument();
		expect(within(stewSelect()).queryByRole("option", { name: "21" })).not.toBeInTheDocument();
		expect(screen.getByText("Serves 4")).toBeInTheDocument();
		expect(screen.queryByText("Serves null")).not.toBeInTheDocument();
		expect(soupSelect()).toHaveValue("8");
		expect(screen.getAllByText("Override")).toHaveLength(1);
		expect(screen.getByRole("img", { name: "Stew" })).toBeInTheDocument();

		const stewRow = screen.getByRole("link", { name: "Stew" }).closest("li");
		const soupRow = screen.getByRole("link", { name: "Soup" }).closest("li");
		expect(stewRow).toHaveAttribute("data-portion-override", "false");
		expect(soupRow).toHaveAttribute("data-portion-override", "true");
		expect(soupRow).toHaveClass("border-accent");
	});

	it("is keyboard focusable and saves an override optimistically", async () => {
		let resolveSave: (value: PlanItemSummary) => void = () => {};
		vi.mocked(api.updatePlanItemPortions).mockImplementation(
			(_planId, recipeId, portions) =>
				new Promise((resolve) => {
					resolveSave = () => resolve(saved(recipeId, portions, "Stew"));
				}),
		);
		const user = userEvent.setup();
		render(<PlanItems planId={3} items={[stew, soup]} />);

		stewSelect().focus();
		expect(stewSelect()).toHaveFocus();
		await user.selectOptions(stewSelect(), "6");

		expect(stewSelect()).toHaveValue("6");
		expect(stewSelect()).toBeDisabled();
		expect(screen.getByText("Saving portions for Stew")).toBeInTheDocument();
		expect(screen.getAllByText("Override")).toHaveLength(2);
		expect(api.updatePlanItemPortions).toHaveBeenCalledWith(3, 11, 6);

		await act(async () => {
			resolveSave(saved(11, 6, "Stew"));
		});
		await waitFor(() => expect(stewSelect()).toBeEnabled());
		expect(stewSelect()).toHaveValue("6");
		expect(screen.queryByRole("alert")).not.toBeInTheDocument();
	});

	it("clears an override with the reset control and with the overall option", async () => {
		const user = userEvent.setup();
		render(<PlanItems planId={3} items={[stew, soup]} />);

		await user.click(screen.getByRole("button", { name: "Reset portions for Soup to the overall setting" }));
		await waitFor(() => expect(soupSelect()).toHaveValue(""));
		expect(api.updatePlanItemPortions).toHaveBeenCalledWith(3, 12, null);
		expect(screen.queryByText("Override")).not.toBeInTheDocument();

		await user.selectOptions(stewSelect(), "1");
		await waitFor(() => expect(stewSelect()).toBeEnabled());
		await user.selectOptions(stewSelect(), "");
		await waitFor(() => expect(api.updatePlanItemPortions).toHaveBeenCalledWith(3, 11, null));
		expect(stewSelect()).toHaveValue("");
	});

	it("does not send the same portion value twice", async () => {
		const user = userEvent.setup();
		render(<PlanItems planId={3} items={[soup]} />);

		await user.selectOptions(soupSelect(), "8");
		expect(api.updatePlanItemPortions).not.toHaveBeenCalled();
	});

	it("rolls back a new override when the API rejects it", async () => {
		let rejectSave: (error: unknown) => void = () => {};
		vi.mocked(api.updatePlanItemPortions).mockImplementation(
			() =>
				new Promise((_, reject) => {
					rejectSave = reject;
				}),
		);
		const user = userEvent.setup();
		render(<PlanItems planId={3} items={[stew, soup]} />);

		await user.selectOptions(stewSelect(), "6");
		expect(stewSelect()).toHaveValue("6");

		await act(async () => {
			rejectSave(
				new ApiError(
					"portions must be an integer from 1 to 20, or null",
					400,
					"Bad Request",
					"{}",
				),
			);
		});

		await waitFor(() => expect(stewSelect()).toHaveValue(""));
		expect(stewSelect()).toBeEnabled();
		expect(stewSelect()).toHaveAttribute("aria-invalid", "true");
		expect(screen.getByRole("alert")).toHaveTextContent(
			"portions must be an integer from 1 to 20, or null",
		);
		expect(screen.getByRole("link", { name: "Stew" }).closest("li")).toHaveAttribute(
			"data-portion-override",
			"false",
		);
		expect(soupSelect()).toHaveValue("8");
		expect(screen.getAllByText("Override")).toHaveLength(1);
	});

	it("rolls back a cleared override and leaves the other recipe alone", async () => {
		vi.mocked(api.updatePlanItemPortions).mockRejectedValue(new Error("Network down"));
		const user = userEvent.setup();
		render(<PlanItems planId={3} items={[stew, soup]} />);

		await user.click(screen.getByRole("button", { name: "Reset portions for Soup to the overall setting" }));

		await waitFor(() => expect(soupSelect()).toHaveValue("8"));
		expect(screen.getByRole("alert")).toHaveTextContent("Network down");
		expect(screen.getByRole("link", { name: "Soup" }).closest("li")).toHaveAttribute(
			"data-portion-override",
			"true",
		);
		expect(stewSelect()).toHaveValue("");
		expect(api.updatePlanItemPortions).toHaveBeenCalledTimes(1);
	});

	it("uses a generic message when the failure has no readable text", async () => {
		vi.mocked(api.updatePlanItemPortions).mockRejectedValue({ status: 500 });
		const user = userEvent.setup();
		render(<PlanItems planId={3} items={[stew]} />);

		await user.selectOptions(stewSelect(), "4");

		await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Could not update portions"));
		expect(stewSelect()).toHaveValue("");
	});
});
