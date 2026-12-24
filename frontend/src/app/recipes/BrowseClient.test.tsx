import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import BrowseClient from "./BrowseClient";
import {
	BrowseEndpointMissingError,
	BrowseSearchUnavailableError,
	getBrowseRecipes,
	getRecipes,
} from "@/lib/api";
import { resetBrowseNavigationForTests } from "@/lib/browseNavigation";
import { clearBrowseCache, readBrowseCache, writeBrowseCache } from "@/lib/browseCache";

const auth = vi.hoisted(() => ({
	user: { id: 1, email: "cook@example.com", name: "Cook" } as { id: number; email: string; name: string } | null,
	loading: false,
}));

const navigation = vi.hoisted(() => ({
	push: vi.fn(),
	replace: vi.fn(),
	params: new URLSearchParams(),
}));

vi.mock("@/app/context/AuthContext", () => ({
	useAuth: () => auth,
}));

vi.mock("next/navigation", () => ({
	useRouter: () => ({ push: navigation.push, replace: navigation.replace, back: vi.fn() }),
	usePathname: () => "/recipes",
	useSearchParams: () => navigation.params,
}));

vi.mock("./SearchBar", () => ({
	default: () => <div>Search</div>,
}));

vi.mock("./RecipeCard", () => ({
	default: ({ recipe, showBrowseNutrition, showProtein }: { recipe: { title: string; calories?: number | null; protein?: number | null }; showBrowseNutrition?: boolean; showProtein?: boolean }) => (
		<li>
			{recipe.title}
			{showBrowseNutrition && recipe.calories != null ? ` ${recipe.calories} kcal` : ""}
			{showBrowseNutrition && showProtein && recipe.protein != null ? ` ${Math.round(recipe.protein)} g protein` : ""}
		</li>
	),
}));

vi.mock("@/lib/api", async () => {
	const actual = await vi.importActual<typeof import("@/lib/api")>("@/lib/api");
	return {
		...actual,
		getBrowseRecipes: vi.fn(),
		getRecipes: vi.fn(),
		getSearchedRecipes: vi.fn(),
	};
});

function recipe(id: number, title: string) {
	return {
		id,
		title,
		imageUrl: null,
		cookMinutes: 20,
		calories: 520,
		protein: 31.4,
	};
}

describe("BrowseClient", () => {
	beforeEach(() => {
		auth.user = { id: 1, email: "cook@example.com", name: "Cook" };
		auth.loading = false;
		navigation.push.mockReset();
		navigation.replace.mockReset();
		navigation.params = new URLSearchParams();
		window.history.replaceState({}, "", "/recipes");
		resetBrowseNavigationForTests();
		clearBrowseCache();
		vi.mocked(getBrowseRecipes).mockReset();
		vi.mocked(getRecipes).mockReset();
	});

	afterEach(() => {
		cleanup();
	});

	it("asks visitors to sign in and hides browse controls", async () => {
		auth.user = null;
		navigation.params = new URLSearchParams("time=30&q=soup");
		vi.mocked(getBrowseRecipes).mockResolvedValue({
			items: [],
			total: 0,
			missingCount: 0,
			page: 1,
			pageSize: 24,
		});
		render(<BrowseClient />);
		expect(await screen.findByText("Sign in to see your recipes")).toBeInTheDocument();
		expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/login?next=%2Frecipes");
		expect(screen.queryByLabelText("Cook time")).not.toBeInTheDocument();
	});

	it("shows a retryable error when a visitor cannot reach the backend", async () => {
		auth.user = null;
		vi.mocked(getBrowseRecipes).mockRejectedValue(new Error("offline"));
		render(<BrowseClient />);
		expect(await screen.findByText("Couldn't load recipes")).toBeInTheDocument();
		expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
		expect(screen.queryByText("Sign in to see your recipes")).not.toBeInTheDocument();
	});

	it("shows the count, calories, and pages from the browse endpoint", async () => {
		vi.mocked(getBrowseRecipes).mockResolvedValue({
			items: [recipe(1, "Stew")],
			total: 60,
			missingCount: 0,
			page: 1,
			pageSize: 24,
		});
		render(<BrowseClient />);
		expect(await screen.findByText("60 recipes, showing 1 to 1")).toBeInTheDocument();
		expect(screen.getByText("Stew 520 kcal")).toBeInTheDocument();
		expect(screen.getByRole("link", { name: "Next" })).toHaveAttribute("href", "/recipes?page=2");
	});

	it("shows protein only while sorting by highest protein", async () => {
		navigation.params = new URLSearchParams("sort=protein");
		vi.mocked(getBrowseRecipes).mockResolvedValue({
			items: [recipe(1, "Stew")],
			total: 1,
			missingCount: 0,
			page: 1,
			pageSize: 24,
		});
		render(<BrowseClient />);
		expect(await screen.findByText("Stew 520 kcal 31 g protein")).toBeInTheDocument();
	});

	it("shows the missing-data line and filter empty state", async () => {
		navigation.params = new URLSearchParams("kcal=500");
		vi.mocked(getBrowseRecipes).mockResolvedValue({
			items: [],
			total: 0,
			missingCount: 3,
			page: 1,
			pageSize: 24,
		});
		render(<BrowseClient />);
		expect(await screen.findByText("No recipes match these filters")).toBeInTheDocument();
		expect(screen.getByText("3 more recipes have no calories set")).toBeInTheDocument();
		expect(screen.getAllByRole("button", { name: "Clear filters" }).length).toBeGreaterThan(0);
	});

	it("falls back to the old list when the new endpoint is missing", async () => {
		vi.mocked(getBrowseRecipes).mockRejectedValue(new BrowseEndpointMissingError());
		vi.mocked(getRecipes).mockResolvedValue([{ id: 4, title: "Legacy stew", cookMinutes: 15 }]);
		render(<BrowseClient />);
		expect(await screen.findByText("Legacy stew")).toBeInTheDocument();
		expect(screen.queryByLabelText("Cook time")).not.toBeInTheDocument();
		expect(screen.queryByText(/recipes/)).not.toBeInTheDocument();
	});

	it("shows a retryable error and a search outage message", async () => {
		vi.mocked(getBrowseRecipes).mockRejectedValueOnce(new Error("offline"));
		const user = userEvent.setup();
		const view = render(<BrowseClient />);
		expect(await screen.findByText("Couldn't load recipes")).toBeInTheDocument();
		vi.mocked(getBrowseRecipes).mockResolvedValueOnce({
			items: [recipe(1, "Stew")],
			total: 1,
			missingCount: 0,
			page: 1,
			pageSize: 24,
		});
		await user.click(screen.getByRole("button", { name: "Try again" }));
		expect(await screen.findByText("Stew 520 kcal")).toBeInTheDocument();
		view.unmount();

		navigation.params = new URLSearchParams("q=soup");
		vi.mocked(getBrowseRecipes).mockRejectedValueOnce(new BrowseSearchUnavailableError());
		render(<BrowseClient />);
		expect(await screen.findByText("Search isn't working right now")).toBeInTheDocument();
	});

	it("ignores a slower older response after a newer filter change", async () => {
		let resolveFirst: (value: unknown) => void = () => {};
		vi.mocked(getBrowseRecipes)
			.mockImplementationOnce(
				() =>
					new Promise((resolve) => {
						resolveFirst = resolve;
					}),
			)
			.mockResolvedValueOnce({
				items: [recipe(2, "New stew")],
				total: 1,
				missingCount: 0,
				page: 1,
				pageSize: 24,
			});

		const view = render(<BrowseClient />);
		navigation.params = new URLSearchParams("time=30");
		view.rerender(<BrowseClient />);
		resolveFirst({
			items: [recipe(1, "Old stew")],
			total: 1,
			missingCount: 0,
			page: 1,
			pageSize: 24,
		});
		expect(await screen.findByText("New stew 520 kcal")).toBeInTheDocument();
		await waitFor(() => {
			expect(screen.queryByText("Old stew 520 kcal")).not.toBeInTheDocument();
		});
	});

	it("shows a load error for a 503 without a search, and a search error only when the API says search is unavailable", async () => {
		vi.mocked(getBrowseRecipes).mockRejectedValueOnce(new Error("Failed to fetch recipes: Service Unavailable"));
		const view = render(<BrowseClient />);
		expect(await screen.findByText("Couldn't load recipes")).toBeInTheDocument();
		expect(screen.queryByText("Search isn't working right now")).not.toBeInTheDocument();
		view.unmount();

		navigation.params = new URLSearchParams("q=soup");
		vi.mocked(getBrowseRecipes).mockRejectedValueOnce(new BrowseSearchUnavailableError());
		render(<BrowseClient />);
		expect(await screen.findByText("Search isn't working right now")).toBeInTheDocument();
		expect(screen.queryByText("Couldn't load recipes")).not.toBeInTheDocument();
	});

	it("replaces an earlier error with the previous list while Try again is in flight", async () => {
		vi.mocked(getBrowseRecipes).mockResolvedValueOnce({
			items: [recipe(1, "Stew")],
			total: 1,
			missingCount: 0,
			page: 1,
			pageSize: 24,
		});
		const user = userEvent.setup();
		const view = render(<BrowseClient />);
		expect(await screen.findByText("Stew 520 kcal")).toBeInTheDocument();

		vi.mocked(getBrowseRecipes).mockRejectedValueOnce(new Error("offline"));
		navigation.params = new URLSearchParams("time=30");
		view.rerender(<BrowseClient />);
		expect(await screen.findByText("Couldn't load recipes")).toBeInTheDocument();

		let resolveRetry: (value: unknown) => void = () => {};
		vi.mocked(getBrowseRecipes).mockImplementationOnce(
			() =>
				new Promise((resolve) => {
					resolveRetry = resolve;
				}),
		);
		await user.click(screen.getByRole("button", { name: "Try again" }));
		expect(screen.queryByText("Couldn't load recipes")).not.toBeInTheDocument();
		expect(screen.getByText("Updating")).toBeInTheDocument();
		expect(screen.getByText("Stew 520 kcal")).toBeInTheDocument();
		expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
		expect(document.activeElement).toBe(document.querySelector("[aria-live='polite']"));

		resolveRetry({
			items: [recipe(2, "Quick stew")],
			total: 1,
			missingCount: 0,
			page: 1,
			pageSize: 24,
		});
		expect(await screen.findByText("Quick stew 520 kcal")).toBeInTheDocument();
	});

	it("keeps one always-present live region for the final count", async () => {
		vi.mocked(getBrowseRecipes).mockResolvedValue({
			items: [recipe(1, "Stew")],
			total: 1,
			missingCount: 0,
			page: 1,
			pageSize: 24,
		});
		render(<BrowseClient />);
		const live = await screen.findByText("1 recipe");
		expect(live).toHaveAttribute("aria-live", "polite");
		expect(document.querySelectorAll("[aria-live]")).toHaveLength(1);
		expect(screen.queryByText("Updating")).not.toBeInTheDocument();
	});

	it("does not show one account's cached recipes to another account", async () => {
		vi.mocked(getBrowseRecipes).mockResolvedValue({
			items: [recipe(1, "Owner stew")],
			total: 1,
			missingCount: 0,
			page: 1,
			pageSize: 24,
		});
		const view = render(<BrowseClient />);
		expect(await screen.findByText("Owner stew 520 kcal")).toBeInTheDocument();
		expect(readBrowseCache(1, "/recipes")?.result.items[0]?.title).toBe("Owner stew");

		auth.user = null;
		vi.mocked(getBrowseRecipes).mockResolvedValue({
			items: [],
			total: 0,
			missingCount: 0,
			page: 1,
			pageSize: 24,
		});
		view.rerender(<BrowseClient />);
		expect(await screen.findByText("Sign in to see your recipes")).toBeInTheDocument();
		expect(screen.queryByText("Owner stew 520 kcal")).not.toBeInTheDocument();
		expect(readBrowseCache(1, "/recipes")).toBeNull();

		auth.user = { id: 2, email: "other@example.com", name: "Other" };
		vi.mocked(getBrowseRecipes).mockResolvedValue({
			items: [recipe(2, "Other stew")],
			total: 1,
			missingCount: 0,
			page: 1,
			pageSize: 24,
		});
		view.rerender(<BrowseClient />);
		expect(await screen.findByText("Other stew 520 kcal")).toBeInTheDocument();
		expect(screen.queryByText("Owner stew 520 kcal")).not.toBeInTheDocument();
	});
});
