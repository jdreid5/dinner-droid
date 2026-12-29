import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import FavouriteButton from "./FavouriteButton";
import { addFavourite, isFavourited, removeFavourite } from "@/lib/api";

const auth = vi.hoisted(() => ({
	user: { id: 1, email: "cook@example.com", name: "Cook" } as { id: number; email: string; name: string } | null,
	loading: false,
}));

const navigation = vi.hoisted(() => ({
	pathname: "/recipes",
	push: vi.fn(),
	refresh: vi.fn(),
}));

vi.mock("@/app/context/AuthContext", () => ({
	useAuth: () => auth,
}));

vi.mock("next/navigation", () => ({
	useRouter: () => ({ push: navigation.push, refresh: navigation.refresh }),
	usePathname: () => navigation.pathname,
}));

vi.mock("@/lib/api", async () => {
	const actual = await vi.importActual<typeof import("@/lib/api")>("@/lib/api");
	return {
		...actual,
		isFavourited: vi.fn(),
		addFavourite: vi.fn(),
		removeFavourite: vi.fn(),
	};
});

describe("FavouriteButton", () => {
	beforeEach(() => {
		auth.user = { id: 1, email: "cook@example.com", name: "Cook" };
		auth.loading = false;
		navigation.pathname = "/recipes";
		navigation.push.mockReset();
		navigation.refresh.mockReset();
		vi.mocked(isFavourited).mockReset();
		vi.mocked(addFavourite).mockReset();
		vi.mocked(removeFavourite).mockReset();
		vi.mocked(isFavourited).mockResolvedValue(true);
		vi.mocked(removeFavourite).mockResolvedValue(undefined);
		vi.mocked(addFavourite).mockResolvedValue(undefined);
	});

	afterEach(() => {
		cleanup();
	});

	it("does not refresh Browse after removing a favourite", async () => {
		const user = userEvent.setup();
		render(<FavouriteButton recipeId={4} size="sm" />);
		await waitFor(() => {
			expect(screen.getByRole("button", { name: "Remove from Favourites" })).toBeEnabled();
		});
		await user.click(screen.getByRole("button", { name: "Remove from Favourites" }));
		expect(removeFavourite).toHaveBeenCalledWith(4);
		expect(navigation.refresh).not.toHaveBeenCalled();
		expect(screen.getByRole("button", { name: "Add to Favourites" })).toBeInTheDocument();
	});

	it("still refreshes the Favourites page after a heart change", async () => {
		navigation.pathname = "/favourites";
		const user = userEvent.setup();
		render(<FavouriteButton recipeId={4} size="sm" />);
		await waitFor(() => {
			expect(screen.getByRole("button", { name: "Remove from Favourites" })).toBeEnabled();
		});
		await user.click(screen.getByRole("button", { name: "Remove from Favourites" }));
		expect(navigation.refresh).toHaveBeenCalled();
	});
});
