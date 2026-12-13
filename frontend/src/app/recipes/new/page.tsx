import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { PageContainer } from "@/app/components/ui";
import RecipeCreator from "./RecipeCreator";

export default async function NewRecipePage() {
	const cookieStore = await cookies();
	if (!cookieStore.get("dd_session")) {
		redirect(`/login?next=${encodeURIComponent("/recipes/new")}`);
	}

	return (
		<PageContainer className="max-w-2xl">
			<RecipeCreator />
		</PageContainer>
	);
}
