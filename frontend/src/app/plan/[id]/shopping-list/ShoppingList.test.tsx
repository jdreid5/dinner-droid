import { describe, expect, it, vi, beforeEach } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import ShoppingList from "./ShoppingList";
import { AuthProvider } from "@/app/context/AuthContext";
import * as api from "@/lib/api";
import { RETAILER_STORAGE_KEY } from "@/lib/retailer";
import { resetGuidedProgressCache } from "@/lib/guidedShopping";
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

describe("ShoppingList", () => {
	beforeEach(() => {
		vi.resetAllMocks();
		resetGuidedProgressCache();
		window.localStorage.clear();
		vi.mocked(api.getShoppingList).mockResolvedValue({ items: mockItems });
		
		Object.defineProperty(global.navigator, "share", {
			value: undefined,
			writable: true,
			configurable: true,
		});
		Object.defineProperty(global.navigator, "clipboard", {
			value: { writeText: vi.fn().mockResolvedValue(undefined) },
			writable: true,
			configurable: true,
		});
	});

	describe("Loading and Error States", () => {
		it("shows loading state initially", () => {
			render(<ShoppingList planId={1} />);
			expect(screen.getByText("Loading...")).toBeInTheDocument();
		});

		it("displays error message when API fails", async () => {
			vi.mocked(api.getShoppingList).mockRejectedValue(new Error("Network error"));

			render(<ShoppingList planId={1} />);

			await waitFor(() => {
				expect(screen.getByText(/Network error/i)).toBeInTheDocument();
			});
		});

		it("shows empty state when no items", async () => {
			vi.mocked(api.getShoppingList).mockResolvedValue({ items: [] });

			render(<ShoppingList planId={1} />);

			await waitFor(() => {
				expect(screen.getByText(/No ingredients found/i)).toBeInTheDocument();
			});
		});
	});

	describe("Item Display", () => {
		it("renders shopping items with quantities and units", async () => {
			render(<ShoppingList planId={1} />);

			await waitFor(() => {
				expect(screen.getByText(/500 g chicken breast/i)).toBeInTheDocument();
				expect(screen.getByText(/2 onions/i)).toBeInTheDocument();
				expect(screen.getByText(/400 g tomatoes/i)).toBeInTheDocument();
			});
		});

		it("renders pantry items in separate section", async () => {
			render(<ShoppingList planId={1} />);

			await waitFor(() => {
				expect(screen.getByText("Pantry Ingredients")).toBeInTheDocument();
				expect(screen.getByText("salt")).toBeInTheDocument();
				expect(screen.getByText("pepper")).toBeInTheDocument();
			});
		});

		it("allows checking/unchecking items", async () => {
			const user = userEvent.setup();
			render(<ShoppingList planId={1} />);

			await waitFor(() => {
				expect(screen.getByText(/chicken breast/i)).toBeInTheDocument();
			});

			const checkbox = screen.getAllByRole("checkbox")[0];
			expect(checkbox).not.toBeChecked();

			await user.click(checkbox);
			expect(checkbox).toBeChecked();

			await user.click(checkbox);
			expect(checkbox).not.toBeChecked();
		});
	});

	describe("Shop Mode", () => {
		it("toggles shop mode on and off", async () => {
			const user = userEvent.setup();
			render(<ShoppingList planId={1} />);

			await waitFor(() => {
				expect(screen.getByText(/chicken breast/i)).toBeInTheDocument();
			});

			const shopButton = screen.getByRole("button", { name: /Shop at Tesco/i });
			await user.click(shopButton);

			expect(screen.getByRole("button", { name: /Exit Shop Mode/i })).toBeInTheDocument();
			expect(screen.getAllByText("Search")).toHaveLength(5);

			await user.click(screen.getByRole("button", { name: /Exit Shop Mode/i }));
			expect(screen.getByRole("button", { name: /Shop at Tesco/i })).toBeInTheDocument();
		});

		it("renders search links for each item in shop mode", async () => {
			const user = userEvent.setup();
			render(<ShoppingList planId={1} />);

			await waitFor(() => {
				expect(screen.getByText(/chicken breast/i)).toBeInTheDocument();
			});

			await user.click(screen.getByRole("button", { name: /Shop at Tesco/i }));

			const searchLinks = screen.getAllByRole("link", { name: /Search/i });
			expect(searchLinks).toHaveLength(5);
			expect(searchLinks[0]).toHaveAttribute("href", expect.stringContaining("tesco.com"));
			expect(searchLinks[0]).toHaveAttribute("target", "_blank");
		});

		it("shows progress counter in shop mode", async () => {
			const user = userEvent.setup();
			render(<ShoppingList planId={1} />);

			await waitFor(() => {
				expect(screen.getByText(/chicken breast/i)).toBeInTheDocument();
			});

			await user.click(screen.getByRole("button", { name: /Shop at Tesco/i }));

			await waitFor(() => {
				expect(screen.getByText("Progress: 0 of 5 items checked")).toBeInTheDocument();
			});

			const chickenLabel = screen.getByText(/500 g chicken breast/i).closest("label");
			const checkbox = chickenLabel!.querySelector('input[type="checkbox"]');
			await user.click(checkbox!);

			await waitFor(() => {
				expect(screen.getByText("Progress: 1 of 5 items checked")).toBeInTheDocument();
			});
		});

		it("updates progress counter when items are checked", async () => {
			const user = userEvent.setup();
			render(<ShoppingList planId={1} />);

			await waitFor(() => {
				expect(screen.getByText(/chicken breast/i)).toBeInTheDocument();
			});

			await user.click(screen.getByRole("button", { name: /Shop at Tesco/i }));

			await waitFor(() => {
				expect(screen.getByText("Progress: 0 of 5 items checked")).toBeInTheDocument();
			});

			const chickenLabel = screen.getByText(/500 g chicken breast/i).closest("label");
			const chickenCheckbox = chickenLabel!.querySelector('input[type="checkbox"]');
			
			const onionsLabel = screen.getByText(/2 onions/i).closest("label");
			const onionsCheckbox = onionsLabel!.querySelector('input[type="checkbox"]');
			
			await user.click(chickenCheckbox!);
			await user.click(onionsCheckbox!);

			await waitFor(() => {
				expect(screen.getByText("Progress: 2 of 5 items checked")).toBeInTheDocument();
			});
		});
	});

	describe("Supermarket Picker", () => {
		it("defaults to Tesco with an accessible labelled select containing all 6 supermarkets", async () => {
			render(<ShoppingList planId={1} />);

			await waitFor(() => {
				expect(screen.getByText(/chicken breast/i)).toBeInTheDocument();
			});

			const select = screen.getByRole("combobox", { name: /Supermarket/i });
			expect(select).toHaveValue("tesco");
			expect(screen.getByLabelText(/Supermarket/i)).toBe(select);

			const options = Array.from(select.querySelectorAll("option")).map((o) => ({
				value: o.value,
				label: o.textContent,
			}));
			expect(options).toEqual([
				{ value: "tesco", label: "Tesco" },
				{ value: "sainsburys", label: "Sainsbury's" },
				{ value: "ocado", label: "Ocado" },
				{ value: "asda", label: "Asda" },
				{ value: "morrisons", label: "Morrisons" },
				{ value: "waitrose", label: "Waitrose" },
			]);
			expect(screen.getByRole("button", { name: "Shop at Tesco" })).toBeInTheDocument();
		});

		it("updates the 'Shop at X' button label when the supermarket changes", async () => {
			const user = userEvent.setup();
			render(<ShoppingList planId={1} />);

			await waitFor(() => {
				expect(screen.getByText(/chicken breast/i)).toBeInTheDocument();
			});

			const select = screen.getByRole("combobox", { name: /Supermarket/i });

			await user.selectOptions(select, "sainsburys");
			expect(select).toHaveValue("sainsburys");
			expect(screen.getByRole("button", { name: "Shop at Sainsbury's" })).toBeInTheDocument();

			await user.selectOptions(select, "waitrose");
			expect(select).toHaveValue("waitrose");
			expect(screen.getByRole("button", { name: "Shop at Waitrose" })).toBeInTheDocument();
		});

		it("updates every item link and shop banner when switching supermarkets in shop mode", async () => {
			const user = userEvent.setup();
			render(<ShoppingList planId={1} />);

			await waitFor(() => {
				expect(screen.getByText(/chicken breast/i)).toBeInTheDocument();
			});

			await user.click(screen.getByRole("button", { name: "Shop at Tesco" }));

			const initialLinks = screen.getAllByRole("link", { name: /Search/i });
			expect(initialLinks).toHaveLength(5);
			expect(initialLinks[0]).toHaveAttribute(
				"href",
				"https://www.tesco.com/shop/en-GB/search?query=onions"
			);
			expect(initialLinks[0]).toHaveAttribute("aria-label", "Search Tesco for onions");

			const select = screen.getByRole("combobox", { name: /Supermarket/i });

			await user.selectOptions(select, "sainsburys");
			let updatedLinks = screen.getAllByRole("link", { name: /Search/i });
			expect(updatedLinks).toHaveLength(5);
			expect(updatedLinks[0]).toHaveAttribute(
				"href",
				"https://www.sainsburys.co.uk/gol-ui/SearchResults/onions"
			);
			expect(updatedLinks[1]).toHaveAttribute(
				"href",
				"https://www.sainsburys.co.uk/gol-ui/SearchResults/tomatoes"
			);
			expect(updatedLinks[4]).toHaveAttribute(
				"href",
				"https://www.sainsburys.co.uk/gol-ui/SearchResults/pepper"
			);
			expect(updatedLinks[0]).toHaveAttribute("aria-label", "Search Sainsbury's for onions");

			await user.selectOptions(select, "ocado");
			updatedLinks = screen.getAllByRole("link", { name: /Search/i });
			expect(updatedLinks[0]).toHaveAttribute(
				"href",
				"https://www.ocado.com/search?q=onions"
			);

			await user.selectOptions(select, "asda");
			updatedLinks = screen.getAllByRole("link", { name: /Search/i });
			expect(updatedLinks[0]).toHaveAttribute(
				"href",
				"https://groceries.asda.com/search/onions"
			);

			await user.selectOptions(select, "morrisons");
			updatedLinks = screen.getAllByRole("link", { name: /Search/i });
			expect(updatedLinks[0]).toHaveAttribute(
				"href",
				"https://groceries.morrisons.com/search?q=onions"
			);

			await user.selectOptions(select, "waitrose");
			updatedLinks = screen.getAllByRole("link", { name: /Search/i });
			expect(updatedLinks[0]).toHaveAttribute(
				"href",
				"https://www.waitrose.com/ecom/shop/search?searchTerm=onions"
			);

			await user.click(screen.getByRole("button", { name: "Exit Shop Mode" }));
			expect(screen.getByRole("button", { name: "Shop at Waitrose" })).toBeInTheDocument();
		});

		it("persists the selected supermarket in localStorage and restores it on reload", async () => {
			const user = userEvent.setup();
			const { unmount } = render(<ShoppingList planId={1} />);

			await waitFor(() => {
				expect(screen.getByText(/chicken breast/i)).toBeInTheDocument();
			});

			const select = screen.getByRole("combobox", { name: /Supermarket/i });
			await user.selectOptions(select, "ocado");

			expect(window.localStorage.getItem(RETAILER_STORAGE_KEY)).toBe("ocado");

			// Simulate page reload by unmounting and remounting
			unmount();
			render(<ShoppingList planId={1} />);

			await waitFor(() => {
				expect(screen.getByText(/chicken breast/i)).toBeInTheDocument();
			});

			expect(screen.getByRole("combobox", { name: /Supermarket/i })).toHaveValue("ocado");
			const shopButton = screen.getByRole("button", { name: "Shop at Ocado" });
			expect(shopButton).toBeInTheDocument();

			await user.click(shopButton);
			const searchLinks = screen.getAllByRole("link", { name: /Search/i });
			expect(searchLinks).toHaveLength(5);
			expect(searchLinks[0]).toHaveAttribute(
				"href",
				"https://www.ocado.com/search?q=onions"
			);
		});

		it("falls back to Tesco if localStorage contains an invalid value", async () => {
			window.localStorage.setItem(RETAILER_STORAGE_KEY, "nonexistent-store");

			render(<ShoppingList planId={1} />);

			await waitFor(() => {
				expect(screen.getByText(/chicken breast/i)).toBeInTheDocument();
			});

			expect(screen.getByRole("combobox", { name: /Supermarket/i })).toHaveValue("tesco");
			expect(screen.getByRole("button", { name: "Shop at Tesco" })).toBeInTheDocument();
		});

		it("still works in-session when localStorage throws", async () => {
			const getItemSpy = vi
				.spyOn(Storage.prototype, "getItem")
				.mockImplementation(() => {
					throw new Error("Storage disabled");
				});
			const setItemSpy = vi
				.spyOn(Storage.prototype, "setItem")
				.mockImplementation(() => {
					throw new Error("Storage disabled");
				});

			const user = userEvent.setup();
			render(<ShoppingList planId={1} />);

			await waitFor(() => {
				expect(screen.getByText(/chicken breast/i)).toBeInTheDocument();
			});

			const select = screen.getByRole("combobox", { name: /Supermarket/i });
			expect(select).toHaveValue("tesco");

			await user.selectOptions(select, "morrisons");
			expect(select).toHaveValue("morrisons");
			expect(screen.getByRole("button", { name: "Shop at Morrisons" })).toBeInTheDocument();

			getItemSpy.mockRestore();
			setItemSpy.mockRestore();
		});

		it("syncs when the preference changes in another tab via storage event", async () => {
			render(<ShoppingList planId={1} />);

			await waitFor(() => {
				expect(screen.getByText(/chicken breast/i)).toBeInTheDocument();
			});

			window.localStorage.setItem(RETAILER_STORAGE_KEY, "asda");
			act(() => {
				window.dispatchEvent(
					new StorageEvent("storage", { key: RETAILER_STORAGE_KEY, newValue: "asda" })
				);
			});

			expect(screen.getByRole("combobox", { name: /Supermarket/i })).toHaveValue("asda");
			expect(screen.getByRole("button", { name: "Shop at Asda" })).toBeInTheDocument();
		});

		it("is keyboard focusable via Tab", async () => {
			const user = userEvent.setup();
			render(<ShoppingList planId={1} />);

			await waitFor(() => {
				expect(screen.getByText(/chicken breast/i)).toBeInTheDocument();
			});

			const select = screen.getByRole("combobox", { name: /Supermarket/i });
			const shopButton = screen.getByRole("button", { name: "Shop at Tesco" });
			shopButton.focus();
			await user.tab();
			expect(select).toHaveFocus();
		});
	});

	describe("Hide Pantry Items", () => {
		it("shows hide pantry checkbox when pantry items exist", async () => {
			render(<ShoppingList planId={1} />);

			await waitFor(() => {
				expect(screen.getByText("Pantry Ingredients")).toBeInTheDocument();
			});

			expect(screen.getByLabelText(/Hide pantry items/i)).toBeInTheDocument();
		});

		it("hides pantry section when checkbox is checked", async () => {
			const user = userEvent.setup();
			render(<ShoppingList planId={1} />);

			await waitFor(() => {
				expect(screen.getByText("Pantry Ingredients")).toBeInTheDocument();
			});

			await user.click(screen.getByLabelText(/Hide pantry items/i));

			expect(screen.queryByText("Pantry Ingredients")).not.toBeInTheDocument();
			expect(screen.queryByText("salt")).not.toBeInTheDocument();
		});

		it("adjusts progress count when pantry items are hidden", async () => {
			const user = userEvent.setup();
			render(<ShoppingList planId={1} />);

			await waitFor(() => {
				expect(screen.getByText("Pantry Ingredients")).toBeInTheDocument();
			});

			await user.click(screen.getByRole("button", { name: /Shop at Tesco/i }));
			expect(screen.getByText("Progress: 0 of 5 items checked")).toBeInTheDocument();

			await user.click(screen.getByLabelText(/Hide pantry items/i));
			expect(screen.getByText("Progress: 0 of 3 items checked")).toBeInTheDocument();
		});

		it("does not show hide pantry checkbox when no pantry items", async () => {
			vi.mocked(api.getShoppingList).mockResolvedValue({
				items: mockItems.filter(i => !i.isPantry),
			});

			render(<ShoppingList planId={1} />);

			await waitFor(() => {
				expect(screen.getByText(/chicken breast/i)).toBeInTheDocument();
			});

			expect(screen.queryByLabelText(/Hide pantry items/i)).not.toBeInTheDocument();
		});
	});

	describe("Share and Copy", () => {
		it("shows Share button when navigator.share is available", async () => {
			Object.defineProperty(global.navigator, "share", {
				value: vi.fn(),
				writable: true,
				configurable: true,
			});

			render(<ShoppingList planId={1} />);

			await waitFor(() => {
				expect(screen.getByText(/chicken breast/i)).toBeInTheDocument();
			});

			expect(screen.getByRole("button", { name: /Share/i })).toBeInTheDocument();
		});

		it("shows Copy or Share button based on navigator.share availability", async () => {
			render(<ShoppingList planId={1} />);

			await waitFor(() => {
				expect(screen.getByText(/chicken breast/i)).toBeInTheDocument();
			});

			const shareButton = screen.queryByRole("button", { name: /Share/i });
			const copyButton = screen.queryByRole("button", { name: /Copy/i });
			
			expect(shareButton || copyButton).toBeInTheDocument();
		});

		it("calls navigator.share with correct data", async () => {
			const mockShare = vi.fn().mockResolvedValue(undefined);
			Object.defineProperty(global.navigator, "share", {
				value: mockShare,
				writable: true,
				configurable: true,
			});

			const user = userEvent.setup();
			render(<ShoppingList planId={1} />);

			await waitFor(() => {
				expect(screen.getByText(/chicken breast/i)).toBeInTheDocument();
			});

			await user.click(screen.getByRole("button", { name: /Share/i }));

			expect(mockShare).toHaveBeenCalledWith({
				title: "Shopping List - Plan 1",
				text: expect.stringContaining("Shopping List - 2 portions"),
			});
		});

		it("handles AbortError when user cancels share", async () => {
			const abortError = new Error("Share cancelled");
			abortError.name = "AbortError";
			const mockShare = vi.fn().mockRejectedValue(abortError);
			const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
			
			Object.defineProperty(global.navigator, "share", {
				value: mockShare,
				writable: true,
				configurable: true,
			});

			const user = userEvent.setup();
			render(<ShoppingList planId={1} />);

			await waitFor(() => {
				expect(screen.getByText(/chicken breast/i)).toBeInTheDocument();
			});

			await user.click(screen.getByRole("button", { name: /Share/i }));

			await waitFor(() => {
				expect(consoleError).toHaveBeenCalled();
			});

			consoleError.mockRestore();
		});

		it("share/copy button is clickable and doesn't throw errors", async () => {
			const mockWriteText = vi.fn().mockResolvedValue(undefined);
			const mockShare = vi.fn().mockResolvedValue(undefined);
			
			Object.defineProperty(global.navigator, "clipboard", {
				value: { writeText: mockWriteText },
				writable: true,
				configurable: true,
			});
			Object.defineProperty(global.navigator, "share", {
				value: mockShare,
				writable: true,
				configurable: true,
			});

			const user = userEvent.setup();
			render(<ShoppingList planId={1} />);

			await waitFor(() => {
				expect(screen.getByText(/chicken breast/i)).toBeInTheDocument();
			});

			const button = screen.getByRole("button", { name: /Copy|Share/i });
			
			await expect(user.click(button)).resolves.not.toThrow();
			
			await waitFor(() => {
				expect(mockWriteText.mock.calls.length + mockShare.mock.calls.length).toBeGreaterThan(0);
			});
		});
	});

	describe("Portions Control", () => {
		it("increases portions when + button clicked", async () => {
			const user = userEvent.setup();
			render(<ShoppingList planId={1} />);

			await waitFor(() => {
				expect(screen.getByText(/chicken breast/i)).toBeInTheDocument();
			});

			const incrementButton = screen.getByRole("button", { name: /Increase portions/i });
			await user.click(incrementButton);

			await waitFor(() => {
				expect(api.getShoppingList).toHaveBeenCalledWith(1, 3);
			});
		});

		it("decreases portions when - button clicked", async () => {
			const user = userEvent.setup();
			render(<ShoppingList planId={1} />);

			await waitFor(() => {
				expect(screen.getByText(/chicken breast/i)).toBeInTheDocument();
			});

			const decrementButton = screen.getByRole("button", { name: /Decrease portions/i });
			await user.click(decrementButton);

			await waitFor(() => {
				expect(api.getShoppingList).toHaveBeenCalledWith(1, 1);
			});
		});

		it("disables - button at minimum portions", async () => {
			render(<ShoppingList planId={1} />);

			await waitFor(() => {
				expect(screen.getByText(/chicken breast/i)).toBeInTheDocument();
			});

			const user = userEvent.setup();
			const decrementButton = screen.getByRole("button", { name: /Decrease portions/i });
			
			await user.click(decrementButton);
			await waitFor(() => {
				expect(decrementButton).toBeDisabled();
			});
		});

		it("disables + button at maximum portions", async () => {
			const user = userEvent.setup();
			render(<ShoppingList planId={1} />);

			await waitFor(() => {
				expect(screen.getByText(/chicken breast/i)).toBeInTheDocument();
			});

			const incrementButton = screen.getByRole("button", { name: /Increase portions/i });
			
			for (let i = 0; i < 8; i++) {
				await user.click(incrementButton);
			}

			await waitFor(() => {
				expect(incrementButton).toBeDisabled();
			});
		});
	});

	describe("CSV Export", () => {
		it("shows Export CSV button", async () => {
			render(<ShoppingList planId={1} />);

			await waitFor(() => {
				expect(screen.getByText(/chicken breast/i)).toBeInTheDocument();
			});

			expect(screen.getByRole("button", { name: /Export CSV/i })).toBeInTheDocument();
		});

		it("disables export buttons when loading", () => {
			render(<ShoppingList planId={1} />);

			const exportButton = screen.getByRole("button", { name: /Export CSV/i });
			expect(exportButton).toBeDisabled();
		});

		it("disables export buttons when error", async () => {
			vi.mocked(api.getShoppingList).mockRejectedValue(new Error("Network error"));

			render(<ShoppingList planId={1} />);

			await waitFor(() => {
				expect(screen.getByText(/Network error/i)).toBeInTheDocument();
			});

			const exportButton = screen.getByRole("button", { name: /Export CSV/i });
			expect(exportButton).toBeDisabled();
		});
	});

	describe("Product Pinning (Shop Mode)", () => {
		const tescoChickenChoice: ProductChoice = {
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

		function renderWithAuth(signedIn: boolean) {
			if (signedIn) {
				vi.mocked(api.getMe).mockResolvedValue({
					user: { id: 1, email: "cook@example.com", name: "Cook" },
				});
			} else {
				vi.mocked(api.getMe).mockRejectedValue(new Error("Not authenticated"));
			}
			return render(
				<AuthProvider>
					<ShoppingList planId={1} />
				</AuthProvider>,
			);
		}

		it("links to the pinned product URL when present and falls back to the search URL otherwise", async () => {
			vi.mocked(api.getProductChoices).mockResolvedValue({
				choices: [tescoChickenChoice],
			});

			const user = userEvent.setup();
			renderWithAuth(true);

			await waitFor(() => {
				expect(screen.getByText(/chicken breast/i)).toBeInTheDocument();
			});
			await waitFor(() => {
				expect(api.getProductChoices).toHaveBeenCalledWith("tesco");
			});

			await user.click(screen.getByRole("button", { name: "Shop at Tesco" }));

			// Chicken breast uses pinned product URL and shows Pinned badge + Change/Clear actions
			const pinnedLink = screen.getByRole("link", {
				name: /Open pinned Tesco product for chicken breast/i,
			});
			expect(pinnedLink).toHaveAttribute(
				"href",
				"https://www.tesco.com/groceries/en-GB/products/299608538",
			);
			expect(pinnedLink).toHaveAttribute("target", "_blank");
			expect(pinnedLink).toHaveTextContent("Tesco Finest Chicken 650g");
			expect(screen.getByText("Pinned")).toBeInTheDocument();
			expect(
				screen.getByRole("button", { name: "Change pinned Tesco product for chicken breast" }),
			).toBeInTheDocument();
			expect(
				screen.getByRole("button", { name: "Clear pinned Tesco product for chicken breast" }),
			).toBeInTheDocument();

			// Onions (unpinned) falls back to the Tesco search URL and shows Pin product button
			const onionSearchLink = screen.getByRole("link", {
				name: "Search Tesco for onions",
			});
			expect(onionSearchLink).toHaveAttribute(
				"href",
				"https://www.tesco.com/shop/en-GB/search?query=onions",
			);
			expect(
				screen.getByRole("button", { name: "Pin Tesco product for onions" }),
			).toBeInTheDocument();
		});

		it("switches between retailer-specific pins and fallback search URLs when changing supermarket", async () => {
			vi.mocked(api.getProductChoices).mockImplementation(async (retailer) => {
				if (retailer === "tesco") {
					return { choices: [tescoChickenChoice] };
				}
				return { choices: [] };
			});

			const user = userEvent.setup();
			renderWithAuth(true);

			await waitFor(() => {
				expect(screen.getByText(/chicken breast/i)).toBeInTheDocument();
			});
			await waitFor(() => {
				expect(api.getProductChoices).toHaveBeenCalledWith("tesco");
			});

			await user.click(screen.getByRole("button", { name: "Shop at Tesco" }));
			expect(
				screen.getByRole("link", { name: /Open pinned Tesco product for chicken breast/i }),
			).toBeInTheDocument();

			await user.selectOptions(
				screen.getByRole("combobox", { name: /Supermarket/i }),
				"sainsburys",
			);

			await waitFor(() => {
				expect(api.getProductChoices).toHaveBeenCalledWith("sainsburys");
			});

			// Now falls back to Sainsbury's search URL for chicken breast
			const fallbackLink = screen.getByRole("link", {
				name: "Search Sainsbury's for chicken breast",
			});
			expect(fallbackLink).toHaveAttribute(
				"href",
				"https://www.sainsburys.co.uk/gol-ui/SearchResults/chicken%20breast",
			);
		});

		it("allows pinning a product URL with optional label, changing it, and clearing it", async () => {
			vi.mocked(api.getProductChoices).mockResolvedValue({ choices: [] });
			vi.mocked(api.upsertProductChoice)
				.mockResolvedValueOnce({ choice: tescoChickenChoice })
				.mockResolvedValueOnce({
					choice: {
						...tescoChickenChoice,
						label: "Organic Chicken",
						product: {
							id: 2,
							productId: "323315727",
							name: "Tesco product 323315727",
							productUrl: "https://www.tesco.com/shop/en-GB/products/323315727",
						},
					},
				});
			vi.mocked(api.clearProductChoice).mockResolvedValue({
				ok: true,
				ingredientId: 101,
				retailerSlug: "tesco",
			});

			const user = userEvent.setup();
			renderWithAuth(true);

			await waitFor(() => {
				expect(screen.getByText(/chicken breast/i)).toBeInTheDocument();
			});
			await waitFor(() => {
				expect(api.getProductChoices).toHaveBeenCalledWith("tesco");
			});

			await user.click(screen.getByRole("button", { name: "Shop at Tesco" }));

			// Open pin editor and verify URL input gets focus
			const pinBtn = screen.getByRole("button", {
				name: "Pin Tesco product for chicken breast",
			});
			await user.click(pinBtn);

			const urlInput = screen.getByLabelText("Tesco product URL");
			const labelInput = screen.getByLabelText("Label (optional)");
			expect(urlInput).toHaveFocus();

			await user.type(urlInput, "https://www.tesco.com/groceries/en-GB/products/299608538");
			await user.type(labelInput, "Tesco Finest Chicken 650g");
			await user.click(screen.getByRole("button", { name: "Save pin" }));

			await waitFor(() => {
				expect(api.upsertProductChoice).toHaveBeenCalledWith({
					ingredientId: 101,
					retailerSlug: "tesco",
					productUrl: "https://www.tesco.com/groceries/en-GB/products/299608538",
					label: "Tesco Finest Chicken 650g",
				});
			});

			expect(
				screen.getByRole("link", { name: /Open pinned Tesco product for chicken breast/i }),
			).toHaveAttribute("href", "https://www.tesco.com/groceries/en-GB/products/299608538");

			// Change the pinned product
			await user.click(
				screen.getByRole("button", { name: "Change pinned Tesco product for chicken breast" }),
			);
			const editUrlInput = screen.getByLabelText("Tesco product URL");
			expect(editUrlInput).toHaveValue(
				"https://www.tesco.com/groceries/en-GB/products/299608538",
			);
			await user.clear(editUrlInput);
			await user.type(editUrlInput, "https://www.tesco.com/shop/en-GB/products/323315727");
			const editLabelInput = screen.getByLabelText("Label (optional)");
			await user.clear(editLabelInput);
			await user.type(editLabelInput, "Organic Chicken");
			await user.click(screen.getByRole("button", { name: "Save pin" }));

			await waitFor(() => {
				expect(
					screen.getByRole("link", { name: /Open pinned Tesco product for chicken breast/i }),
				).toHaveAttribute("href", "https://www.tesco.com/shop/en-GB/products/323315727");
			});

			// Clear the pin and verify fallback to search URL
			await user.click(
				screen.getByRole("button", { name: "Clear pinned Tesco product for chicken breast" }),
			);

			await waitFor(() => {
				expect(api.clearProductChoice).toHaveBeenCalledWith(101, "tesco");
			});
			expect(
				screen.getByRole("link", { name: "Search Tesco for chicken breast" }),
			).toHaveAttribute(
				"href",
				"https://www.tesco.com/shop/en-GB/search?query=chicken%20breast",
			);
		});

		it("shows accessible validation errors and closes editor on Escape restoring focus", async () => {
			vi.mocked(api.getProductChoices).mockResolvedValue({ choices: [] });
			vi.mocked(api.upsertProductChoice).mockRejectedValue(
				new api.ApiError("URL host does not belong to Tesco", 400, "Bad Request", "{}"),
			);

			const user = userEvent.setup();
			renderWithAuth(true);

			await waitFor(() => {
				expect(screen.getByText(/chicken breast/i)).toBeInTheDocument();
			});
			await waitFor(() => {
				expect(api.getProductChoices).toHaveBeenCalledWith("tesco");
			});

			await user.click(screen.getByRole("button", { name: "Shop at Tesco" }));

			const pinBtn = screen.getByRole("button", {
				name: "Pin Tesco product for chicken breast",
			});
			await user.click(pinBtn);

			const urlInput = screen.getByLabelText("Tesco product URL");
			await user.type(urlInput, "https://www.ocado.com/products/chicken/57453011");
			await user.click(screen.getByRole("button", { name: "Save pin" }));

			await waitFor(() => {
				expect(screen.getByRole("alert")).toHaveTextContent(
					"URL host does not belong to Tesco",
				);
			});
			expect(urlInput).toHaveAttribute("aria-invalid", "true");

			// Pressing Escape closes the form and returns focus to the trigger button
			await user.keyboard("{Escape}");
			expect(screen.queryByLabelText("Tesco product URL")).not.toBeInTheDocument();
			await waitFor(() => {
				expect(pinBtn).toHaveFocus();
			});
		});

		it("shows current search behaviour with no pin buttons and a login prompt when logged out", async () => {
			const user = userEvent.setup();
			renderWithAuth(false);

			await waitFor(() => {
				expect(screen.getByText(/chicken breast/i)).toBeInTheDocument();
			});

			await user.click(screen.getByRole("button", { name: "Shop at Tesco" }));

			expect(api.getProductChoices).not.toHaveBeenCalled();
			expect(screen.queryByRole("button", { name: /Pin Tesco product/i })).not.toBeInTheDocument();
			expect(screen.getAllByRole("link", { name: /Search/i })).toHaveLength(5);
			expect(screen.getByRole("link", { name: "Log in" })).toHaveAttribute("href", "/login");
		});

		it("hides pin UI gracefully if product-choices API responds with 401", async () => {
			vi.mocked(api.getProductChoices).mockRejectedValue(
				new api.ApiError("Please log in to continue.", 401, "Unauthorized", "{}"),
			);

			const user = userEvent.setup();
			renderWithAuth(true);

			await waitFor(() => {
				expect(screen.getByText(/chicken breast/i)).toBeInTheDocument();
			});
			await waitFor(() => {
				expect(api.getProductChoices).toHaveBeenCalled();
			});

			await user.click(screen.getByRole("button", { name: "Shop at Tesco" }));

			expect(screen.queryByRole("button", { name: /Pin Tesco product/i })).not.toBeInTheDocument();
			expect(screen.getAllByRole("link", { name: /Search/i })).toHaveLength(5);
		});

		it("falls back to search URL if a choice ever had a non-https URL", async () => {
			vi.mocked(api.getProductChoices).mockResolvedValue({
				choices: [
					{
						...tescoChickenChoice,
						product: {
							...tescoChickenChoice.product,
							productUrl: "javascript:alert(1)",
						},
					},
				],
			});

			const user = userEvent.setup();
			renderWithAuth(true);

			await waitFor(() => {
				expect(screen.getByText(/chicken breast/i)).toBeInTheDocument();
			});
			await waitFor(() => {
				expect(api.getProductChoices).toHaveBeenCalled();
			});

			await user.click(screen.getByRole("button", { name: "Shop at Tesco" }));

			expect(
				screen.getByRole("link", { name: "Search Tesco for chicken breast" }),
			).toHaveAttribute(
				"href",
				"https://www.tesco.com/shop/en-GB/search?query=chicken%20breast",
			);
		});
	});

	describe("aisle grouping", () => {
		function checkboxFor(name: RegExp) {
			const box = screen.getByText(name).closest("label")?.querySelector('input[type="checkbox"]');
			if (!(box instanceof HTMLInputElement)) {
				throw new Error(`No checkbox for ${name}`);
			}
			return box;
		}

		it("groups the default list under aisle headings and hides empty aisles", async () => {
			render(<ShoppingList planId={1} />);
			await screen.findByText(/2 onions/i);

			expect(screen.getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent)).toEqual([
				"Add an extra",
				"Fruit and veg",
				"Meat and fish",
				"Pantry Ingredients",
			]);
			const text = document.body.textContent ?? "";
			expect(text.indexOf("2 onions")).toBeLessThan(text.indexOf("400 g tomatoes"));
			expect(text.indexOf("400 g tomatoes")).toBeLessThan(text.indexOf("500 g chicken breast"));
		});

		it("keeps aisle headings in shop mode and hides the pantry section", async () => {
			vi.mocked(api.getShoppingList).mockResolvedValue({
				items: [
					{ name: "rice", qty: 1, unit: null, isPantry: false },
					{ name: "cheddar", qty: 1, unit: null, isPantry: false },
					{ name: "tomatoes", qty: 1, unit: null, isPantry: false },
					{ name: "unicorn dust", qty: 1, unit: null, isPantry: false },
					{ name: "chicken breast", qty: 1, unit: null, isPantry: false },
					{ name: "onions", qty: 1, unit: null, isPantry: false },
					{ name: "salt", qty: null, unit: null, isPantry: true },
				],
			});
			const user = userEvent.setup();
			render(<ShoppingList planId={1} />);
			await screen.findByRole("heading", { name: "Fruit and veg" });

			const headings = () => screen.getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent);
			expect(headings()).toEqual([
				"Add an extra",
				"Fruit and veg",
				"Meat and fish",
				"Dairy and eggs",
				"Store cupboard",
				"Other",
				"Pantry Ingredients",
			]);
			expect(screen.queryByRole("heading", { name: "Bakery" })).not.toBeInTheDocument();
			expect(screen.queryByRole("heading", { name: "Frozen" })).not.toBeInTheDocument();
			const text = document.body.textContent ?? "";
			const fruit = text.slice(text.indexOf("Fruit and veg"), text.indexOf("Meat and fish"));
			expect(fruit.indexOf("tomatoes")).toBeLessThan(fruit.indexOf("onions"));

			await user.click(screen.getByRole("button", { name: "Shop at Tesco" }));
			expect(headings()).toEqual([
				"Add an extra",
				"Fruit and veg",
				"Meat and fish",
				"Dairy and eggs",
				"Store cupboard",
				"Other",
				"Pantry Ingredients",
			]);
			expect(screen.getAllByRole("link", { name: /Search Tesco/i })).toHaveLength(7);

			await user.click(screen.getByLabelText(/Hide pantry items/i));
			expect(screen.queryByRole("heading", { name: "Pantry Ingredients" })).not.toBeInTheDocument();
			expect(screen.queryByText("salt")).not.toBeInTheDocument();
			expect(screen.getByRole("heading", { name: "Fruit and veg" })).toBeInTheDocument();
		});

		it("keeps a ticked default-list item checked after a remount", async () => {
			const user = userEvent.setup();
			const first = render(<ShoppingList planId={42} />);
			await screen.findByText(/2 onions/i);

			await user.click(checkboxFor(/2 onions/i));
			expect(checkboxFor(/2 onions/i)).toBeChecked();
			expect(window.localStorage.getItem("dd_guided_progress_42")).toContain("onions|");

			first.unmount();
			resetGuidedProgressCache();
			render(<ShoppingList planId={42} />);
			await screen.findByText(/2 onions/i);

			expect(checkboxFor(/2 onions/i)).toBeChecked();
			expect(checkboxFor(/500 g chicken breast/i)).not.toBeChecked();
		});

		it("keeps ticks on items from different aisles when entering shop mode", async () => {
			const user = userEvent.setup();
			render(<ShoppingList planId={7} />);
			await screen.findByText(/2 onions/i);

			await user.click(checkboxFor(/2 onions/i));
			await user.click(checkboxFor(/500 g chicken breast/i));
			const stored = window.localStorage.getItem("dd_guided_progress_7") ?? "";
			expect(stored).toContain("onions|");
			expect(stored).toContain("chicken breast|g");

			await user.click(screen.getByRole("button", { name: "Shop at Tesco" }));
			expect(checkboxFor(/2 onions/i)).toBeChecked();
			expect(checkboxFor(/500 g chicken breast/i)).toBeChecked();
			expect(checkboxFor(/400 g tomatoes/i)).not.toBeChecked();
			expect(screen.getByText("Progress: 2 of 5 items checked")).toBeInTheDocument();
		});

		it("exports CSV in the original shopping order without aisle headings", async () => {
			const user = userEvent.setup();
			let captured: Blob | null = null;
			const create = vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
				captured = blob as Blob;
				return "blob:shopping-list";
			});
			const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
			const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

			render(<ShoppingList planId={1} />);
			await screen.findByText(/2 onions/i);
			await user.click(screen.getByRole("button", { name: /Export CSV/i }));

			expect(captured).toBeInstanceOf(Blob);
			const bytes = new Uint8Array(await (captured as Blob).arrayBuffer());
			const text = new TextDecoder().decode(bytes);
			expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
			expect(text).not.toMatch(/Fruit and veg|Meat and fish|Pantry/);
			expect(text.indexOf("chicken breast")).toBeLessThan(text.indexOf("onions"));
			expect(text).toContain("\r\n");
			expect(text).toContain(
				"Name,Quantity,Unit\r\nchicken breast,500,g\r\nonions,2,\r\ntomatoes,400,g\r\nsalt,,\r\npepper,,\r\n",
			);

			create.mockRestore();
			revoke.mockRestore();
			click.mockRestore();
		});
	});
});
