import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import RecipesPage from "./page";
import {
	ApiError,
	BrowseEndpointMissingError,
	BrowseSearchUnavailableError,
	getBrowseRecipes,
	getMe,
	getRecipes,
} from "@/lib/api";
import { resetBrowseNavigationForTests } from "@/lib/browseNavigation";

const navigation = vi.hoisted(() => ({
	push: vi.fn(),
	replace: vi.fn(),
	refresh: vi.fn(),
	params: new URLSearchParams(),
}));

vi.mock("next/navigation", () => ({
	useRouter: () => ({
		push: navigation.push,
		replace: navigation.replace,
		refresh: navigation.refresh,
		back: vi.fn(),
	}),
	usePathname: () => "/recipes",
	useSearchParams: () => navigation.params,
}));

vi.mock("next/link", () => ({
	default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) => (
		<a href={href} {...props}>
			{children}
		</a>
	),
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
		getMe: vi.fn(),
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

async function renderPage(search = "") {
	navigation.params = new URLSearchParams(search);
	const record = Object.fromEntries(new URLSearchParams(search).entries());
	render(await RecipesPage({ searchParams: Promise.resolve(record) }));
}

describe("recipes page", () => {
	beforeEach(() => {
		navigation.push.mockReset();
		navigation.replace.mockReset();
		navigation.refresh.mockReset();
		navigation.params = new URLSearchParams();
		window.history.replaceState({}, "", "/recipes");
		resetBrowseNavigationForTests();
		vi.mocked(getMe).mockReset();
		vi.mocked(getBrowseRecipes).mockReset();
		vi.mocked(getRecipes).mockReset();
		vi.mocked(getMe).mockResolvedValue({ user: { id: 1, email: "cook@example.com", name: "Cook" } });
	});

	afterEach(() => {
		cleanup();
	});

	it("renders the browse heading", async () => {
		vi.mocked(getBrowseRecipes).mockResolvedValue({
			items: [recipe(1, "Stew")],
			total: 1,
			missingCount: 0,
			page: 1,
			pageSize: 24,
		});
		await renderPage();
		expect(screen.getByRole("heading", { name: "Recipes" })).toBeInTheDocument();
		expect(screen.getByRole("link", { name: "Add a recipe" })).toHaveAttribute("href", "/recipes/new");
	});

	it("asks visitors to sign in and hides browse controls", async () => {
		vi.mocked(getMe).mockRejectedValue(new ApiError("Not authenticated", 401, "Unauthorized", ""));
		await renderPage("time=30&q=soup");
		expect(screen.getByText("Sign in to see your recipes")).toBeInTheDocument();
		expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/login?next=%2Frecipes");
		expect(screen.queryByLabelText("Cook time")).not.toBeInTheDocument();
		expect(getBrowseRecipes).not.toHaveBeenCalled();
	});

	it("shows a retryable error when a visitor cannot reach the backend", async () => {
		vi.mocked(getMe).mockRejectedValue(new Error("offline"));
		vi.mocked(getBrowseRecipes).mockRejectedValue(new Error("offline"));
		await renderPage();
		expect(screen.getByText("Couldn't load recipes")).toBeInTheDocument();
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
		await renderPage();
		expect(screen.getByText("60 recipes, showing 1 to 1")).toBeInTheDocument();
		expect(screen.getByText("Stew 520 kcal")).toBeInTheDocument();
		expect(screen.getByRole("link", { name: "Next" })).toHaveAttribute("href", "/recipes?page=2");
		expect(getBrowseRecipes).toHaveBeenCalledTimes(1);
	});

	it("shows protein only while sorting by highest protein", async () => {
		vi.mocked(getBrowseRecipes).mockResolvedValue({
			items: [recipe(1, "Stew")],
			total: 1,
			missingCount: 0,
			page: 1,
			pageSize: 24,
		});
		await renderPage("sort=protein");
		expect(screen.getByText("Stew 520 kcal 31 g protein")).toBeInTheDocument();
	});

	it("shows the missing-data line and filter empty state", async () => {
		vi.mocked(getBrowseRecipes).mockResolvedValue({
			items: [],
			total: 0,
			missingCount: 3,
			page: 1,
			pageSize: 24,
		});
		await renderPage("kcal=500");
		expect(screen.getByText("No recipes match these filters")).toBeInTheDocument();
		expect(screen.getByText("3 more recipes have no calories set")).toBeInTheDocument();
		expect(screen.getAllByRole("button", { name: "Clear filters" }).length).toBeGreaterThan(0);
	});

	it("falls back to the old list when the new endpoint is missing", async () => {
		vi.mocked(getBrowseRecipes).mockRejectedValue(new BrowseEndpointMissingError());
		vi.mocked(getRecipes).mockResolvedValue([{ id: 4, title: "Legacy stew", cookMinutes: 15 }]);
		await renderPage();
		expect(screen.getByText("Legacy stew")).toBeInTheDocument();
		expect(screen.queryByLabelText("Cook time")).not.toBeInTheDocument();
	});

	it("shows a retryable error and a search outage message", async () => {
		vi.mocked(getBrowseRecipes).mockRejectedValueOnce(new Error("offline"));
		await renderPage();
		expect(screen.getByText("Couldn't load recipes")).toBeInTheDocument();
		cleanup();

		vi.mocked(getBrowseRecipes).mockRejectedValueOnce(new BrowseSearchUnavailableError());
		await renderPage("q=soup");
		expect(screen.getByText("Search isn't working right now")).toBeInTheDocument();
	});

	it("shows a load error for a 503 without a search, and a search error only when the API says search is unavailable", async () => {
		vi.mocked(getBrowseRecipes).mockRejectedValueOnce(new Error("Failed to fetch recipes: Service Unavailable"));
		await renderPage();
		expect(screen.getByText("Couldn't load recipes")).toBeInTheDocument();
		expect(screen.queryByText("Search isn't working right now")).not.toBeInTheDocument();
		cleanup();

		vi.mocked(getBrowseRecipes).mockRejectedValueOnce(new BrowseSearchUnavailableError());
		await renderPage("q=soup");
		expect(screen.getByText("Search isn't working right now")).toBeInTheDocument();
		expect(screen.queryByText("Couldn't load recipes")).not.toBeInTheDocument();
	});

	it("asks the server to load the list again when Try again is pressed", async () => {
		vi.mocked(getBrowseRecipes).mockRejectedValue(new Error("offline"));
		const user = userEvent.setup();
		await renderPage();
		expect(screen.getByText("Couldn't load recipes")).toBeInTheDocument();
		await user.click(screen.getByRole("button", { name: "Try again" }));
		expect(navigation.refresh).toHaveBeenCalled();
	});

	it("keeps one always-present live region for the final count", async () => {
		vi.mocked(getBrowseRecipes).mockResolvedValue({
			items: [recipe(1, "Stew")],
			total: 1,
			missingCount: 0,
			page: 1,
			pageSize: 24,
		});
		await renderPage();
		const live = screen.getByText("1 recipe");
		expect(live).toHaveAttribute("aria-live", "polite");
		expect(document.querySelectorAll("[aria-live]")).toHaveLength(1);
		expect(screen.queryByText("Updating")).not.toBeInTheDocument();
	});
});
