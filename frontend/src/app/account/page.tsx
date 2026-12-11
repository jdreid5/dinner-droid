import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import AccountSettings from "./AccountSettings";

export default async function AccountPage() {
	const cookieStore = await cookies();
	if (!cookieStore.get("dd_session")) {
		redirect(`/login?next=${encodeURIComponent("/account")}`);
	}

	return <AccountSettings />;
}
