import { useEffect } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Ingredient } from "@/app/types/recipe";
import { IngredientsTable } from "./IngredientsTable";
import { PortionProvider, usePortions } from "./PortionContext";
import { PortionSelector } from "./PortionSelector";

function ingredient(partial: Partial<Ingredient> & Pick<Ingredient, "name">): Ingredient {
	return {
		qty: null,
		unit: null,
		altText: null,
		isPantry: false,
		...partial,
	};
}

function quantityText(name: string): string {
	const row = screen.getByText(name).closest("li");
	if (!row) {
		throw new Error(`${name} is not listed with a quantity`);
	}
	return row.querySelector("span.font-mono")?.textContent?.trim() ?? "";
}

function optionLabels(): string[] {
	return screen.getAllByRole("option").map((option) => option.textContent ?? "");
}

const standardLabels = [
	"1 portions",
	"2 portions",
	"3 portions",
	"4 portions",
	"5 portions",
];

function RecipePortions({
	servings,
	ingredients,
}: {
	servings?: number | null;
	ingredients: Ingredient[];
}) {
	return (
		<PortionProvider servings={servings}>
			<PortionSelector />
			<IngredientsTable ingredients={ingredients} />
		</PortionProvider>
	);
}

function ForcePortions({ portions }: { portions: number }) {
	const { setPortions } = usePortions();
	useEffect(() => {
		setPortions(portions);
	}, [portions, setPortions]);
	return null;
}

function ViewedTable({
	servings,
	portions,
	ingredients,
}: {
	servings?: number | null;
	portions: number;
	ingredients: Ingredient[];
}) {
	return (
		<PortionProvider servings={servings}>
			<ForcePortions portions={portions} />
			<IngredientsTable ingredients={ingredients} />
		</PortionProvider>
	);
}

const stew = [
	ingredient({ name: "beef", qty: 400, unit: "g" }),
	ingredient({ name: "onion", qty: 2, unit: null }),
	ingredient({ name: "bay leaf", qty: null, unit: null }),
	ingredient({ name: "olive oil", qty: 1, unit: "tbsp", isPantry: true }),
	ingredient({ name: "salt", qty: null, unit: null, isPantry: true }),
];

afterEach(() => {
	cleanup();
});

describe("recipe portion scaling", () => {
	describe("servings of 2", () => {
		it("starts at 2 portions and keeps stored quantities", () => {
			render(<RecipePortions servings={2} ingredients={stew} />);

			expect(screen.getByLabelText("Portions")).toHaveValue("2");
			expect(optionLabels()).toEqual(standardLabels);
			expect(quantityText("beef")).toBe("400g");
			expect(quantityText("onion")).toBe("2");
			expect(quantityText("bay leaf")).toBe("1");
		});

		it("scales each ingredient as the portion count changes", async () => {
			const user = userEvent.setup();
			render(<RecipePortions servings={2} ingredients={stew} />);

			await user.selectOptions(screen.getByLabelText("Portions"), "1");
			expect(quantityText("beef")).toBe("200g");
			expect(quantityText("onion")).toBe("1");
			expect(quantityText("bay leaf")).toBe("0.5");

			await user.selectOptions(screen.getByLabelText("Portions"), "4");
			expect(quantityText("beef")).toBe("800g");
			expect(quantityText("onion")).toBe("4");
			expect(quantityText("bay leaf")).toBe("2");

			await user.selectOptions(screen.getByLabelText("Portions"), "5");
			expect(quantityText("beef")).toBe("1000g");
			expect(quantityText("onion")).toBe("5");
			expect(quantityText("bay leaf")).toBe("2.5");

			await user.selectOptions(screen.getByLabelText("Portions"), "3");
			expect(quantityText("beef")).toBe("600g");
			expect(quantityText("onion")).toBe("3");
			expect(quantityText("bay leaf")).toBe("1.5");

			await user.selectOptions(screen.getByLabelText("Portions"), "2");
			expect(quantityText("beef")).toBe("400g");
			expect(quantityText("onion")).toBe("2");
			expect(quantityText("bay leaf")).toBe("1");
		});
	});

	describe("servings of 4 viewed at 2, 4, and 6 portions", () => {
		it("shows the stored quantities at 4 portions", () => {
			render(<RecipePortions servings={4} ingredients={stew} />);

			expect(screen.getByLabelText("Portions")).toHaveValue("4");
			expect(quantityText("beef")).toBe("400g");
			expect(quantityText("onion")).toBe("2");
			expect(quantityText("bay leaf")).toBe("1");
		});

		it("shows half the stored quantities at 2 portions", async () => {
			const user = userEvent.setup();
			render(<RecipePortions servings={4} ingredients={stew} />);

			await user.selectOptions(screen.getByLabelText("Portions"), "2");

			expect(quantityText("beef")).toBe("200g");
			expect(quantityText("onion")).toBe("1");
			expect(quantityText("bay leaf")).toBe("0.5");
		});

		it("shows one and a half times the stored quantities at 6 portions", async () => {
			render(<ViewedTable servings={4} portions={6} ingredients={stew} />);

			await waitFor(() => {
				expect(quantityText("beef")).toBe("600g");
			});
			expect(quantityText("onion")).toBe("3");
			expect(quantityText("bay leaf")).toBe("1.5");
		});
	});

	describe("null and invalid servings", () => {
		it.each([
			["null", null],
			["omitted", undefined],
			["zero", 0],
			["negative", -2],
			["not finite", Number.NaN],
		] as const)("starts at 2 portions and scales from 2 when servings is %s", (_label, servings) => {
			render(<RecipePortions servings={servings} ingredients={stew} />);

			expect(screen.getByLabelText("Portions")).toHaveValue("2");
			expect(optionLabels()).toEqual(standardLabels);
			expect(quantityText("beef")).toBe("400g");
			expect(quantityText("onion")).toBe("2");
			expect(quantityText("bay leaf")).toBe("1");
		});

		it("doubles quantities from the fallback of 2 when portions change", async () => {
			const user = userEvent.setup();
			render(<RecipePortions servings={null} ingredients={stew} />);

			await user.selectOptions(screen.getByLabelText("Portions"), "4");

			expect(quantityText("beef")).toBe("800g");
			expect(quantityText("onion")).toBe("4");
			expect(quantityText("bay leaf")).toBe("2");
		});
	});

	describe("non-integer rounding", () => {
		const rounded = [
			ingredient({ name: "stock", qty: 100, unit: "g" }),
			ingredient({ name: "tomato paste", qty: 1, unit: "tbsp" }),
			ingredient({ name: "spice", qty: 1, unit: "tsp" }),
		];

		it("rounds a 3-serving recipe to two decimal places", async () => {
			const user = userEvent.setup();
			render(<RecipePortions servings={3} ingredients={rounded} />);

			expect(screen.getByLabelText("Portions")).toHaveValue("3");
			expect(quantityText("stock")).toBe("100g");
			expect(quantityText("tomato paste")).toBe("1tbsp");

			await user.selectOptions(screen.getByLabelText("Portions"), "2");
			expect(quantityText("stock")).toBe("66.67g");
			expect(quantityText("tomato paste")).toBe("0.67tbsp");

			await user.selectOptions(screen.getByLabelText("Portions"), "1");
			expect(quantityText("stock")).toBe("33.33g");
			expect(quantityText("tomato paste")).toBe("0.33tbsp");
		});

		it("rounds an eighth of a teaspoon to 0.13", async () => {
			const user = userEvent.setup();
			render(
				<RecipePortions
					servings={8}
					ingredients={[ingredient({ name: "spice", qty: 1, unit: "tsp" })]}
				/>,
			);

			await user.selectOptions(screen.getByLabelText("Portions"), "1");
			expect(quantityText("spice")).toBe("0.13tsp");
		});

		it("keeps a whole-number result without trailing decimals", async () => {
			const user = userEvent.setup();
			render(
				<RecipePortions
					servings={4}
					ingredients={[ingredient({ name: "rice", qty: 300, unit: "g" })]}
				/>,
			);

			await user.selectOptions(screen.getByLabelText("Portions"), "2");
			expect(quantityText("rice")).toBe("150g");
		});
	});

	describe("pantry items", () => {
		it("lists pantry items by name and leaves measured ingredients scaled", () => {
			render(<RecipePortions servings={2} ingredients={stew} />);

			expect(screen.getByRole("heading", { name: "Pantry" })).toBeInTheDocument();
			expect(screen.getByText("olive oil").closest("li")).toBeNull();
			expect(screen.getByText("salt").closest("li")).toBeNull();
			expect(screen.queryByText("1tbsp")).not.toBeInTheDocument();
			expect(screen.queryByText("2tbsp")).not.toBeInTheDocument();
			expect(quantityText("beef")).toBe("400g");
		});

		it("keeps pantry badges unchanged when portions change", async () => {
			const user = userEvent.setup();
			render(<RecipePortions servings={4} ingredients={stew} />);

			await user.selectOptions(screen.getByLabelText("Portions"), "1");
			await user.selectOptions(screen.getByLabelText("Portions"), "5");

			expect(screen.getByText("olive oil")).toBeInTheDocument();
			expect(screen.getByText("salt")).toBeInTheDocument();
			expect(screen.getByText("olive oil").closest("li")).toBeNull();
			expect(screen.queryByText(/tbsp/)).not.toBeInTheDocument();
			expect(quantityText("beef")).toBe("500g");
		});

		it("omits the pantry section when nothing is a pantry item", () => {
			render(
				<RecipePortions
					servings={2}
					ingredients={[ingredient({ name: "beef", qty: 400, unit: "g" })]}
				/>,
			);

			expect(screen.queryByRole("heading", { name: "Pantry" })).not.toBeInTheDocument();
			expect(quantityText("beef")).toBe("400g");
		});
	});

	describe("portion picker initial value", () => {
		it("starts at 2 when servings is null and offers the standard choices", () => {
			render(<RecipePortions servings={null} ingredients={[]} />);

			expect(screen.getByLabelText("Portions")).toHaveValue("2");
			expect(optionLabels()).toEqual(standardLabels);
		});

		it.each([1, 2, 3, 4, 5])(
			"starts at %s portions without adding a duplicate choice",
			(servings) => {
				render(<RecipePortions servings={servings} ingredients={[]} />);

				expect(screen.getByLabelText("Portions")).toHaveValue(String(servings));
				expect(optionLabels()).toEqual(standardLabels);
			},
		);

		it("includes an out-of-range servings value and selects it", async () => {
			const user = userEvent.setup();
			render(
				<RecipePortions
					servings={8}
					ingredients={[ingredient({ name: "beef", qty: 400, unit: "g" })]}
				/>,
			);

			expect(screen.getByLabelText("Portions")).toHaveValue("8");
			expect(optionLabels()).toEqual([...standardLabels, "8 portions"]);
			expect(quantityText("beef")).toBe("400g");

			await user.selectOptions(screen.getByLabelText("Portions"), "2");
			expect(quantityText("beef")).toBe("100g");

			await user.selectOptions(screen.getByLabelText("Portions"), "8");
			expect(quantityText("beef")).toBe("400g");

			await user.selectOptions(screen.getByLabelText("Portions"), "5");
			expect(quantityText("beef")).toBe("250g");
		});

		it("includes a fractional servings value that is not a standard choice", async () => {
			const user = userEvent.setup();
			render(
				<RecipePortions
					servings={2.5}
					ingredients={[ingredient({ name: "yogurt", qty: 250, unit: "g" })]}
				/>,
			);

			expect(screen.getByLabelText("Portions")).toHaveValue("2.5");
			expect(optionLabels()).toEqual([
				"1 portions",
				"2 portions",
				"2.5 portions",
				"3 portions",
				"4 portions",
				"5 portions",
			]);
			expect(quantityText("yogurt")).toBe("250g");

			await user.selectOptions(screen.getByLabelText("Portions"), "5");
			expect(quantityText("yogurt")).toBe("500g");
		});
	});

	it("renders an empty ingredient list without a pantry section", () => {
		render(<RecipePortions servings={2} ingredients={[]} />);

		expect(screen.getByRole("heading", { name: "Ingredients" })).toBeInTheDocument();
		expect(screen.queryByRole("listitem")).not.toBeInTheDocument();
		expect(screen.queryByRole("heading", { name: "Pantry" })).not.toBeInTheDocument();
	});

	it("requires the ingredients table to sit inside a portion provider", () => {
		expect(() => render(<IngredientsTable ingredients={[]} />)).toThrow(
			/PortionProvider/,
		);
	});
});
