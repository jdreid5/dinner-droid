import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import RecipeCard from "./RecipeCard";

vi.mock("@/app/components/FavouriteButton", () => ({
	default: () => <button type="button">Favourite</button>,
}));

vi.mock("@/app/components/AddToPlanButton", () => ({
	default: () => <button type="button">Add</button>,
}));

vi.mock("@/app/components/RecipePhoto", () => ({
	default: () => <div>Photo</div>,
}));

describe("RecipeCard", () => {
	const recipe = {
		id: 1,
		title: "Stew",
		cookMinutes: 25,
		calories: 520,
		protein: 31.6,
	};

	it("keeps the favourites card unchanged", () => {
		render(
			<ul>
				<RecipeCard recipe={recipe} />
			</ul>,
		);
		expect(screen.getByText("25 min")).toBeInTheDocument();
		expect(screen.queryByText("520 kcal")).not.toBeInTheDocument();
		expect(screen.queryByText(/protein/)).not.toBeInTheDocument();
		expect(screen.queryByText("null")).not.toBeInTheDocument();
	});

	it("shows browse calories and rounded protein only when asked", () => {
		render(
			<ul>
				<RecipeCard recipe={recipe} showBrowseNutrition showProtein />
			</ul>,
		);
		expect(screen.getByText("520 kcal")).toBeInTheDocument();
		expect(screen.getByText("32 g protein")).toBeInTheDocument();
	});
});
