import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import SignupPage from "./page";

const mockSignup = vi.fn();

vi.mock("@/app/context/AuthContext", () => ({
	useAuth: () => ({
		user: null,
		loading: false,
		login: vi.fn(),
		signup: mockSignup,
		logout: vi.fn(),
	}),
}));

describe("SignupPage", () => {
	afterEach(() => {
		cleanup();
		mockSignup.mockReset();
		window.history.replaceState({}, "", "/signup");
	});

	it("shows a neutral confirmation message and login link after signup", async () => {
		const user = userEvent.setup();
		mockSignup.mockResolvedValue({
			ok: true,
			message:
				"If an account with that email did not already exist, it has been created. You can now log in.",
		});

		render(<SignupPage />);

		await user.type(screen.getByLabelText("Email"), "cook@example.com");
		await user.type(screen.getByLabelText(/^Password/i), "password123");
		await user.click(screen.getByRole("button", { name: "Sign Up" }));

		await waitFor(() => {
			expect(screen.getByRole("status")).toHaveTextContent(
				"If an account with that email did not already exist, it has been created. You can now log in.",
			);
		});

		const loginLink = screen.getByRole("link", { name: "Log In" });
		expect(loginLink).toHaveAttribute("href", "/login");
		expect(mockSignup).toHaveBeenCalledWith("cook@example.com", "password123", undefined);
	});

	it("preserves safe next query parameter on the login link", async () => {
		const user = userEvent.setup();
		window.history.replaceState({}, "", "/signup?next=%2Fplan%2Fnew");
		mockSignup.mockResolvedValue({ ok: true, message: "Account request received." });

		render(<SignupPage />);

		await user.type(screen.getByLabelText("Email"), "cook@example.com");
		await user.type(screen.getByLabelText(/^Password/i), "password123");
		await user.click(screen.getByRole("button", { name: "Sign Up" }));

		const loginLink = await screen.findByRole("link", { name: "Log In" });
		expect(loginLink).toHaveAttribute("href", "/login?next=%2Fplan%2Fnew");
	});

	it("ignores unsafe next query parameter on the login link", async () => {
		const user = userEvent.setup();
		window.history.replaceState({}, "", "/signup?next=//evil.example.com");
		mockSignup.mockResolvedValue({ ok: true, message: "Account request received." });

		render(<SignupPage />);

		await user.type(screen.getByLabelText("Email"), "cook@example.com");
		await user.type(screen.getByLabelText(/^Password/i), "password123");
		await user.click(screen.getByRole("button", { name: "Sign Up" }));

		const loginLink = await screen.findByRole("link", { name: "Log In" });
		expect(loginLink).toHaveAttribute("href", "/login");
	});

	it("does not forward a backslash next value that the URL parser would send off site", async () => {
		const user = userEvent.setup();
		window.history.replaceState({}, "", "/signup?next=%2F%5Cevil.example.com");
		mockSignup.mockResolvedValue({ ok: true, message: "Account request received." });

		render(<SignupPage />);

		await user.type(screen.getByLabelText("Email"), "cook@example.com");
		await user.type(screen.getByLabelText(/^Password/i), "password123");
		await user.click(screen.getByRole("button", { name: "Sign Up" }));

		const loginLink = await screen.findByRole("link", { name: "Log In" });
		expect(loginLink).toHaveAttribute("href", "/login");
	});

	it("displays error messages such as rate-limit errors", async () => {
		const user = userEvent.setup();
		mockSignup.mockRejectedValue(
			new Error("Too many signup attempts. Please try again later."),
		);

		render(<SignupPage />);

		await user.type(screen.getByLabelText("Email"), "cook@example.com");
		await user.type(screen.getByLabelText(/^Password/i), "password123");
		await user.click(screen.getByRole("button", { name: "Sign Up" }));

		expect(
			await screen.findByText("Too many signup attempts. Please try again later."),
		).toBeInTheDocument();
	});
});
