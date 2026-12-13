"use client";
import { Ingredient } from "@/app/types/recipe";
import { usePortions } from "./PortionContext";
import { scaleQuantity } from "./portionScale";
import { Badge, Card, SectionHeading } from "@/app/components/ui";

export function IngredientsTable({ ingredients }: { ingredients: Ingredient[] }) {
	const { portions, baseServings } = usePortions();
	const isPantry: Ingredient[] = [];
	const nonPantry: Ingredient[] = [];
	for (const ingredient of ingredients) {
		if (ingredient.isPantry) {
			isPantry.push(ingredient);
		}
		else {
			nonPantry.push(ingredient);
		}
	}

	return (
		<Card className="p-5">
			<SectionHeading as="h2" className="mb-3">
				Ingredients
			</SectionHeading>
			<ul className="flex flex-col divide-y divide-border">
				{nonPantry.map((ingredient) => {
					const qty = scaleQuantity(
						ingredient.qty,
						ingredient.isPantry,
						portions,
						baseServings,
					);
					return (
						<li
							key={ingredient.name}
							className="flex items-center justify-between gap-3 py-2 first:pt-0 last:pb-0"
						>
							<span className="text-sm text-ink">
								{ingredient.name}
								{ingredient.private && (
									<span className="ml-2 text-xs text-muted">Your ingredient</span>
								)}
							</span>
							<span className="font-mono text-sm tabular-nums text-muted">
								{qty}{ingredient.unit}
							</span>
						</li>
					)
				})}
			</ul>

			{isPantry.length > 0 && (
				<div className="mt-5 border-t border-border pt-5">
					<SectionHeading as="h3" className="mb-3">
						Pantry
					</SectionHeading>
					<div className="flex flex-wrap gap-2">
						{isPantry.map((ingredient) => (
							<Badge key={ingredient.name}>{ingredient.name}</Badge>
						))}
					</div>
				</div>
			)}
		</Card>
	)
}
