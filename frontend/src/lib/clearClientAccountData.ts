import { GUIDED_PROGRESS_PREFIX, resetGuidedProgressCache } from "@/lib/guidedShopping";
import { PLAN_DRAFT_STORAGE_KEY } from "@/lib/planDraftStorage";

/**
 * Removes meal-plan drafts and shopping-list progress kept in this browser.
 * Theme and other device preferences are left in place.
 * Call this after the account has been deleted on the server.
 */
export function clearClientAccountData(): void {
	resetGuidedProgressCache();
	if (typeof window === "undefined") return;
	try {
		window.localStorage.removeItem(PLAN_DRAFT_STORAGE_KEY);
		const toRemove: string[] = [];
		for (let i = 0; i < window.localStorage.length; i += 1) {
			const key = window.localStorage.key(i);
			if (key && key.startsWith(GUIDED_PROGRESS_PREFIX)) {
				toRemove.push(key);
			}
		}
		for (const key of toRemove) {
			window.localStorage.removeItem(key);
		}
	} catch {
		// Storage can be blocked. The account is already deleted on the server.
	}
}
