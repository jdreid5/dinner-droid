import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import ShoppingList from "./ShoppingList";
import { AuthProvider } from "@/app/context/AuthContext";
import * as api from "@/lib/api";
import {
	guidedProgressStorageKey,
	resetGuidedProgressCache,
	type GuidedProgress,
} from "@/lib/guidedShopping";
import type { ProductChoice, ShoppingListItem } from "@/app/types/recipe";

vi.mock("@/lib/api", async (importOriginal) => {
	const actual = await importOriginal<typeof import("@/lib/api")>();
	return {
		...actual,
		getShoppingList: vi.fn(),
		getProductChoices: vi.fn(),
		upsertProductChoice: vi.fn(),
		clearProductChoice: vi.fn(),
		getMe: vi.fn(),
	};
});

const mockItems: ShoppingListItem[] = [
	{ ingredientId: 101, name: "chicken breast", qty: 500, unit: "g", isPantry: false },
	{ ingredientId: 102, name: "onions", qty: 2, unit: null, isPantry: false },
	{ ingredientId: 103, name: "tomatoes", qty: 400, unit: "g", isPantry: false },
	{ ingredientId: 104, name: "salt", qty: null, unit: null, isPantry: true },
	{ ingredientId: 105, name: "pepper", qty: null, unit: null, isPantry: true },
];

const NARROW_QUERY = "(max-width: 639px)";

function installMatchMedia(matchesNarrow: boolean) {
	Object.defineProperty(window, "matchMedia", {
		configurable: true,
		writable: true,
		value: (query: string) => ({
			matches: query === NARROW_QUERY ? matchesNarrow : false,
			media: query,
			onchange: null,
			addEventListener: () => {},
			removeEventListener: () => {},
			dispatchEvent: () => false,
		}),
	});
}

function saveProgress(planId: number, progress: Partial<GuidedProgress>) {
	const stored: GuidedProgress = {
		done: [],
		skipped: [],
		cursorKey: null,
		phase: "shop",
		...progress,
	};
	window.localStorage.setItem(guidedProgressStorageKey(planId), JSON.stringify(stored));
}

function itemCheckbox(name: RegExp) {
	const label = screen.getByText(name).closest("label");
	const box = label?.querySelector('input[type="checkbox"]');
	if (!(box instanceof HTMLInputElement)) {
		throw new Error(`No checkbox for ${name}`);
	}
	return box;
}

async function openShop(user: ReturnType<typeof userEvent.setup>) {
	await screen.findByText(/chicken breast/i);
	await user.click(screen.getByRole("button", { name: "Shop at Tesco" }));
}

async function openGuided(user: ReturnType<typeof userEvent.setup>) {
	await openShop(user);
	if (screen.queryByRole("button", { name: /^Done/ }) === null) {
		await user.click(screen.getByRole("button", { name: "Guided" }));
	}
}

async function doneUntil(user: ReturnType<typeof userEvent.setup>, name: RegExp) {
	for (let step = 0; step < 6; step += 1) {
		if (screen.queryByRole("heading", { name })) return;
		await user.click(screen.getByRole("button", { name: /^Done/ }));
	}
	expect(screen.getByRole("heading", { name })).toBeInTheDocument();
}

describe("Guided shop view", () => {
	beforeEach(() => {
		vi.resetAllMocks();
		resetGuidedProgressCache();
		window.localStorage.clear();
		installMatchMedia(false);
		vi.mocked(api.getShoppingList).mockResolvedValue({ items: mockItems });
		vi.mocked(api.getProductChoices).mockResolvedValue({ choices: [] });
		Object.defineProperty(navigator, "share", {
			value: undefined,
			writable: true,
			configurable: true,
		});
		Object.defineProperty(navigator, "clipboard", {
			value: { writeText: vi.fn().mockResolvedValue(undefined) },
			writable: true,
			configurable: true,
		});
	});

	describe("navigation", () => {
		it("shows one item with quantity, progress, and large Done, Skip, and Back controls", async () => {
			const user = userEvent.setup();
			render(<ShoppingList planId={1} />);
			await openGuided(user);

			expect(screen.getByRole("heading", { name: /onions/i })).toBeInTheDocument();
			expect(screen.getByText("2")).toBeInTheDocument();
			expect(screen.getByText("1 of 5")).toBeInTheDocument();
			expect(screen.getByRole("button", { name: /^Done/ })).toHaveClass("min-h-14");
			expect(screen.getByRole("button", { name: /^Skip/ })).toHaveClass("min-h-14");
			const back = screen.getByRole("button", { name: /previous item/i });
			expect(back).toBeDisabled();
			expect(back).toHaveClass("min-h-14");
			expect(screen.getByRole("button", { name: /^Done/ }).parentElement).toHaveClass("grid-cols-2");
			expect(screen.queryByRole("link", { name: /Search Tesco/i })).not.toBeInTheDocument();
		});

		it("Done, Skip, and Back move between items and move focus to the new heading", async () => {
			const user = userEvent.setup();
			render(<ShoppingList planId={1} />);
			await openGuided(user);

			const first = screen.getByRole("heading", { name: /onions/i });
			expect(first).not.toHaveFocus();

			await user.click(screen.getByRole("button", { name: /^Done/ }));
			const tomatoes = screen.getByRole("heading", { name: /tomatoes/i });
			expect(tomatoes).toHaveFocus();
			expect(screen.getByText("2 of 5")).toBeInTheDocument();

			await user.click(screen.getByRole("button", { name: /^Skip/ }));
			expect(screen.getByRole("heading", { name: /chicken breast/i })).toHaveFocus();
			expect(screen.getByText("3 of 5")).toBeInTheDocument();

			await user.click(screen.getByRole("button", { name: /previous item/i }));
			expect(screen.getByRole("heading", { name: /tomatoes/i })).toHaveFocus();
			expect(screen.getByText("Skipped")).toBeInTheDocument();
			expect(screen.getByText("2 of 5")).toBeInTheDocument();

			await user.click(screen.getByRole("button", { name: /previous item/i }));
			expect(screen.getByRole("heading", { name: /onions/i })).toHaveFocus();
			expect(screen.getByText("Done", { selector: "span" })).toBeInTheDocument();
			expect(screen.getByRole("button", { name: /previous item/i })).toBeDisabled();
		});

		it("revisits skipped items after the pending ones and then shows the finished screen", async () => {
			const user = userEvent.setup();
			render(<ShoppingList planId={1} />);
			await openGuided(user);

			await user.click(screen.getByRole("button", { name: /^Skip/ }));
			expect(screen.getByRole("heading", { name: /tomatoes/i })).toBeInTheDocument();

			await user.click(screen.getByRole("button", { name: /^Done/ }));
			await user.click(screen.getByRole("button", { name: /^Done/ }));
			await user.click(screen.getByRole("button", { name: /^Done/ }));
			await user.click(screen.getByRole("button", { name: /^Done/ }));

			const skippedOnions = screen.getByRole("heading", { name: /onions/i });
			expect(skippedOnions).toHaveFocus();
			expect(screen.getByText("Reviewing skipped")).toBeInTheDocument();
			expect(screen.getByText("Skipped")).toBeInTheDocument();
			expect(screen.getByText("1 of 5")).toBeInTheDocument();

			await user.click(screen.getByRole("button", { name: /^Skip/ }));

			expect(screen.getByRole("heading", { name: /Finished/i })).toHaveFocus();
			expect(screen.getByText("4 done and 1 skipped.")).toBeInTheDocument();
			expect(screen.getByRole("list")).toHaveTextContent("onions");
			expect(screen.queryByRole("button", { name: /^Done/ })).not.toBeInTheDocument();

			await user.click(screen.getByRole("button", { name: "Review skipped" }));
			expect(screen.getByRole("heading", { name: /onions/i })).toHaveFocus();
			expect(screen.getByText("Reviewing skipped")).toBeInTheDocument();
		});

		it("shows a finished screen when every item is done and can return to the last item", async () => {
			const user = userEvent.setup();
			render(<ShoppingList planId={1} />);
			await openGuided(user);

			for (let step = 0; step < 5; step += 1) {
				await user.click(screen.getByRole("button", { name: /^Done/ }));
			}

			expect(screen.getByRole("heading", { name: /Finished/i })).toBeInTheDocument();
			expect(screen.getByText("Every item is done.")).toBeInTheDocument();
			expect(screen.getByText("5 of 5 done")).toBeInTheDocument();
			expect(screen.queryByRole("button", { name: "Review skipped" })).not.toBeInTheDocument();

			await user.click(screen.getByRole("button", { name: /previous item/i }));
			expect(screen.getByRole("heading", { name: /pepper/i })).toHaveFocus();
			expect(screen.getByText("Done", { selector: "span" })).toBeInTheDocument();
			expect(screen.getByText("5 of 5")).toBeInTheDocument();
		});

		it("keeps the checklist available from the shop view toggle", async () => {
			const user = userEvent.setup();
			render(<ShoppingList planId={1} />);
			await openShop(user);

			expect(screen.getByRole("button", { name: "Checklist" })).toHaveAttribute("aria-pressed", "true");
			expect(screen.getAllByRole("link", { name: /Search Tesco/i })).toHaveLength(5);

			await user.click(screen.getByRole("button", { name: "Guided" }));
			expect(screen.getByRole("button", { name: "Guided" })).toHaveAttribute("aria-pressed", "true");
			expect(screen.queryByRole("link", { name: /Search Tesco/i })).not.toBeInTheDocument();

			await user.click(screen.getByRole("button", { name: "Checklist" }));
			expect(screen.getAllByRole("link", { name: /Search Tesco/i })).toHaveLength(5);
			expect(screen.getByText(/500 g chicken breast/i)).toBeInTheDocument();
		});
	});

	describe("persistence and resume", () => {
		it("stores done, skipped, and the current item per plan and restores them", async () => {
			const user = userEvent.setup();
			const first = render(<ShoppingList planId={1} />);
			await openGuided(user);

			await user.click(screen.getByRole("button", { name: /^Skip/ }));
			const tomatoLink = screen.getByRole("link", { name: /Open at Tesco for tomatoes/i });
			tomatoLink.addEventListener("click", (event) => event.preventDefault());
			await user.click(tomatoLink);

			const stored = JSON.parse(window.localStorage.getItem(guidedProgressStorageKey(1)) ?? "{}") as GuidedProgress;
			expect(stored.skipped).toEqual(["onions|"]);
			expect(stored.cursorKey).toBe("tomatoes|g");
			expect(stored.phase).toBe("shop");
			expect(screen.getByRole("heading", { name: /tomatoes/i })).toBeInTheDocument();

			first.unmount();
			const second = render(<ShoppingList planId={2} />);
			await openGuided(user);
			expect(screen.getByRole("heading", { name: /onions/i })).toBeInTheDocument();
			const otherPlan = JSON.parse(window.localStorage.getItem(guidedProgressStorageKey(2)) ?? "{}") as GuidedProgress;
			expect(otherPlan.done ?? []).toEqual([]);
			expect(otherPlan.skipped ?? []).toEqual([]);

			second.unmount();
			render(<ShoppingList planId={1} />);
			await screen.findByText(/chicken breast/i);
			expect(itemCheckbox(/500 g chicken breast/i)).not.toBeChecked();
			await user.click(screen.getByRole("button", { name: "Shop at Tesco" }));
			await user.click(screen.getByRole("button", { name: "Guided" }));
			expect(screen.getByRole("heading", { name: /tomatoes/i })).toBeInTheDocument();
			expect(screen.getByText("2 of 5")).toBeInTheDocument();
		});

		it("resumes a saved position and ticks the checklist for saved done items", async () => {
			saveProgress(1, {
				done: ["chicken breast|g"],
				skipped: ["onions|"],
				cursorKey: "tomatoes|g",
				phase: "shop",
			});

			const user = userEvent.setup();
			render(<ShoppingList planId={1} />);
			await screen.findByText(/500 g chicken breast/i);
			expect(itemCheckbox(/500 g chicken breast/i)).toBeChecked();
			expect(itemCheckbox(/2 onions/i)).not.toBeChecked();

			await user.click(screen.getByRole("button", { name: "Shop at Tesco" }));
			await user.click(screen.getByRole("button", { name: "Guided" }));
			expect(screen.getByRole("heading", { name: /tomatoes/i })).toBeInTheDocument();
			expect(screen.getByText("2 of 5")).toBeInTheDocument();
		});

		it("resumes the finished screen", async () => {
			saveProgress(1, {
				done: ["chicken breast|g", "onions|", "tomatoes|g", "salt|", "pepper|"],
				phase: "finished",
			});
			const user = userEvent.setup();
			render(<ShoppingList planId={1} />);
			await openGuided(user);
			expect(screen.getByRole("heading", { name: /Finished/i })).toBeInTheDocument();
			expect(screen.getByText("Every item is done.")).toBeInTheDocument();
		});

		it("ignores corrupt saved progress and starts at the first item", async () => {
			window.localStorage.setItem(guidedProgressStorageKey(1), "{not json");
			const user = userEvent.setup();
			render(<ShoppingList planId={1} />);
			await openGuided(user);
			expect(screen.getByRole("heading", { name: /onions/i })).toBeInTheDocument();
			expect(screen.getByText("1 of 5")).toBeInTheDocument();
		});

		it("reset clears saved progress and both views", async () => {
			const user = userEvent.setup();
			render(<ShoppingList planId={1} />);
			await openGuided(user);
			await user.click(screen.getByRole("button", { name: /^Done/ }));
			await user.click(screen.getByRole("button", { name: "Reset shopping progress" }));

			expect(screen.getByRole("heading", { name: /onions/i })).toHaveFocus();
			expect(screen.getByText("1 of 5")).toBeInTheDocument();
			const stored = JSON.parse(window.localStorage.getItem(guidedProgressStorageKey(1)) ?? "{}") as GuidedProgress;
			expect(stored.done).toEqual([]);
			expect(stored.cursorKey).toBeNull();

			await user.click(screen.getByRole("button", { name: "Checklist" }));
			expect(itemCheckbox(/500 g chicken breast/i)).not.toBeChecked();
		});

		it("still advances when localStorage throws, and a remount resumes from memory", async () => {
			const getItem = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
				throw new Error("disabled");
			});
			const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
				throw new Error("disabled");
			});

			const user = userEvent.setup();
			const { unmount } = render(<ShoppingList planId={1} />);
			await openGuided(user);
			await user.click(screen.getByRole("button", { name: /^Done/ }));
			expect(screen.getByRole("heading", { name: /tomatoes/i })).toBeInTheDocument();

			unmount();
			render(<ShoppingList planId={1} />);
			await openGuided(user);
			expect(screen.getByRole("heading", { name: /tomatoes/i })).toBeInTheDocument();

			getItem.mockRestore();
			setItem.mockRestore();
		});

		it("picks up progress written for this list in another tab", async () => {
			const user = userEvent.setup();
			render(<ShoppingList planId={1} />);
			await openGuided(user);

			const key = guidedProgressStorageKey(1);
			const next: GuidedProgress = {
				done: ["chicken breast|g"],
				skipped: [],
				cursorKey: "onions|",
				phase: "shop",
			};
			window.localStorage.setItem(key, JSON.stringify(next));
			act(() => {
				window.dispatchEvent(new StorageEvent("storage", { key, newValue: JSON.stringify(next) }));
			});

			expect(screen.getByRole("heading", { name: /onions/i })).toBeInTheDocument();
		});
	});

	describe("checklist sync", () => {
		it("ticks the checklist when an item is marked done in guided mode", async () => {
			const user = userEvent.setup();
			render(<ShoppingList planId={1} />);
			await openGuided(user);
			await user.click(screen.getByRole("button", { name: /^Done/ }));
			expect(screen.getByText("Progress: 1 of 5 items checked")).toBeInTheDocument();

			await user.click(screen.getByRole("button", { name: "Checklist" }));
			expect(itemCheckbox(/2 onions/i)).toBeChecked();
			expect(itemCheckbox(/500 g chicken breast/i)).not.toBeChecked();
			expect(screen.getByText(/2 onions/i).closest("li")).toHaveClass("opacity-50");
		});

		it("advances guided mode when the current item is ticked in the checklist", async () => {
			const user = userEvent.setup();
			render(<ShoppingList planId={1} />);
			await openGuided(user);
			await user.click(screen.getByRole("button", { name: "Checklist" }));
			await user.click(itemCheckbox(/2 onions/i));

			await user.click(screen.getByRole("button", { name: "Guided" }));
			expect(screen.getByRole("heading", { name: /tomatoes/i })).toBeInTheDocument();

			await user.click(screen.getByRole("button", { name: "Checklist" }));
			expect(itemCheckbox(/2 onions/i)).toBeChecked();
			await user.click(itemCheckbox(/2 onions/i));
			expect(itemCheckbox(/2 onions/i)).not.toBeChecked();

			await user.click(screen.getByRole("button", { name: "Guided" }));
			expect(screen.getByRole("heading", { name: /tomatoes/i })).toBeInTheDocument();
			await user.click(screen.getByRole("button", { name: /previous item/i }));
			expect(screen.getByRole("heading", { name: /onions/i })).toBeInTheDocument();
			expect(screen.queryByText("Done", { selector: "span" })).not.toBeInTheDocument();
		});

		it("reopens a finished list on the item that was unticked", async () => {
			saveProgress(1, {
				done: ["chicken breast|g", "onions|", "tomatoes|g", "salt|", "pepper|"],
				phase: "finished",
			});
			const user = userEvent.setup();
			render(<ShoppingList planId={1} />);
			await screen.findByText(/500 g chicken breast/i);
			await user.click(itemCheckbox(/2 onions/i));

			await user.click(screen.getByRole("button", { name: "Shop at Tesco" }));
			await user.click(screen.getByRole("button", { name: "Guided" }));
			expect(screen.getByRole("heading", { name: /onions/i })).toBeInTheDocument();
			expect(screen.queryByText("Done", { selector: "span" })).not.toBeInTheDocument();
			expect(screen.getByText("1 of 5")).toBeInTheDocument();
		});
	});

	describe("hide pantry", () => {
		it("drops hidden pantry items from the guided list and restores the saved item", async () => {
			saveProgress(1, { cursorKey: "salt|" });
			const user = userEvent.setup();
			render(<ShoppingList planId={1} />);
			await openGuided(user);

			expect(screen.getByRole("heading", { name: /salt/i })).toBeInTheDocument();
			expect(screen.getByText("Pantry")).toBeInTheDocument();
			expect(screen.getByText("4 of 5")).toBeInTheDocument();
			expect(screen.queryByText("500 g")).not.toBeInTheDocument();

			await user.click(screen.getByLabelText(/Hide pantry items/i));
			expect(screen.queryByRole("heading", { name: /salt/i })).not.toBeInTheDocument();
			expect(screen.getByRole("heading", { name: /onions/i })).toBeInTheDocument();
			expect(screen.getByText("1 of 3")).toBeInTheDocument();
			expect(screen.getByText("Progress: 0 of 3 items checked")).toBeInTheDocument();

			await user.click(screen.getByLabelText(/Hide pantry items/i));
			expect(screen.getByRole("heading", { name: /salt/i })).toBeInTheDocument();
			expect(screen.getByText("4 of 5")).toBeInTheDocument();
		});

		it("finishes when hiding pantry leaves only items that are already done", async () => {
			saveProgress(1, {
				done: ["chicken breast|g", "onions|", "tomatoes|g"],
				cursorKey: "salt|",
			});
			const user = userEvent.setup();
			render(<ShoppingList planId={1} />);
			await openGuided(user);
			expect(screen.getByRole("heading", { name: /salt/i })).toBeInTheDocument();

			await user.click(screen.getByLabelText(/Hide pantry items/i));
			expect(screen.getByRole("heading", { name: /Finished/i })).toBeInTheDocument();
			expect(screen.getByText("Every item is done.")).toBeInTheDocument();
			expect(screen.queryByRole("heading", { name: /salt/i })).not.toBeInTheDocument();
		});

		it("shows an empty guided list when every remaining item is a hidden pantry item", async () => {
			vi.mocked(api.getShoppingList).mockResolvedValue({
				items: mockItems.filter((item) => item.isPantry),
			});
			const user = userEvent.setup();
			render(<ShoppingList planId={1} />);
			await screen.findByText("salt");
			await user.click(screen.getByRole("button", { name: "Shop at Tesco" }));
			await user.click(screen.getByRole("button", { name: "Guided" }));
			await user.click(screen.getByLabelText(/Hide pantry items/i));

			expect(screen.getByText(/Nothing to shop right now/i)).toBeInTheDocument();
			expect(screen.queryByRole("button", { name: /^Done/ })).not.toBeInTheDocument();
		});
	});

	describe("pinned product and search links", () => {
		const tescoChicken: ProductChoice = {
			ingredientId: 101,
			retailerSlug: "tesco",
			label: "Tesco Finest Chicken 650g",
			product: {
				id: 1,
				productId: "299608538",
				name: "Tesco product 299608538",
				productUrl: "https://www.tesco.com/groceries/en-GB/products/299608538",
			},
			updatedAt: "2026-12-05T10:00:00.000Z",
		};

		function renderSignedIn() {
			vi.mocked(api.getMe).mockResolvedValue({
				user: { id: 1, email: "cook@example.com", name: "Cook" },
			});
			return render(
				<AuthProvider>
					<ShoppingList planId={1} />
				</AuthProvider>,
			);
		}

		it("opens the pinned product for a pinned item and search for the rest", async () => {
			vi.mocked(api.getProductChoices).mockResolvedValue({ choices: [tescoChicken] });
			const user = userEvent.setup();
			renderSignedIn();
			await screen.findByText(/chicken breast/i);
			await waitFor(() => {
				expect(api.getProductChoices).toHaveBeenCalledWith("tesco");
			});
			await user.click(screen.getByRole("button", { name: "Shop at Tesco" }));
			await user.click(screen.getByRole("button", { name: "Guided" }));
			await doneUntil(user, /chicken breast/i);

			const open = screen.getByRole("link", { name: /Open at Tesco for chicken breast/i });
			expect(open).toHaveAttribute("href", "https://www.tesco.com/groceries/en-GB/products/299608538");
			expect(open).toHaveAttribute("target", "_blank");
			expect(open).toHaveAttribute("rel", "noopener noreferrer");
			expect(open).toHaveClass("min-h-14");
			expect(screen.getByText("Pinned product: Tesco Finest Chicken 650g")).toBeInTheDocument();
			expect(screen.getByText("Pinned")).toBeInTheDocument();

			await user.click(screen.getByRole("button", { name: /^Done/ }));
			const saltLink = screen.getByRole("link", { name: /Open at Tesco for salt/i });
			expect(saltLink).toHaveAttribute("href", "https://www.tesco.com/shop/en-GB/search?query=salt");
			expect(screen.queryByText(/Pinned product/i)).not.toBeInTheDocument();
		});

		it("uses the product name when a pin has no label", async () => {
			vi.mocked(api.getProductChoices).mockResolvedValue({
				choices: [{ ...tescoChicken, label: null }],
			});
			const user = userEvent.setup();
			renderSignedIn();
			await screen.findByText(/chicken breast/i);
			await waitFor(() => expect(api.getProductChoices).toHaveBeenCalled());
			await user.click(screen.getByRole("button", { name: "Shop at Tesco" }));
			await user.click(screen.getByRole("button", { name: "Guided" }));
			await doneUntil(user, /chicken breast/i);

			expect(screen.getByText("Pinned product: Tesco product 299608538")).toBeInTheDocument();
		});

		it("ignores an unsafe pinned URL and uses the retailer search URL", async () => {
			vi.mocked(api.getProductChoices).mockResolvedValue({
				choices: [{
					...tescoChicken,
					product: { ...tescoChicken.product, productUrl: "javascript:alert(1)" },
				}],
			});
			const user = userEvent.setup();
			renderSignedIn();
			await screen.findByText(/chicken breast/i);
			await waitFor(() => expect(api.getProductChoices).toHaveBeenCalled());
			await user.click(screen.getByRole("button", { name: "Shop at Tesco" }));
			await user.click(screen.getByRole("button", { name: "Guided" }));
			await doneUntil(user, /chicken breast/i);

			expect(screen.getByRole("link", { name: /Open at Tesco for chicken breast/i })).toHaveAttribute(
				"href",
				"https://www.tesco.com/shop/en-GB/search?query=chicken%20breast",
			);
			expect(screen.queryByText(/Pinned product/i)).not.toBeInTheDocument();
		});

		it("follows the supermarket picker when the item is not pinned there", async () => {
			vi.mocked(api.getProductChoices).mockImplementation(async (retailer) => {
				if (retailer === "tesco") return { choices: [tescoChicken] };
				return { choices: [] };
			});
			const user = userEvent.setup();
			renderSignedIn();
			await screen.findByText(/chicken breast/i);
			await waitFor(() => expect(api.getProductChoices).toHaveBeenCalledWith("tesco"));
			await user.click(screen.getByRole("button", { name: "Shop at Tesco" }));
			await user.click(screen.getByRole("button", { name: "Guided" }));
			await doneUntil(user, /chicken breast/i);

			await user.selectOptions(screen.getByRole("combobox", { name: /Supermarket/i }), "sainsburys");
			await waitFor(() => expect(api.getProductChoices).toHaveBeenCalledWith("sainsburys"));

			expect(screen.getByRole("link", { name: /Open at Sainsbury's for chicken breast/i })).toHaveAttribute(
				"href",
				"https://www.sainsburys.co.uk/gol-ui/SearchResults/chicken%20breast",
			);
			expect(screen.queryByText(/Pinned product/i)).not.toBeInTheDocument();
		});

		it("uses search links when signed out", async () => {
			vi.mocked(api.getMe).mockRejectedValue(new Error("Not authenticated"));
			const user = userEvent.setup();
			render(
				<AuthProvider>
					<ShoppingList planId={1} />
				</AuthProvider>,
			);
			await screen.findByText(/chicken breast/i);
			await user.click(screen.getByRole("button", { name: "Shop at Tesco" }));
			await user.click(screen.getByRole("button", { name: "Guided" }));

			expect(api.getProductChoices).not.toHaveBeenCalled();
			expect(screen.getByRole("link", { name: /Open at Tesco for onions/i })).toHaveAttribute(
				"href",
				"https://www.tesco.com/shop/en-GB/search?query=onions",
			);
		});
	});

	describe("copy and share", () => {
		it("copies the visible list, including pantry items until they are hidden", async () => {
			const user = userEvent.setup();
			const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
			render(<ShoppingList planId={1} />);
			await openGuided(user);

			await user.click(screen.getByRole("button", { name: "Copy list" }));
			await waitFor(() => expect(writeText).toHaveBeenCalled());
			const copied = String(writeText.mock.calls[0][0]);
			expect(copied).toContain("Shopping List - 2 portions");
			expect(copied).toContain("500 g chicken breast");
			expect(copied).toContain("Pantry Items:");
			expect(copied).toContain("salt");
			expect(screen.getByText("List copied")).toBeInTheDocument();

			writeText.mockClear();
			await user.click(screen.getByLabelText(/Hide pantry items/i));
			await user.click(screen.getByRole("button", { name: "Copy list" }));
			await waitFor(() => expect(writeText).toHaveBeenCalled());
			const hidden = String(writeText.mock.calls[0][0]);
			expect(hidden).toContain("chicken breast");
			expect(hidden).not.toContain("salt");
			expect(hidden).not.toContain("Pantry Items:");
		});

		it("shares through the Web Share API", async () => {
			const user = userEvent.setup();
			const share = vi.fn().mockResolvedValue(undefined);
			const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
			Object.defineProperty(navigator, "share", { value: share, configurable: true });

			render(<ShoppingList planId={1} />);
			await openGuided(user);
			await user.click(screen.getByRole("button", { name: "Share list" }));

			await waitFor(() => expect(share).toHaveBeenCalledWith({
				title: "Shopping List - Plan 1",
				text: expect.stringContaining("500 g chicken breast"),
			}));
			expect(writeText).not.toHaveBeenCalled();
			expect(screen.getByText("List shared")).toBeInTheDocument();
		});

		it("leaves the list uncopied when the share sheet is dismissed", async () => {
			const user = userEvent.setup();
			const abort = new Error("dismissed");
			abort.name = "AbortError";
			const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
			const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
			Object.defineProperty(navigator, "share", {
				value: vi.fn().mockRejectedValue(abort),
				configurable: true,
			});

			render(<ShoppingList planId={1} />);
			await openGuided(user);
			await user.click(screen.getByRole("button", { name: "Share list" }));

			await waitFor(() => expect(navigator.share).toHaveBeenCalled());
			expect(writeText).not.toHaveBeenCalled();
			expect(screen.queryByText(/List copied|List shared|Couldn't share/)).not.toBeInTheDocument();
			expect(consoleError).not.toHaveBeenCalled();
			consoleError.mockRestore();
		});

		it("copies the list when sharing fails", async () => {
			const user = userEvent.setup();
			const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
			Object.defineProperty(navigator, "share", {
				value: vi.fn().mockRejectedValue(new Error("unavailable")),
				configurable: true,
			});

			render(<ShoppingList planId={1} />);
			await openGuided(user);
			await user.click(screen.getByRole("button", { name: "Share list" }));

			await waitFor(() => expect(writeText).toHaveBeenCalled());
			expect(screen.getByText("Couldn't share, so the list was copied instead")).toBeInTheDocument();
		});

		it("copies the list when the share API is missing", async () => {
			const user = userEvent.setup();
			const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
			Object.defineProperty(navigator, "share", { value: undefined, configurable: true });

			render(<ShoppingList planId={1} />);
			await openGuided(user);
			await user.click(screen.getByRole("button", { name: "Share list" }));

			await waitFor(() => expect(writeText).toHaveBeenCalled());
			expect(String(writeText.mock.calls[0][0])).toContain("2 onions");
			expect(screen.getByText("Couldn't share, so the list was copied instead")).toBeInTheDocument();
		});

		it("reports a copy failure without throwing", async () => {
			const user = userEvent.setup();
			vi.spyOn(navigator.clipboard, "writeText").mockRejectedValue(new Error("denied"));
			render(<ShoppingList planId={1} />);
			await openGuided(user);
			await user.click(screen.getByRole("button", { name: "Copy list" }));
			expect(await screen.findByText("Could not copy the list")).toBeInTheDocument();
		});
	});

	describe("narrow screens", () => {
		it("opens guided mode by default below the small breakpoint and still allows the checklist", async () => {
			installMatchMedia(true);
			const user = userEvent.setup();
			render(<ShoppingList planId={1} />);
			await screen.findByText(/chicken breast/i);
			expect(screen.queryByRole("heading", { name: /chicken breast/i })).not.toBeInTheDocument();

			await user.click(screen.getByRole("button", { name: "Shop at Tesco" }));
			expect(screen.getByRole("button", { name: "Guided" })).toHaveAttribute("aria-pressed", "true");
			expect(screen.getByRole("heading", { name: /onions/i })).toBeInTheDocument();
			expect(screen.queryByRole("link", { name: /Search Tesco/i })).not.toBeInTheDocument();

			await user.click(screen.getByRole("button", { name: "Checklist" }));
			expect(screen.getAllByRole("link", { name: /Search Tesco/i })).toHaveLength(5);
		});

		it("keeps the checklist as the default shop view on a wide screen", async () => {
			installMatchMedia(false);
			const user = userEvent.setup();
			render(<ShoppingList planId={1} />);
			await openShop(user);
			expect(screen.getByRole("button", { name: "Checklist" })).toHaveAttribute("aria-pressed", "true");
			expect(screen.getAllByRole("link", { name: /Search Tesco/i })).toHaveLength(5);
			expect(screen.queryByRole("link", { name: /Open at Tesco/i })).not.toBeInTheDocument();
		});
	});

	describe("aisle order", () => {
		it("walks produce, then meat, dairy, bakery, frozen, cupboard, other, and pantry last", async () => {
			vi.mocked(api.getShoppingList).mockResolvedValue({
				items: [
					{ name: "cheddar", qty: 1, unit: null, isPantry: false },
					{ name: "bread", qty: 1, unit: null, isPantry: false },
					{ name: "chicken breast", qty: 1, unit: null, isPantry: false },
					{ name: "onions", qty: 1, unit: null, isPantry: false },
					{ name: "unicorn dust", qty: 1, unit: null, isPantry: false },
					{ name: "salt", qty: null, unit: null, isPantry: true },
					{ name: "frozen peas", qty: 1, unit: null, isPantry: false },
					{ name: "rice", qty: 1, unit: null, isPantry: false },
				],
			});
			const user = userEvent.setup();
			render(<ShoppingList planId={1} />);
			await openGuided(user);

			const expected = [
				/onions/i,
				/chicken breast/i,
				/cheddar/i,
				/bread/i,
				/frozen peas/i,
				/rice/i,
				/unicorn dust/i,
				/salt/i,
			];
			for (const name of expected) {
				expect(screen.getByRole("heading", { name })).toBeInTheDocument();
				await user.click(screen.getByRole("button", { name: /^Done/ }));
			}
			expect(screen.getByRole("heading", { name: /Finished/i })).toBeInTheDocument();
		});
	});
});
