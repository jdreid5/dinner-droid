import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import RecipeDeleteButton from "./RecipeDeleteButton";
import { ApiError } from "@/lib/api";
import * as api from "@/lib/api";

const { push, refresh } = vi.hoisted(() => ({
	push: vi.fn(),
	refresh: vi.fn(),
}));

vi.mock("next/navigation", () => ({
	useRouter: () => ({ push, refresh }),
}));

vi.mock("@/lib/api", async (importOriginal) => {
	const actual = await importOriginal<typeof import("@/lib/api")>();
	return {
		...actual,
		deleteRecipe: vi.fn(),
	};
});

describe("RecipeDeleteButton", () => {
	beforeEach(() => {
		push.mockReset();
		refresh.mockReset();
		vi.mocked(api.deleteRecipe).mockReset();
	});

	it("lists plan names and deletes only after confirmation", async () => {
		const user = userEvent.setup();
		vi.mocked(api.deleteRecipe)
			.mockRejectedValueOnce(
				new ApiError(
					"This recipe is in one or more of your plans. Confirm deletion to remove it from those plans and delete the recipe.",
					409,
					"Conflict",
					JSON.stringify({
						error: "This recipe is in one or more of your plans.",
						plans: [
							{ id: 1, name: "Busy week" },
							{ id: 2, name: "Plan starting 2026-12-01" },
						],
					}),
				),
			)
			.mockResolvedValueOnce({ ok: true });

		render(<RecipeDeleteButton recipeId={7} />);
		await user.click(screen.getByRole("button", { name: "Delete recipe" }));

		const dialog = await screen.findByRole("alertdialog");
		expect(dialog).toHaveTextContent("Busy week");
		expect(dialog).toHaveTextContent("Plan starting 2026-12-01");
		expect(api.deleteRecipe).toHaveBeenCalledWith(7, false);

		await user.click(screen.getByRole("button", { name: "Delete recipe anyway" }));
		expect(api.deleteRecipe).toHaveBeenLastCalledWith(7, true);
		expect(push).toHaveBeenCalledWith("/recipes");
	});

	it("keeps the recipe when confirmation is cancelled", async () => {
		const user = userEvent.setup();
		vi.mocked(api.deleteRecipe).mockRejectedValueOnce(
			new ApiError(
				"Confirm deletion",
				409,
				"Conflict",
				JSON.stringify({ plans: [{ id: 4, name: "Sunday lunch" }] }),
			),
		);

		render(<RecipeDeleteButton recipeId={7} />);
		await user.click(screen.getByRole("button", { name: "Delete recipe" }));
		expect(await screen.findByText("Sunday lunch")).toBeInTheDocument();
		await user.click(screen.getByRole("button", { name: "Keep recipe" }));

		expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
		expect(api.deleteRecipe).toHaveBeenCalledTimes(1);
		expect(push).not.toHaveBeenCalled();
	});
});
