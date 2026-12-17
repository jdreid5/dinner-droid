import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import LoginPage from "./page";

const { push, refresh, login } = vi.hoisted(() => ({
	push: vi.fn(),
	refresh: vi.fn(),
	login: vi.fn(),
}));

vi.mock("next/navigation", () => ({
	useRouter: () => ({ push, refresh }),
}));

vi.mock("@/app/context/AuthContext", () => ({
	useAuth: () => ({
		user: null,
		loading: false,
		login,
		signup: vi.fn(),
		logout: vi.fn(),
	}),
}));

async function submitLogin() {
	const user = userEvent.setup();
	render(<LoginPage />);
	await user.type(screen.getByLabelText("Email"), "cook@example.com");
	await user.type(screen.getByLabelText("Password"), "password123");
	await user.click(screen.getByRole("button", { name: "Log In" }));
}

describe("LoginPage", () => {
	afterEach(() => {
		cleanup();
		push.mockReset();
		refresh.mockReset();
		login.mockReset();
		window.history.replaceState({}, "", "/login");
	});

	it("continues to a same-origin next path after login", async () => {
		window.history.replaceState({}, "", "/login?next=%2Fplan%2Fnew");
		login.mockResolvedValue(undefined);

		await submitLogin();

		expect(login).toHaveBeenCalledWith("cook@example.com", "password123");
		expect(push).toHaveBeenCalledWith("/plan/new");
		expect(refresh).toHaveBeenCalled();
	});

	it("stays on the home page when next is missing", async () => {
		login.mockResolvedValue(undefined);

		await submitLogin();

		expect(push).toHaveBeenCalledWith("/");
	});

	it("does not follow a protocol-relative next value", async () => {
		window.history.replaceState({}, "", "/login?next=//evil.example.com");
		login.mockResolvedValue(undefined);

		await submitLogin();

		expect(push).toHaveBeenCalledWith("/");
	});

	it("does not follow a backslash next value the URL parser would send off site", async () => {
		window.history.replaceState({}, "", "/login?next=%2F%5Cevil.example.com");
		login.mockResolvedValue(undefined);

		await submitLogin();

		expect(push).toHaveBeenCalledWith("/");
	});

	it("does not follow a next value whose control character becomes a second slash", async () => {
		window.history.replaceState({}, "", "/login?next=%2F%09%2Fevil.example.com");
		login.mockResolvedValue(undefined);

		await submitLogin();

		expect(push).toHaveBeenCalledWith("/");
	});

	it("shows the login error and does not navigate", async () => {
		login.mockRejectedValue(new Error("Invalid email or password"));

		await submitLogin();

		expect(await screen.findByText("Invalid email or password")).toBeInTheDocument();
		expect(push).not.toHaveBeenCalled();
	});
});
