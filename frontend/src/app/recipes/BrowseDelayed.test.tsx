import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect, useMemo, useState } from "react";
import RecipesPage from "./page";
import { getBrowseRecipes, getMe } from "@/lib/api";
import { resetBrowseNavigationForTests } from "@/lib/browseNavigation";

const historyListeners = vi.hoisted(() => new Set<() => void>());
const nav = vi.hoisted(() => ({
	delayMs: 800,
	generation: 0,
	failLoads: false,
	refreshWaiters: [] as Array<() => void>,
}));

vi.mock("@/app/context/AuthContext", () => ({
	useAuth: () => ({ user: { id: 1, email: "cook@example.com", name: "Cook" }, loading: false }),
}));

function notifyHistory() {
	historyListeners.forEach((listener) => listener());
}

function scheduleNavigation(apply: () => void, done?: () => void) {
	const generation = ++nav.generation;
	window.setTimeout(() => {
		if (generation === nav.generation) {
			apply();
			notifyHistory();
		}
		done?.();
	}, nav.delayMs);
}

vi.mock("next/navigation", () => ({
	useRouter: () => ({
		push: (href: string) =>
			new Promise<void>((resolve) => {
				scheduleNavigation(() => {
					window.history.pushState({}, "", href);
				}, resolve);
			}),
		replace: (href: string) =>
			new Promise<void>((resolve) => {
				scheduleNavigation(() => {
					window.history.replaceState({}, "", href);
				}, resolve);
			}),
		refresh: () =>
			new Promise<void>((resolve) => {
				const generation = ++nav.generation;
				window.setTimeout(() => {
					if (generation !== nav.generation) {
						resolve();
						return;
					}
					nav.refreshWaiters.forEach((listener) => listener());
					notifyHistory();
					resolve();
				}, nav.delayMs);
			}),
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
				if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) {
					return;
				}
				event.preventDefault();
				scheduleNavigation(() => {
					window.history.pushState({}, "", href);
				});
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
	const time = params.get("time");
	if (time === "20") {
		return {
			items: [],
			total: 0,
			missingCount: 0,
			page: 1,
			pageSize: 24,
		};
	}
	return {
		items: [{ id: page, title: time ? `Filtered ${time}` : `Page ${page} stew`, imageUrl: null, cookMinutes: 20, calories: 400, protein: 20 }],
		total: 60,
		missingCount: 0,
		page,
		pageSize: 24,
	};
}

function BrowseHarness() {
	const [node, setNode] = useState<React.ReactNode>(null);
	const [search, setSearch] = useState(window.location.search);
	const [revision, setRevision] = useState(0);
	useEffect(() => {
		const listener = () => setSearch(window.location.search);
		const refresh = () => setRevision((value) => value + 1);
		historyListeners.add(listener);
		nav.refreshWaiters.push(refresh);
		window.addEventListener("popstate", listener);
		return () => {
			historyListeners.delete(listener);
			nav.refreshWaiters = nav.refreshWaiters.filter((item) => item !== refresh);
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
	}, [search, revision]);
	return (
		<>
			<a
				href="/recipes"
				onClick={(event) => {
					event.preventDefault();
					scheduleNavigation(() => {
						window.history.pushState({}, "", "/recipes");
					});
				}}
			>
				Recipes
			</a>
			{node}
		</>
	);
}

async function renderBrowse(path = "/recipes?sort=newest") {
	window.history.replaceState({}, "", path);
	vi.mocked(getMe).mockResolvedValue({ user: { id: 1, email: "cook@example.com", name: "Cook" } });
	vi.mocked(getBrowseRecipes).mockImplementation(async () => {
		if (nav.failLoads) throw new Error("offline");
		return resultFor(window.location.href);
	});
	render(<BrowseHarness />);
	expect(await screen.findByLabelText("Cook time")).toBeInTheDocument();
}

describe("Browse delayed navigation", () => {
	beforeEach(() => {
		nav.delayMs = 800;
		nav.generation = 0;
		nav.failLoads = false;
		nav.refreshWaiters = [];
		resetBrowseNavigationForTests();
		vi.mocked(getBrowseRecipes).mockReset();
		vi.mocked(getMe).mockReset();
		window.history.replaceState({}, "", "/recipes");
	});

	afterEach(() => {
		cleanup();
		resetBrowseNavigationForTests();
	});

	it("clears Updating when Try again fails the same way", async () => {
		const user = userEvent.setup();
		await renderBrowse();
		nav.failLoads = true;
		await user.selectOptions(screen.getByLabelText("Cook time"), "30");
		expect(await screen.findByText("Couldn't load recipes")).toBeInTheDocument();
		await user.click(screen.getByRole("button", { name: "Try again" }));
		expect(screen.getByText("Updating")).toBeInTheDocument();
		await waitFor(() => expect(screen.queryByText("Updating")).not.toBeInTheDocument());
		expect(screen.getByText("Couldn't load recipes")).toBeInTheDocument();
		expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
		expect(screen.queryByText("Page 1 stew")).not.toBeInTheDocument();
	});

	it("clears Updating when a search draft is typed and deleted during an outage", async () => {
		const user = userEvent.setup();
		window.history.replaceState({}, "", "/recipes?q=pasta");
		vi.mocked(getMe).mockResolvedValue({ user: { id: 1, email: "cook@example.com", name: "Cook" } });
		vi.mocked(getBrowseRecipes).mockRejectedValue(new (await import("@/lib/api")).BrowseSearchUnavailableError());
		render(<BrowseHarness />);
		expect(await screen.findByText("Search isn't working right now")).toBeInTheDocument();
		const box = screen.getByRole("searchbox", { name: "Search recipes" });
		await user.type(box, "x");
		await user.keyboard("{Backspace}");
		await waitFor(() => expect(screen.queryByText("Updating")).not.toBeInTheDocument());
		expect(screen.getByText("Search isn't working right now")).toBeInTheDocument();
		expect(box).toHaveValue("pasta");
	});

	it("drops an abandoned cook-time filter after Next finishes", async () => {
		const user = userEvent.setup();
		await renderBrowse();
		await user.selectOptions(screen.getByLabelText("Cook time"), "45");
		await user.click(screen.getByRole("link", { name: "Next" }));
		await waitFor(() => expect(window.location.search).toBe("?sort=newest&page=2"));
		await waitFor(() => expect(screen.getByText("Page 2 stew")).toBeInTheDocument());
		expect(screen.getByLabelText("Cook time")).toHaveValue("");
		await user.selectOptions(screen.getByLabelText("Calories per portion"), "500");
		await waitFor(() => expect(window.location.search).toBe("?kcal=500&sort=newest"));
		expect(window.location.search).not.toContain("time=45");
	});

	it("drops an abandoned cook-time filter after the Recipes link finishes", async () => {
		const user = userEvent.setup();
		await renderBrowse();
		await user.selectOptions(screen.getByLabelText("Cook time"), "45");
		await user.click(screen.getByRole("link", { name: "Recipes" }));
		await waitFor(() => expect(window.location.pathname + window.location.search).toBe("/recipes"));
		await waitFor(() => expect(screen.getByText("Page 1 stew")).toBeInTheDocument());
		expect(screen.getByLabelText("Cook time")).toHaveValue("");
	});

	it("clears the search box when Back lands before the search finishes", async () => {
		const cancelPendingNavigation = () => {
			nav.generation += 1;
		};
		window.addEventListener("popstate", cancelPendingNavigation);
		const user = userEvent.setup();
		window.history.replaceState({}, "", "/");
		window.history.pushState({}, "", "/recipes");
		await renderBrowse("/recipes");
		const box = screen.getByRole("searchbox", { name: "Search recipes" });
		await user.type(box, "soup");
		await waitFor(() => expect(box).toHaveValue("soup"));
		await new Promise((resolve) => setTimeout(resolve, 350));
		window.history.back();
		window.dispatchEvent(new PopStateEvent("popstate"));
		await waitFor(() => expect(window.location.pathname + window.location.search).toBe("/recipes"));
		await waitFor(() => expect(screen.getByRole("searchbox", { name: "Search recipes" })).toHaveValue(""));
		await user.type(screen.getByRole("searchbox", { name: "Search recipes" }), "soup");
		await waitFor(() => expect(window.location.search).toBe("?q=soup"), { timeout: 2500 });
		window.removeEventListener("popstate", cancelPendingNavigation);
	});

	it("clears Updating after a delayed filter finishes", async () => {
		const user = userEvent.setup();
		await renderBrowse();
		await user.selectOptions(screen.getByLabelText("Cook time"), "30");
		expect(screen.getByText("Updating")).toBeInTheDocument();
		await waitFor(() => expect(screen.getByText("Filtered 30")).toBeInTheDocument());
		await waitFor(() => expect(screen.queryByText("Updating")).not.toBeInTheDocument());
	});

	it("moves focus to the status line when Try again is pressed", async () => {
		const user = userEvent.setup();
		nav.failLoads = true;
		window.history.replaceState({}, "", "/recipes");
		vi.mocked(getMe).mockResolvedValue({ user: { id: 1, email: "cook@example.com", name: "Cook" } });
		vi.mocked(getBrowseRecipes).mockRejectedValue(new Error("offline"));
		render(<BrowseHarness />);
		expect(await screen.findByRole("button", { name: "Try again" })).toBeInTheDocument();
		await user.click(screen.getByRole("button", { name: "Try again" }));
		expect(screen.getByText("Couldn't load recipes")).toHaveFocus();
	});

	it("adds a history entry when a filter changes", async () => {
		const user = userEvent.setup();
		await renderBrowse("/recipes");
		const before = window.history.length;
		await user.selectOptions(screen.getByLabelText("Cook time"), "30");
		await waitFor(() => expect(window.location.search).toBe("?time=30"));
		expect(window.history.length).toBe(before + 1);
	});

	it("keeps a pending filter when the next control changes", async () => {
		const user = userEvent.setup();
		await renderBrowse();
		await user.selectOptions(screen.getByLabelText("Cook time"), "30");
		await user.selectOptions(screen.getByLabelText("Calories per portion"), "500");
		await waitFor(() => expect(window.location.search).toContain("kcal=500"));
		expect(window.location.search).toContain("time=30");
	});

	it("cancels an unsent search when Back lands first", async () => {
		const user = userEvent.setup();
		window.history.replaceState({}, "", "/recipes?time=30");
		window.history.pushState({}, "", "/recipes?time=30&page=2");
		await renderBrowse("/recipes?time=30&page=2");
		const box = screen.getByRole("searchbox", { name: "Search recipes" });
		await user.type(box, "chicken");
		window.history.back();
		window.dispatchEvent(new PopStateEvent("popstate"));
		await new Promise((resolve) => setTimeout(resolve, 1200));
		expect(window.location.pathname + window.location.search).toBe("/recipes?time=30");
		expect(screen.getByRole("searchbox", { name: "Search recipes" })).toHaveValue("");
		expect(screen.getByLabelText("Cook time")).toHaveValue("30");
	});

	it("cancels an unsent search when Forward lands first", async () => {
		const user = userEvent.setup();
		window.history.replaceState({}, "", "/recipes?time=30");
		window.history.pushState({}, "", "/recipes?time=30&page=2");
		window.history.back();
		await waitFor(() => expect(window.location.search).toBe("?time=30"));
		await renderBrowse("/recipes?time=30");
		const box = screen.getByRole("searchbox", { name: "Search recipes" });
		await user.type(box, "chicken");
		window.history.forward();
		await waitFor(() => expect(window.location.search).toBe("?time=30&page=2"));
		window.dispatchEvent(new PopStateEvent("popstate"));
		await new Promise((resolve) => setTimeout(resolve, 1200));
		expect(window.location.pathname + window.location.search).toBe("/recipes?time=30&page=2");
		expect(screen.getByRole("searchbox", { name: "Search recipes" })).toHaveValue("");
	});

	it("cancels an unsent search when the Recipes link leaves Browse", async () => {
		const user = userEvent.setup();
		await renderBrowse("/recipes?time=30&page=2");
		await user.type(screen.getByRole("searchbox", { name: "Search recipes" }), "chicken");
		await user.click(screen.getByRole("link", { name: "Recipes" }));
		await new Promise((resolve) => setTimeout(resolve, 1200));
		expect(window.location.search).not.toContain("q=chicken");
	});

	it("matches the controls to the address after two filters and Back", async () => {
		const user = userEvent.setup();
		window.history.replaceState({}, "", "/");
		window.history.pushState({}, "", "/recipes");
		await renderBrowse("/recipes");
		await user.selectOptions(screen.getByLabelText("Cook time"), "30");
		await user.selectOptions(screen.getByLabelText("Calories per portion"), "650");
		await waitFor(() => expect(window.location.search).toContain("kcal=650"));
		const filtered = window.location.pathname + window.location.search;
		window.history.back();
		window.dispatchEvent(new PopStateEvent("popstate"));
		await waitFor(() => expect(window.location.pathname + window.location.search).not.toBe(filtered));
		await new Promise((resolve) => setTimeout(resolve, 1000));
		const params = new URLSearchParams(window.location.search);
		expect(screen.getByLabelText("Cook time")).toHaveValue(params.get("time") ?? "");
		expect(screen.getByLabelText("Calories per portion")).toHaveValue(params.get("kcal") ?? "");
		expect(window.location.pathname + window.location.search).toBe("/recipes");
	});

	it("shows Updating after a page link until the new page is on screen", async () => {
		const user = userEvent.setup();
		await renderBrowse();
		await user.click(screen.getByRole("link", { name: "Next" }));
		expect(screen.getByText("Updating")).toBeInTheDocument();
		expect(screen.getByText("Page 1 stew")).toBeInTheDocument();
		await waitFor(() => expect(screen.getByText("Page 2 stew")).toBeInTheDocument());
		await waitFor(() => expect(screen.queryByText("Updating")).not.toBeInTheDocument());
	});

	it("moves focus to the count after Clear filters removes that button", async () => {
		const user = userEvent.setup();
		await renderBrowse("/recipes?time=30");
		const clear = screen.getByRole("button", { name: "Clear filters" });
		clear.focus();
		await user.keyboard("{Enter}");
		await waitFor(() => expect(screen.getByText("Page 1 stew")).toBeInTheDocument());
		await waitFor(() => expect(screen.queryByText("Updating")).not.toBeInTheDocument());
		expect(document.querySelector("[aria-live='polite']")).toHaveFocus();
	});

	it("returns to Random from the no-match Clear filters button when sort was not chosen", async () => {
		const user = userEvent.setup();
		await renderBrowse("/recipes?time=20");
		expect(screen.getByText("No recipes match these filters")).toBeInTheDocument();
		const clearButtons = screen.getAllByRole("button", { name: "Clear filters" });
		await user.click(clearButtons[clearButtons.length - 1]);
		await waitFor(() => expect(window.location.pathname + window.location.search).toBe("/recipes"));
		expect(window.location.search).not.toContain("sort=newest");
	});

	it("moves focus to the count after the no-match Clear filters button", async () => {
		const user = userEvent.setup();
		await renderBrowse("/recipes?time=20");
		expect(screen.getByText("No recipes match these filters")).toBeInTheDocument();
		const clearButtons = screen.getAllByRole("button", { name: "Clear filters" });
		clearButtons[clearButtons.length - 1].focus();
		await user.keyboard("{Enter}");
		await waitFor(() => expect(screen.getByText("Page 1 stew")).toBeInTheDocument());
		await waitFor(() => expect(screen.queryByText("Updating")).not.toBeInTheDocument());
		expect(document.querySelector("[aria-live='polite']")).toHaveFocus();
	});

	it("moves focus to the count when Previous becomes plain text", async () => {
		const user = userEvent.setup();
		await renderBrowse("/recipes?sort=newest&page=2");
		screen.getByRole("link", { name: "Previous" }).focus();
		await user.keyboard("{Enter}");
		await waitFor(() => expect(screen.getByText("Page 1 stew")).toBeInTheDocument());
		expect(screen.queryByRole("link", { name: "Previous" })).not.toBeInTheDocument();
		expect(document.querySelector("[aria-live='polite']")).toHaveFocus();
	});

	it("leaves focus on Cook time after that menu changes", async () => {
		const user = userEvent.setup();
		await renderBrowse();
		const cookTime = screen.getByLabelText("Cook time");
		await user.selectOptions(cookTime, "30");
		await waitFor(() => expect(screen.getByText("Filtered 30")).toBeInTheDocument());
		expect(cookTime).toHaveFocus();
	});

	it("clears Updating after Back returns to the same unfiltered list", async () => {
		window.history.replaceState({}, "", "/");
		window.history.pushState({}, "", "/recipes");
		window.history.pushState({}, "", "/recipes?q=chicken");
		window.history.replaceState({}, "", "/recipes");
		await renderBrowse("/recipes");
		expect(screen.getByText("Page 1 stew")).toBeInTheDocument();
		window.history.back();
		window.dispatchEvent(new PopStateEvent("popstate"));
		await waitFor(() => expect(window.location.pathname + window.location.search).toBe("/recipes"));
		expect(screen.getByText("Page 1 stew")).toBeInTheDocument();
		await waitFor(() => expect(screen.queryByText("Updating")).not.toBeInTheDocument());
	});

	it("does not leave Updating after a modified click on a page link", async () => {
		await renderBrowse("/recipes?sort=newest");
		const next = screen.getByRole("link", { name: "Next" });
		next.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ctrlKey: true }));
		expect(window.location.search).toBe("?sort=newest");
		expect(screen.getByText("Page 1 stew")).toBeInTheDocument();
		expect(screen.queryByText("Updating")).not.toBeInTheDocument();
		await new Promise((resolve) => setTimeout(resolve, 1000));
		expect(window.location.search).toBe("?sort=newest");
		expect(screen.queryByText("Updating")).not.toBeInTheDocument();
	});

	it("shows Updating after Back until the previous page is on screen", async () => {
		window.history.replaceState({}, "", "/recipes?sort=newest");
		window.history.pushState({}, "", "/recipes?sort=newest&page=2");
		await renderBrowse("/recipes?sort=newest&page=2");
		let releaseLoad: (() => void) | undefined;
		vi.mocked(getBrowseRecipes).mockImplementation(
			() =>
				new Promise((resolve) => {
					releaseLoad = () => resolve(resultFor(window.location.href));
				}),
		);
		window.history.back();
		window.dispatchEvent(new PopStateEvent("popstate"));
		expect(await screen.findByText("Updating")).toBeInTheDocument();
		expect(screen.getByText("Page 2 stew")).toBeInTheDocument();
		await waitFor(() => expect(releaseLoad).toEqual(expect.any(Function)));
		releaseLoad?.();
		await waitFor(() => expect(screen.getByText("Page 1 stew")).toBeInTheDocument());
		await waitFor(() => expect(screen.queryByText("Updating")).not.toBeInTheDocument());
	});

	it("moves focus to the count when Next becomes plain text", async () => {
		const user = userEvent.setup();
		await renderBrowse("/recipes?sort=newest&page=2");
		screen.getByRole("link", { name: "Next" }).focus();
		await user.keyboard("{Enter}");
		await waitFor(() => expect(screen.getByText("Page 3 stew")).toBeInTheDocument());
		expect(screen.queryByRole("link", { name: "Next" })).not.toBeInTheDocument();
		const count = document.querySelector("[aria-live='polite']");
		expect(count).toHaveFocus();
		expect(document.querySelectorAll("[aria-live]")).toHaveLength(1);
		expect(count).toHaveTextContent(/60 recipes, showing 49/);
	});

	it("keeps a single live region while a delayed filter is updating", async () => {
		const user = userEvent.setup();
		await renderBrowse();
		await user.selectOptions(screen.getByLabelText("Cook time"), "30");
		expect(document.querySelectorAll("[aria-live]")).toHaveLength(1);
		await waitFor(() => expect(screen.queryByText("Updating")).not.toBeInTheDocument());
		expect(document.querySelectorAll("[aria-live]")).toHaveLength(1);
	});
});
