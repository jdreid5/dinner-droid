import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRef, useState } from "react";
import PlanRecipePicker from "./PlanRecipePicker";
import * as api from "@/lib/api";
import type { Recipe } from "@/app/types/recipe";

vi.mock("@/lib/api", async (importOriginal) => {
	const actual = await importOriginal<typeof import("@/lib/api")>();
	return {
		...actual,
		getRecipes: vi.fn(),
		getSearchedRecipes: vi.fn(),
	};
});

const salad: Recipe = { id: 13, title: "Salad", imageUrl: null, cookMinutes: 10 };
const stew: Recipe = { id: 11, title: "Stew", imageUrl: null, cookMinutes: 30 };

function Harness() {
	const openerRef = useRef<HTMLButtonElement>(null);
	const [open, setOpen] = useState(false);
	return (
		<>
			<button ref={openerRef} type="button" onClick={() => setOpen(true)}>
				Open picker
			</button>
			{open && (
				<PlanRecipePicker
					title="Add a recipe"
					excludedRecipeIds={[]}
					returnFocusRef={openerRef}
					onPick={() => setOpen(false)}
					onClose={() => setOpen(false)}
				/>
			)}
		</>
	);
}

describe("PlanRecipePicker", () => {
	beforeEach(() => {
		vi.resetAllMocks();
		vi.mocked(api.getRecipes).mockResolvedValue([salad, stew]);
	});

	it("ignores a stale search reply so older results cannot replace newer ones", async () => {
		const user = userEvent.setup();
		let resolveSlow: ((value: Recipe[]) => void) | undefined;
		vi.mocked(api.getSearchedRecipes).mockImplementation((query: string) => {
			if (query === "sa") {
				return new Promise((resolve) => {
					resolveSlow = resolve;
				});
			}
			return Promise.resolve([stew]);
		});
		render(<Harness />);
		await user.click(screen.getByRole("button", { name: "Open picker" }));
		await screen.findByRole("button", { name: /Salad/ });

		await user.type(screen.getByLabelText("Search recipes"), "sa");
		await waitFor(() => expect(api.getSearchedRecipes).toHaveBeenCalledWith("sa"));
		await user.clear(screen.getByLabelText("Search recipes"));
		await user.type(screen.getByLabelText("Search recipes"), "st");
		expect(await screen.findByRole("button", { name: /Stew/ })).toBeInTheDocument();

		resolveSlow?.([salad]);
		await waitFor(() => expect(screen.getByRole("button", { name: /Stew/ })).toBeInTheDocument());
		expect(screen.queryByRole("button", { name: /Salad/ })).not.toBeInTheDocument();
	});

	it("keeps Tab inside the picker and returns focus to the opener", async () => {
		const user = userEvent.setup();
		render(<Harness />);
		const opener = screen.getByRole("button", { name: "Open picker" });
		await user.click(opener);
		const dialog = await screen.findByRole("dialog", { name: "Add a recipe" });
		await screen.findByRole("button", { name: /Salad/ });

		const close = screen.getByRole("button", { name: "Close" });
		close.focus();
		await user.tab({ shift: true });
		expect(dialog.contains(document.activeElement)).toBe(true);

		await user.keyboard("{Escape}");
		expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
		expect(opener).toHaveFocus();
	});
});
