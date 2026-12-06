"use client";
import { createContext, useContext, useState } from "react";
import { resolveBaseServings } from "./portionScale";

type Portion = {
	portions: number;
	setPortions: (n: number) => void;
	baseServings: number;
};

const PortionContext = createContext<Portion | null>(null);

export function PortionProvider({
	children,
	servings,
}: {
	children: React.ReactNode;
	servings?: number | null;
}) {
	const baseServings = resolveBaseServings(servings);
	const [portions, setPortions] = useState(baseServings);

	return (
		<PortionContext.Provider value={{ portions, setPortions, baseServings }}>
			{children}
		</PortionContext.Provider>
	);
}

export function usePortions() {
	const ctx = useContext(PortionContext);
	if (!ctx) {
		throw new Error("usePortions must be used within a PortionProvider");
	}
	return ctx;
}
