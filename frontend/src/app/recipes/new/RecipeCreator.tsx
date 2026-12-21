"use client";

import { useState } from "react";
import { Button, Input } from "@/app/components/ui";
import { getUserFacingErrorMessage, importRecipe } from "@/lib/api";
import { formStateFromImport } from "@/lib/recipeImport";
import RecipeForm from "../RecipeForm";

type ImportedForm = ReturnType<typeof formStateFromImport>;

export default function RecipeCreator({ parseDelayMs }: { parseDelayMs?: number }) {
	const [url, setUrl] = useState("");
	const [importing, setImporting] = useState(false);
	const [importError, setImportError] = useState<string | null>(null);
	const [imported, setImported] = useState<ImportedForm | null>(null);
	const [formKey, setFormKey] = useState(0);

	async function onImport(event: React.FormEvent) {
		event.preventDefault();
		const trimmed = url.trim();
		if (!trimmed) {
			setImportError("Enter a recipe page link.");
			return;
		}
		setImporting(true);
		setImportError(null);
		try {
			const draft = await importRecipe(trimmed);
			setImported(formStateFromImport(draft));
			setFormKey((current) => current + 1);
		} catch (error) {
			setImportError(getUserFacingErrorMessage(error, "Could not import that recipe"));
		} finally {
			setImporting(false);
		}
	}

	return (
		<div className="flex flex-col gap-10">
			<form onSubmit={onImport} className="flex flex-col gap-3" aria-busy={importing || undefined}>
				<div>
					<h2 className="text-lg font-semibold text-ink">Import from website</h2>
					<p className="mt-1 text-sm text-muted">
						Paste a link to a recipe page. Nothing is saved until you review it and press save.
					</p>
				</div>
				<div>
					<label htmlFor="recipe-import-url" className="mb-1 block text-sm font-medium text-ink">
						Recipe page link
					</label>
					<Input
						id="recipe-import-url"
						type="url"
						inputMode="url"
						value={url}
						placeholder="https://"
						disabled={importing}
						onChange={(event) => setUrl(event.target.value)}
						aria-invalid={importError ? true : undefined}
						aria-describedby={importError ? "recipe-import-error" : undefined}
					/>
					{importError ? (
						<p id="recipe-import-error" role="alert" className="mt-1 text-sm text-red-600 dark:text-red-400">
							{importError}
						</p>
					) : null}
				</div>
				<div>
					<Button type="submit" disabled={importing}>
						{importing ? "Importing…" : "Import"}
					</Button>
				</div>
				{imported?.initial.notes ? (
					<div>
						<p className="text-sm font-medium text-ink">Description from the page</p>
						<p className="mt-1 text-sm text-ink">{imported.initial.notes}</p>
					</div>
				) : null}
			</form>
			<RecipeForm
				key={imported ? `import-${formKey}` : "blank"}
				mode="create"
				initial={imported?.initial}
				initialLines={imported?.lines}
				initialMatches={imported?.matches}
				sourceNote={imported?.sourceNote}
				parseDelayMs={parseDelayMs}
			/>
		</div>
	);
}
