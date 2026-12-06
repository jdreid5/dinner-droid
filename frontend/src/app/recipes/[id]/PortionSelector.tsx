"use client";

import { usePortions } from "./PortionContext";
import { portionOptions } from "./portionScale";
import { Select } from "@/app/components/ui";

export function PortionSelector() {
	const { portions, setPortions, baseServings } = usePortions();
	const options = portionOptions(baseServings);

	return (
		<div className="mb-4 flex items-center gap-3">
			<label
				htmlFor="portions"
				className="text-sm font-medium text-muted"
			>
				Portions
			</label>
			<Select
				id="portions"
				value={portions}
				onChange={(e) => setPortions(Number(e.target.value))}
				className="w-auto"
			>
				{options.map((option) => (
					<option key={option} value={option}>{option} portions</option>
				))}
			</Select>
		</div>
	);
}
