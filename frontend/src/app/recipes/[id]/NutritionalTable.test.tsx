import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { NutritionalTable } from "./NutritionalTable";

describe("NutritionalTable", () => {
	it("shows Not set for a recipe with no nutrition and keeps a stored zero", () => {
		const { rerender } = render(
			<NutritionalTable
				nutrition={{
					calories: null,
					protein: null,
					carbohydrate: null,
					fat: null,
					fibre: null,
					salt: null,
				}}
			/>,
		);

		expect(screen.getAllByText("Not set")).toHaveLength(6);

		rerender(
			<NutritionalTable
				nutrition={{
					calories: 0,
					protein: 12.5,
					carbohydrate: null,
					fat: null,
					fibre: null,
					salt: null,
				}}
			/>,
		);

		expect(screen.getByText("0kcal")).toBeInTheDocument();
		expect(screen.getByText("12.5g")).toBeInTheDocument();
		expect(screen.getAllByText("Not set")).toHaveLength(4);
	});
});
