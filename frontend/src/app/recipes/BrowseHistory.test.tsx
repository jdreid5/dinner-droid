import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect, useMemo, useState } from "react";
import RecipesPage from "./page";
import { getBrowseRecipes, getMe } from "@/lib/api";
import { resetBrowseNavigationForTests } from "@/lib/browseNavigation";

const auth = vi.hoisted(() => ({
	user: { id: 1, email: "cook@example.com", name: "Cook" } as { id: number; email: string; name: string } | null,
	loading: false,
}));

const historyListeners = vi.hoisted(() => new Set<() => void>());

vi.mock("@/app/context/AuthContext", () => ({
	useAuth: () => auth,
}));

vi.mock("next/navigation", () => ({
	useRouter: () => ({
		push: (href: string) => {
			window.history.pushState({}, "", href);
			historyListeners.forEach((listener) => listener());
		},
		replace: (href: string) => {
			window.history.replaceState({}, "", href);
			historyListeners.forEach((listener) => listener());
		},
		back: () => {
			window.history.back();
		},
	}),
	usePathname: () => "/recipes",
	useSearchParams: () => {
		const [search, setSearch] = useState(window.location.search);
		useEffect(() => {
			const listener = () => setSearch(window.location.search);
			historyListeners.add(listener);
			window.addEventListener("popstate", listener);
			return () => {
				historyListeners.delete(listener);
				window.removeEventListener("popstate", listener);
			};
		}, []);
		return useMemo(() => new URLSearchParams(search), [search]);
	},
}));

vi.mock("next/link", () => ({
	default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) => (
		<a
			href={href}
			{...props}
			onClick={(event) => {
				event.preventDefault();
				window.history.pushState({}, "", href);
				historyListeners.forEach((listener) => listener());
			}}
		>
			{children}
		</a>
	),
}));

vi.mock("./RecipeCard", () => ({
	default: ({ recipe }: { recipe: { title: string } }) => <li>{recipe.title}</li>,
}));

vi.mock("@/lib/api", async () => {
	const actual = await vi.importActual<typeof import("@/lib/api")>("@/lib/api");
	return {
		...actual,
		getMe: vi.fn(),
		getBrowseRecipes: vi.fn(),
	};
});

function resultFor(url: string) {
	const params = new URL(url, "http://localhost").searchParams;
	const page = Number(params.get("page") || "1");
	return {
		items: [{ id: page, title: `Page ${page} stew`, imageUrl: null, cookMinutes: 20, calories: 400, protein: 20 }],
		total: 60,
		missingCount: 0,
		page,
		pageSize: 24,
	};
}

function BrowseHarness() {
	const [node, setNode] = useState<React.ReactNode>(null);
	const [search, setSearch] = useState(window.location.search);
	useEffect(() => {
		const listener = () => setSearch(window.location.search);
		historyListeners.add(listener);
		window.addEventListener("popstate", listener);
		return () => {
			historyListeners.delete(listener);
			window.removeEventListener("popstate", listener);
		};
	}, []);
	useEffect(() => {
		let cancelled = false;
		const record = Object.fromEntries(new URLSearchParams(search).entries());
		void RecipesPage({ searchParams: Promise.resolve(record) }).then((ui) => {
			if (!cancelled) setNode(ui);
		});
		return () => {
			cancelled = true;
		};
	}, [search]);
	return node;
}

async function renderBrowse(path = "/recipes") {
	window.history.replaceState({}, "", path);
	vi.mocked(getMe).mockResolvedValue({ user: { id: 1, email: "cook@example.com", name: "Cook" } });
	vi.mocked(getBrowseRecipes).mockImplementation(async () => resultFor(window.location.href));
	render(<BrowseHarness />);
	expect(await screen.findByLabelText("Cook time")).toBeInTheDocument();
}

describe("Browse history", () => {
	beforeEach(() => {
		auth.user = { id: 1, email: "cook@example.com", name: "Cook" };
		auth.loading = false;
		resetBrowseNavigationForTests();
		vi.mocked(getBrowseRecipes).mockReset();
		vi.mocked(getMe).mockReset();
		window.history.replaceState({}, "", "/recipes");
	});

	afterEach(() => {
		cleanup();
		resetBrowseNavigationForTests();
	});

	it("uses newest for a filter and returns to random when that filter is cleared", async () => {
		const user = userEvent.setup();
		await renderBrowse();
		expect(screen.getByLabelText("Sort recipes")).toHaveValue("random");
		await user.selectOptions(screen.getByLabelText("Cook time"), "30");
		await waitFor(() => expect(window.location.search).toBe("?time=30"));
		expect(screen.getByLabelText("Sort recipes")).toHaveValue("newest");
		expect(screen.queryByRole("option", { name: "Random" })).not.toBeInTheDocument();
		await user.click(screen.getByRole("button", { name: "Clear filters" }));
		await waitFor(() => expect(window.location.pathname + window.location.search).toBe("/recipes"));
		expect(screen.getByLabelText("Sort recipes")).toHaveValue("random");
	});

	it("clears a search without restoring a filter that was turned on and off", async () => {
		const user = userEvent.setup();
		await renderBrowse();
		await user.type(screen.getByRole("searchbox", { name: "Search recipes" }), "pasta");
		await waitFor(() => expect(window.location.search).toContain("q=pasta"));
		await user.selectOptions(screen.getByLabelText("Cook time"), "30");
		await waitFor(() => expect(window.location.search).toContain("time=30"));
		await user.selectOptions(screen.getByLabelText("Cook time"), "");
		await waitFor(() => expect(window.location.search).toBe("?q=pasta"));
		await user.clear(screen.getByRole("searchbox", { name: "Search recipes" }));
		await waitFor(() => expect(window.location.pathname + window.location.search).toBe("/recipes"), { timeout: 500 });
		expect(screen.getByLabelText("Cook time")).toHaveValue("");
		expect(screen.getByRole("searchbox", { name: "Search recipes" })).toHaveValue("");
	});

	it("clears a search from page 2 back to the unpaged list", async () => {
		const user = userEvent.setup();
		await renderBrowse();
		await user.type(screen.getByRole("searchbox", { name: "Search recipes" }), "pasta");
		await waitFor(() => expect(window.location.search).toContain("q=pasta"));
		await user.click(await screen.findByRole("link", { name: "Next" }));
		await waitFor(() => expect(window.location.search).toBe("?q=pasta&page=2"));
		await user.clear(screen.getByRole("searchbox", { name: "Search recipes" }));
		await waitFor(() => expect(window.location.pathname + window.location.search).toBe("/recipes"), { timeout: 500 });
		expect(window.location.search).not.toContain("q=pasta");
		expect(screen.getByRole("searchbox", { name: "Search recipes" })).toHaveValue("");
	});

	it("clears a search after a sort change without restoring the search", async () => {
		const user = userEvent.setup();
		await renderBrowse();
		await user.type(screen.getByRole("searchbox", { name: "Search recipes" }), "pasta");
		await waitFor(() => expect(window.location.search).toContain("q=pasta"));
		await user.selectOptions(screen.getByLabelText("Sort recipes"), "quickest");
		await waitFor(() => expect(window.location.search).toContain("sort=quickest"));
		await user.clear(screen.getByRole("searchbox", { name: "Search recipes" }));
		await waitFor(() => expect(window.location.search).toBe("?sort=quickest"), { timeout: 500 });
		expect(screen.getByLabelText("Sort recipes")).toHaveValue("quickest");
		expect(screen.getByRole("searchbox", { name: "Search recipes" })).toHaveValue("");
	});

	it("keeps a filter off after searching and clearing when the filter was chosen first", async () => {
		const user = userEvent.setup();
		await renderBrowse();
		await user.selectOptions(screen.getByLabelText("Cook time"), "30");
		await waitFor(() => expect(window.location.search).toBe("?time=30"));
		await user.type(screen.getByRole("searchbox", { name: "Search recipes" }), "pasta");
		await waitFor(() => expect(window.location.search).toContain("q=pasta"));
		await user.selectOptions(screen.getByLabelText("Cook time"), "");
		await waitFor(() => expect(window.location.search).toBe("?q=pasta"));
		await user.clear(screen.getByRole("searchbox", { name: "Search recipes" }));
		await waitFor(() => expect(window.location.pathname + window.location.search).toBe("/recipes"), { timeout: 500 });
		expect(screen.getByLabelText("Cook time")).toHaveValue("");
	});
});
