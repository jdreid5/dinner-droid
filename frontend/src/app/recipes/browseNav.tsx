"use client";

import { createContext, useContext } from "react";

type BrowseNavValue = {
	startNavigation: (navigate: () => void) => void;
	retry: () => void;
	noteSearchDraft: (value: string) => void;
};

export const BrowseNavContext = createContext<BrowseNavValue | null>(null);

export function useBrowseNav(): BrowseNavValue | null {
	return useContext(BrowseNavContext);
}
