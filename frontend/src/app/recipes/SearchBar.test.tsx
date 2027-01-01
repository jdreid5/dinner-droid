import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import SearchBar from "./SearchBar";
import { resetBrowseNavigationForTests } from "@/lib/browseNavigation";

const navigation = vi.hoisted(() => {
	const push = vi.fn();
	const replace = vi.fn();
	const back = vi.fn();
	return {
		push,
		replace,
		back,
		router: { push, replace, back },
		pathname: "/recipes",
		params: new URLSearchParams(),
	};
});

vi.mock("next/navigation", () => ({
	useRouter: () => navigation.router,
	usePathname: () => navigation.pathname,
	useSearchParams: () => navigation.params,
}));

function searchBox() {
	return screen.getByRole("searchbox", { name: "Search recipes" });
}

function typeQuery(value: string) {
	fireEvent.change(searchBox(), { target: { value } });
}

function showParams(params: URLSearchParams) {
	navigation.params = params;
	const query = params.toString();
	window.history.replaceState({}, "", query ? `/recipes?${query}` : "/recipes");
	resetBrowseNavigationForTests();
}

function showQuery(query: string) {
	showParams(query ? new URLSearchParams({ q: query }) : new URLSearchParams());
}

describe("SearchBar", () => {
	beforeEach(() => {
		navigation.push.mockReset();
		navigation.replace.mockReset();
		navigation.back.mockReset();
		navigation.pathname = "/recipes";
		showParams(new URLSearchParams());
		vi.useFakeTimers();
	});

	afterEach(() => {
		cleanup();
		vi.useRealTimers();
		resetBrowseNavigationForTests();
	});

	it("does not navigate when the field already matches the URL", async () => {
		showQuery("soup");
		render(<SearchBar />);

		await vi.advanceTimersByTimeAsync(300);

		expect(searchBox()).toHaveValue("soup");
		expect(navigation.push).not.toHaveBeenCalled();
		expect(navigation.replace).not.toHaveBeenCalled();
		expect(navigation.back).not.toHaveBeenCalled();
	});

	it("pushes the first query after a short pause and keeps browse filters", async () => {
		showParams(new URLSearchParams("time=30"));
		render(<SearchBar />);

		typeQuery("fish pie");
		await vi.advanceTimersByTimeAsync(299);
		expect(navigation.push).not.toHaveBeenCalled();

		await vi.advanceTimersByTimeAsync(1);

		expect(navigation.push).toHaveBeenCalledExactlyOnceWith(
			"/recipes?q=fish+pie&time=30",
			{ scroll: false },
		);
		expect(navigation.replace).not.toHaveBeenCalled();
	});

	it("replaces the query while refining, and does not stack a history entry per keystroke", async () => {
		const view = render(<SearchBar />);

		typeQuery("so");
		await vi.advanceTimersByTimeAsync(300);
		showQuery("so");
		view.rerender(<SearchBar />);

		typeQuery("s");
		typeQuery("soup");
		await vi.advanceTimersByTimeAsync(300);

		expect(navigation.push).toHaveBeenCalledExactlyOnceWith("/recipes?q=so", {
			scroll: false,
		});
		expect(navigation.replace).toHaveBeenCalledExactlyOnceWith("/recipes?q=soup", {
			scroll: false,
		});
	});

	it("leaves a newer edit in place when an earlier query update arrives", async () => {
		const view = render(<SearchBar />);

		typeQuery("soup");
		await vi.advanceTimersByTimeAsync(300);
		typeQuery("soups");
		showQuery("soup");
		view.rerender(<SearchBar />);

		expect(searchBox()).toHaveValue("soups");

		await vi.advanceTimersByTimeAsync(300);

		expect(navigation.replace).toHaveBeenCalledExactlyOnceWith("/recipes?q=soups", {
			scroll: false,
		});
		expect(navigation.push).toHaveBeenCalledOnce();
	});

	it("follows Back to the unfiltered list and does not write the query again", async () => {
		const view = render(<SearchBar />);

		typeQuery("soup");
		await vi.advanceTimersByTimeAsync(300);
		showQuery("soup");
		view.rerender(<SearchBar />);
		navigation.push.mockClear();

		showQuery("");
		view.rerender(<SearchBar />);

		expect(searchBox()).toHaveValue("");
		await vi.advanceTimersByTimeAsync(300);
		expect(navigation.push).not.toHaveBeenCalled();
		expect(navigation.replace).not.toHaveBeenCalled();
		expect(navigation.back).not.toHaveBeenCalled();
	});

	it("replaces the address when the field is cleared after a search started here", async () => {
		const view = render(<SearchBar />);

		typeQuery("soup");
		await vi.advanceTimersByTimeAsync(300);
		showQuery("soup");
		view.rerender(<SearchBar />);
		navigation.push.mockClear();

		typeQuery("");
		await vi.advanceTimersByTimeAsync(300);

		expect(navigation.back).not.toHaveBeenCalled();
		expect(navigation.push).not.toHaveBeenCalled();
		expect(navigation.replace).toHaveBeenCalledExactlyOnceWith("/recipes", {
			scroll: false,
		});
	});

	it("replaces a shared query with the bare path, without a trailing question mark", async () => {
		showQuery("soup");
		render(<SearchBar />);

		typeQuery("");
		await vi.advanceTimersByTimeAsync(300);

		expect(navigation.replace).toHaveBeenCalledExactlyOnceWith("/recipes", {
			scroll: false,
		});
		expect(navigation.push).not.toHaveBeenCalled();
		expect(navigation.back).not.toHaveBeenCalled();
	});

	it("keeps filters when a shared query is cleared", async () => {
		showParams(new URLSearchParams("q=soup&time=30"));
		render(<SearchBar />);

		typeQuery("");
		await vi.advanceTimersByTimeAsync(300);

		expect(navigation.replace).toHaveBeenCalledExactlyOnceWith("/recipes?time=30", {
			scroll: false,
		});
		expect(navigation.back).not.toHaveBeenCalled();
	});

	it("keeps the current filters when the search is cleared after a later filter change", async () => {
		const view = render(<SearchBar />);

		typeQuery("soup");
		await vi.advanceTimersByTimeAsync(300);
		showQuery("soup");
		view.rerender(<SearchBar />);

		showParams(new URLSearchParams("q=soup&time=30"));
		view.rerender(<SearchBar />);
		navigation.push.mockClear();

		typeQuery("");
		await vi.advanceTimersByTimeAsync(300);

		expect(navigation.back).not.toHaveBeenCalled();
		expect(navigation.replace).toHaveBeenCalledExactlyOnceWith("/recipes?time=30", {
			scroll: false,
		});
	});
});
