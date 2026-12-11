import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import AccountSettings from "./AccountSettings";
import { PlanDraftProvider } from "@/app/context/PlanDraftContext";
import { ApiError } from "@/lib/api";
import { PLAN_DRAFT_STORAGE_KEY } from "@/lib/planDraftStorage";
import { RETAILER_STORAGE_KEY } from "@/lib/retailer";
import {
	GUIDED_PROGRESS_PREFIX,
	readGuidedProgressRaw,
	resetGuidedProgressCache,
	writeGuidedProgress,
} from "@/lib/guidedShopping";

const { push, refresh, replace, clearLocalUser, mockDeleteAccount, auth } = vi.hoisted(() => ({
	push: vi.fn(),
	refresh: vi.fn(),
	replace: vi.fn(),
	clearLocalUser: vi.fn(),
	mockDeleteAccount: vi.fn(),
	auth: {
		user: { id: 1, email: "delete-me@example.com", name: null } as {
			id: number;
			email: string;
			name: string | null;
		} | null,
		loading: false,
	},
}));

vi.mock("next/navigation", () => ({
	useRouter: () => ({ push, refresh, replace }),
}));

vi.mock("@/app/context/AuthContext", () => ({
	useAuth: () => ({
		user: auth.user,
		loading: auth.loading,
		login: vi.fn(),
		signup: vi.fn(),
		logout: vi.fn(),
		clearLocalUser,
	}),
}));

vi.mock("@/lib/api", async (importOriginal) => {
	const actual = await importOriginal<typeof import("@/lib/api")>();
	return {
		...actual,
		deleteAccount: mockDeleteAccount,
	};
});

function renderSettings() {
	return render(
		<PlanDraftProvider>
			<AccountSettings />
		</PlanDraftProvider>,
	);
}

async function openDialog(user: ReturnType<typeof userEvent.setup>) {
	await user.click(screen.getByRole("button", { name: "Delete account" }));
	return screen.findByRole("dialog", { name: "Delete your account?" });
}

describe("AccountSettings", () => {
	beforeEach(() => {
		auth.user = { id: 1, email: "delete-me@example.com", name: null };
		auth.loading = false;
		mockDeleteAccount.mockReset();
		push.mockReset();
		refresh.mockReset();
		replace.mockReset();
		clearLocalUser.mockReset();
		window.localStorage.clear();
		resetGuidedProgressCache();
	});

	afterEach(() => {
		cleanup();
		window.localStorage.clear();
		resetGuidedProgressCache();
	});

	it("shows the signed-in account and the permanent-deletion warning", () => {
		renderSettings();

		expect(screen.getByRole("heading", { name: "Account" })).toBeInTheDocument();
		expect(screen.getByText("Signed in as delete-me@example.com")).toBeInTheDocument();
		expect(
			screen.getByText("Delete your account and everything stored with it. This cannot be undone."),
		).toBeInTheDocument();
		expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
	});

	it("keeps permanent deletion disabled until DELETE is typed exactly", async () => {
		const user = userEvent.setup();
		renderSettings();
		await openDialog(user);

		expect(screen.getByText("This permanently deletes your Dinner Droid account. This cannot be undone.")).toBeInTheDocument();
		for (const item of [
			"Your sign-in and sessions",
			"Meal plans and the items in them",
			"Recipes you created, including their steps and ingredient lists",
			"Favourites",
			"Saved supermarket product choices",
			"Shopping-list progress stored in this browser",
		]) {
			expect(screen.getByText(item)).toBeInTheDocument();
		}

		const confirm = screen.getByRole("button", { name: "Delete account permanently" });
		expect(confirm).toBeDisabled();

		const input = screen.getByLabelText("Type DELETE to confirm");
		await waitFor(() => expect(input).toHaveFocus());

		await user.type(input, "delete");
		expect(confirm).toBeDisabled();
		await user.clear(input);
		await user.type(input, "DELETE ");
		expect(confirm).toBeDisabled();
		expect(mockDeleteAccount).not.toHaveBeenCalled();
	});

	it("closes the dialog on cancel and escape without deleting the account", async () => {
		const user = userEvent.setup();
		renderSettings();
		await openDialog(user);
		await user.type(screen.getByLabelText("Type DELETE to confirm"), "DEL");
		await user.click(screen.getByRole("button", { name: "Cancel" }));

		expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
		expect(mockDeleteAccount).not.toHaveBeenCalled();

		await openDialog(user);
		expect(screen.getByLabelText("Type DELETE to confirm")).toHaveValue("");
		await user.keyboard("{Escape}");
		expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
	});

	it("closes the dialog from the backdrop", async () => {
		const user = userEvent.setup();
		renderSettings();
		await openDialog(user);
		await user.click(screen.getByRole("button", { name: "Dismiss delete account dialog" }));
		expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
		expect(mockDeleteAccount).not.toHaveBeenCalled();
	});

	it("deletes the account, clears local meal data, signs out, and goes home", async () => {
		const user = userEvent.setup();
		window.localStorage.setItem(
			PLAN_DRAFT_STORAGE_KEY,
			JSON.stringify({
				recipes: [{ id: 4, title: "Soup", imageUrl: null, cookMinutes: 10 }],
				notes: "Tuesday",
				updatedAt: "2026-06-01T00:00:00.000Z",
			}),
		);
		window.localStorage.setItem("theme", "dark");
		window.localStorage.setItem(RETAILER_STORAGE_KEY, "tesco");
		writeGuidedProgress(9, {
			done: ["onions|"],
			skipped: [],
			cursorKey: "onions|",
			phase: "shop",
		});

		let resolveDelete: (value: { ok: true }) => void = () => {};
		mockDeleteAccount.mockReturnValue(
			new Promise((resolve) => {
				resolveDelete = resolve;
			}),
		);

		renderSettings();
		await openDialog(user);
		await user.type(screen.getByLabelText("Type DELETE to confirm"), "DELETE");
		await user.click(screen.getByRole("button", { name: "Delete account permanently" }));

		expect(await screen.findByRole("button", { name: "Deleting account…" })).toBeDisabled();
		expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();

		resolveDelete({ ok: true });

		expect(await screen.findByRole("status")).toHaveTextContent(
			"Your account has been deleted. Taking you home…",
		);
		expect(mockDeleteAccount).toHaveBeenCalledTimes(1);
		expect(clearLocalUser).toHaveBeenCalledTimes(1);
		expect(push).toHaveBeenCalledTimes(1);
		expect(push).toHaveBeenCalledWith("/");
		expect(refresh).toHaveBeenCalledTimes(1);
		expect(replace).not.toHaveBeenCalled();
		expect(window.localStorage.getItem(PLAN_DRAFT_STORAGE_KEY)).toBeNull();
		expect(window.localStorage.getItem(`${GUIDED_PROGRESS_PREFIX}9`)).toBeNull();
		expect(readGuidedProgressRaw(9)).toBe("");
		expect(window.localStorage.getItem("theme")).toBe("dark");
		expect(window.localStorage.getItem(RETAILER_STORAGE_KEY)).toBe("tesco");
	});

	it("shows a server error and stays on the dialog", async () => {
		const user = userEvent.setup();
		mockDeleteAccount.mockRejectedValue(
			new ApiError(
				"Something went wrong on our end. Please try again later.",
				500,
				"Internal Server Error",
				"{}",
			),
		);

		renderSettings();
		await openDialog(user);
		await user.type(screen.getByLabelText("Type DELETE to confirm"), "DELETE{Enter}");

		expect(
			await screen.findByRole("alert"),
		).toHaveTextContent("Something went wrong on our end. Please try again later.");
		expect(screen.getByRole("dialog", { name: "Delete your account?" })).toBeInTheDocument();
		expect(push).not.toHaveBeenCalled();
		expect(clearLocalUser).not.toHaveBeenCalled();
		expect(screen.queryByRole("status")).not.toBeInTheDocument();
	});

	it("shows an unexpected failure without leaving the page", async () => {
		const user = userEvent.setup();
		mockDeleteAccount.mockRejectedValue(new Error("Network connection failed"));

		renderSettings();
		await openDialog(user);
		const input = screen.getByLabelText("Type DELETE to confirm");
		await user.type(input, "DELETE");
		await user.click(screen.getByRole("button", { name: "Delete account permanently" }));

		expect(await screen.findByRole("alert")).toHaveTextContent("Network connection failed");
		expect(screen.getByRole("dialog")).toBeInTheDocument();
		expect(push).not.toHaveBeenCalled();
		expect(replace).not.toHaveBeenCalled();
		expect(clearLocalUser).not.toHaveBeenCalled();
	});

	it("redirects signed-out visitors to log in", async () => {
		auth.user = null;
		renderSettings();

		expect(screen.getByText("Redirecting to log in…")).toBeInTheDocument();
		await waitFor(() => {
			expect(replace).toHaveBeenCalledWith("/login?next=%2Faccount");
		});
		expect(screen.queryByRole("button", { name: "Delete account" })).not.toBeInTheDocument();
		expect(push).not.toHaveBeenCalled();
	});

	it("does not redirect while the session is still loading", () => {
		auth.user = null;
		auth.loading = true;
		renderSettings();

		expect(screen.getByText("Loading account…")).toBeInTheDocument();
		expect(replace).not.toHaveBeenCalled();
		expect(push).not.toHaveBeenCalled();
	});
});
