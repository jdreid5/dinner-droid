"use client";

import { createContext, useContext } from "react";

type BrowseNavValue = {
	startNavigation: (navigate: () => unknown) => void;
	retry: () => void;
	requestCountFocus: () => void;
};

export const BrowseNavContext = createContext<BrowseNavValue | null>(null);

export function useBrowseNav(): BrowseNavValue | null {
	return useContext(BrowseNavContext);
}
