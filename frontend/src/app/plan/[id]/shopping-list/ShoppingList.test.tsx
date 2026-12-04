import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import ShoppingList from "./ShoppingList";
import * as api from "@/lib/api";
import type { ShoppingListItem } from "@/app/types/recipe";

vi.mock("@/lib/api");

const mockItems: ShoppingListItem[] = [
	{ name: "chicken breast", qty: 500, unit: "g", isPantry: false },
	{ name: "onions", qty: 2, unit: null, isPantry: false },
	{ name: "tomatoes", qty: 400, unit: "g", isPantry: false },
	{ name: "salt", qty: null, unit: null, isPantry: true },
	{ name: "pepper", qty: null, unit: null, isPantry: true },
];

describe("ShoppingList", () => {
	beforeEach(() => {
		vi.resetAllMocks();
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
});
