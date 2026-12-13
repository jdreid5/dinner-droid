import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { PageContainer } from "@/app/components/ui";
import EditRecipe from "./EditRecipe";

export default async function EditRecipePage({
	params,
}: {
	params: Promise<{ id: string }>;
}) {
	const { id } = await params;
	const cookieStore = await cookies();
	if (!cookieStore.get("dd_session")) {
		redirect(`/login?next=${encodeURIComponent(`/recipes/${id}/edit`)}`);
	}

	return (
		<PageContainer className="max-w-2xl">
			<EditRecipe recipeId={id} />
		</PageContainer>
	);
}
