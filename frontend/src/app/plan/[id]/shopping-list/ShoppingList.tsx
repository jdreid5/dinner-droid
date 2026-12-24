"use client";

import { Fragment, useState, useEffect, useRef, useSyncExternalStore, useCallback, useMemo } from "react";
import Link from "next/link";
import type { PlanExtra, PlanItemSummary, ProductChoice, ShoppingListItem } from "@/app/types/recipe";
import {
	ApiError,
	addPlanExtra,
	clearProductChoice,
	getProductChoices,
	getShoppingList,
	getUserFacingErrorMessage,
	removePlanExtra,
	upsertProductChoice,
} from "@/lib/api";
import { useOptionalAuth } from "@/app/context/AuthContext";
import { Badge, Button, Input, SectionHeading, Select } from "@/app/components/ui";
import {
	buildRetailerSearchUrl,
	DEFAULT_RETAILER,
	getAllRetailers,
	isSafeHttpsUrl,
	isValidRetailerSlug,
	normalizeIngredientForSearch,
	RETAILER_STORAGE_KEY,
	RETAILERS,
	type RetailerSlug,
} from "@/lib/retailer";
import { groupShoppingList } from "@/lib/aisles";
import {
	MAX_OVERALL_PORTIONS,
	MIN_OVERALL_PORTIONS,
	getOverallPortionsServerSnapshot,
	readOverallPortions,
	subscribeOverallPortions,
	writeOverallPortions,
} from "@/lib/portions";
import RecipePortionControl from "@/app/plan/RecipePortionControl";
import { usePlanItemPortions } from "@/app/plan/usePlanItemPortions";
import {
	buildPlainTextList,
	calculateProgress,
	copyListText,
	filterPantryItems,
	shareListText,
	shoppingItemKey,
	shouldUseShare,
} from "@/lib/shoppingListHelpers";
import {
	applyChecklistToggle,
	getEmptyProgressSnapshot,
	emptyGuidedProgress,
	getGuidedScreen,
	goToPreviousItem,
	markItemDone,
	markItemSkipped,
	markQuantityChecked,
	parseGuidedProgress,
	readGuidedProgressRaw,
	qtyItemsForShoppingReconcile,
	reconcileShoppingProgress,
	reviewSkippedItems,
	subscribeGuidedProgress,
	toKeyedShoppingItems,
	updateGuidedProgress,
	type GuidedProgress,
} from "@/lib/guidedShopping";
import {
	EXTRA_AMOUNT_TOO_LONG_ERROR,
	extraToShoppingItem,
	extrasFromResponse,
	formatExtraAmount,
	isMissingPlanExtraError,
	validateExtraDraft,
} from "@/lib/planExtras";

const EXTRA_FOCUS_SCROLL_CLASS = "scroll-mt-24";

function extraFocusWasTakenElsewhere(origin: HTMLElement | null): boolean {
	const active = document.activeElement;
	const activeIsUsable =
		active instanceof HTMLElement &&
		active.isConnected &&
		active !== document.body &&
		active !== document.documentElement &&
		!(
			(active instanceof HTMLButtonElement ||
				active instanceof HTMLInputElement ||
				active instanceof HTMLSelectElement ||
				active instanceof HTMLTextAreaElement) &&
			active.disabled
		);
	if (origin && active === origin && activeIsUsable) return false;
	if (activeIsUsable) return true;
	if (!origin || !origin.isConnected) return false;
	if (origin instanceof HTMLButtonElement && origin.disabled) return false;
	return true;
}
import GuidedShopping from "./GuidedShopping";

const CSV_HEADERS = ["Name", "Quantity", "Unit"];
const MIN_PORTIONS = MIN_OVERALL_PORTIONS;
const MAX_PORTIONS = MAX_OVERALL_PORTIONS;
const MAX_PRODUCT_URL_LENGTH = 500;
const EMPTY_PLAN_ITEMS: PlanItemSummary[] = [];
const MAX_PRODUCT_LABEL_LENGTH = 120;

const PRODUCT_URL_PLACEHOLDERS: Record<RetailerSlug, string> = {
	tesco: "https://www.tesco.com/groceries/en-GB/products/...",
	sainsburys: "https://www.sainsburys.co.uk/gol-ui/product/...",
	ocado: "https://www.ocado.com/products/...",
	asda: "https://groceries.asda.com/product/...",
	morrisons: "https://groceries.morrisons.com/products/...",
	waitrose: "https://www.waitrose.com/ecom/products/...",
};

const retailerListeners = new Set<() => void>();

function notifyRetailerListeners() {
	retailerListeners.forEach((listener) => listener());
}

function subscribeRetailer(listener: () => void) {
	retailerListeners.add(listener);
	const onStorage = (event: StorageEvent) => {
		if (event.key === null || event.key === RETAILER_STORAGE_KEY) {
			listener();
		}
	};
	window.addEventListener("storage", onStorage);
	return () => {
		retailerListeners.delete(listener);
		window.removeEventListener("storage", onStorage);
	};
}

function getRetailerSnapshot(): RetailerSlug {
	try {
		const stored = window.localStorage.getItem(RETAILER_STORAGE_KEY);
		if (stored !== null && isValidRetailerSlug(stored)) {
			return stored;
		}
		return DEFAULT_RETAILER;
	} catch {
		return DEFAULT_RETAILER;
	}
}

function getRetailerServerSnapshot(): RetailerSlug {
	return DEFAULT_RETAILER;
}

const itemKey = shoppingItemKey;

function escapeCsvValue(value: string | number | null | undefined) {
	const stringValue = value == null ? "" : String(value);
	const safeValue = /^[=+\-@]/.test(stringValue)
		? `'${stringValue}`
		: stringValue;
	const escapedValue = safeValue.replaceAll('"', '""');

	if (/[",\r\n]/.test(escapedValue)) {
		return `"${escapedValue}"`;
	}

	return escapedValue;
}

function buildShoppingListCsv(
	shoppingItems: ShoppingListItem[],
	extras: PlanExtra[],
	pantryItems: ShoppingListItem[],
) {
	const rows = [
		CSV_HEADERS,
		...shoppingItems.map((item) => [
			item.name,
			item.qty,
			item.unit,
		]),
		...extras.map((extra) => [
			extra.name,
			extra.qtyText ?? "",
			"",
		]),
		...pantryItems.map((item) => [
			item.name,
			item.qty,
			item.unit,
		]),
	];

	return `\uFEFF${rows
		.map((row) => row.map(escapeCsvValue).join(","))
		.join("\r\n")}\r\n`;
}

type ViewMode = "default" | "shop";
type ShopLayout = "checklist" | "guided";

const NARROW_QUERY = "(max-width: 639px)";
const ALL_RETAILERS = getAllRetailers();

function subscribeNarrow(onStoreChange: () => void) {
	if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
		return () => {};
	}
	let media: MediaQueryList;
	try {
		media = window.matchMedia(NARROW_QUERY);
	} catch {
		return () => {};
	}
	if (typeof media.addEventListener !== "function") return () => {};
	media.addEventListener("change", onStoreChange);
	return () => media.removeEventListener("change", onStoreChange);
}

function narrowSnapshot() {
	try {
		if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
		return window.matchMedia(NARROW_QUERY).matches;
	} catch {
		return false;
	}
}

function narrowServerSnapshot() {
	return false;
}

export default function ShoppingList({
	planId,
	planItems,
}: {
	planId: number;
	planItems?: PlanItemSummary[];
}) {
	const auth = useOptionalAuth();
	const portions = useSyncExternalStore(
		subscribeOverallPortions,
		readOverallPortions,
		getOverallPortionsServerSnapshot,
	);
	const recipes = planItems ?? EMPTY_PLAN_ITEMS;
	const [items, setItems] = useState<ShoppingListItem[]>([]);
	const [extras, setExtras] = useState<PlanExtra[]>([]);
	const itemsRef = useRef<ShoppingListItem[]>([]);
	itemsRef.current = items;
	const extrasRef = useRef<PlanExtra[]>([]);
	extrasRef.current = extras;
	const extrasKnownRef = useRef(false);
	const loadGenerationRef = useRef(0);
	const mutationGenerationRef = useRef(0);
	const [loading, setLoading] = useState(true);
	const [listReady, setListReady] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [listRevision, setListRevision] = useState(0);
	const [extraName, setExtraName] = useState("");
	const [extraAmount, setExtraAmount] = useState("");
	const [extraFormError, setExtraFormError] = useState<string | null>(null);
	const [addingExtra, setAddingExtra] = useState(false);
	const addingExtraRef = useRef(false);
	const [removingExtraIds, setRemovingExtraIds] = useState<number[]>([]);
	const removingExtraIdsRef = useRef<Set<number>>(new Set());
	const [extraRemoveErrors, setExtraRemoveErrors] = useState<Record<number, string>>({});
	const [guidedFocusNonce, setGuidedFocusNonce] = useState(0);
	const [guidedRemoveFocusNonce, setGuidedRemoveFocusNonce] = useState(0);
	const extraNameInputRef = useRef<HTMLInputElement | null>(null);
	const extraAmountInputRef = useRef<HTMLInputElement | null>(null);
	const extraRemoveButtonRefs = useRef<Record<number, HTMLButtonElement | null>>({});
	const pendingFailedRemoveFocusIdRef = useRef<number | null>(null);
	const extraNameEditedRef = useRef(false);
	const extraAmountEditedRef = useRef(false);
	const refreshAfterPortionSave = useCallback(() => {
		setError(null);
		setListRevision((revision) => revision + 1);
	}, []);
	const recipePortions = usePlanItemPortions(planId, recipes, {
		onSaved: refreshAfterPortionSave,
	});
	const [viewMode, setViewMode] = useState<ViewMode>("default");
	const [hidePantry, setHidePantry] = useState(false);
	const [shopLayoutChoice, setShopLayoutChoice] = useState<ShopLayout | null>(null);
	const [listNotice, setListNotice] = useState<string | null>(null);
	const narrow = useSyncExternalStore(subscribeNarrow, narrowSnapshot, narrowServerSnapshot);
	const shopLayout: ShopLayout = shopLayoutChoice ?? (narrow ? "guided" : "checklist");
	const readProgress = useCallback(() => readGuidedProgressRaw(planId), [planId]);
	const progressRaw = useSyncExternalStore(
		subscribeGuidedProgress,
		readProgress,
		getEmptyProgressSnapshot,
	);
	const progress = useMemo(() => parseGuidedProgress(progressRaw), [progressRaw]);
	const checked = useMemo(() => new Set(progress.done), [progress.done]);
	const reviewKeys = useMemo(() => new Set(progress.review), [progress.review]);

	// Product pin state (keyed by retailer slug -> ingredientId -> ProductChoice)
	const [choicesByRetailer, setChoicesByRetailer] = useState<
		Partial<Record<RetailerSlug, Record<number, ProductChoice>>>
	>({});
	const [sessionExpired, setSessionExpired] = useState(false);
	const [editingKey, setEditingKey] = useState<string | null>(null);
	const [pinUrlInput, setPinUrlInput] = useState("");
	const [pinLabelInput, setPinLabelInput] = useState("");
	const [pinError, setPinError] = useState<string | null>(null);
	const [pinSaving, setPinSaving] = useState(false);
	const [clearingKey, setClearingKey] = useState<string | null>(null);
	const [itemActionErrors, setItemActionErrors] = useState<Record<string, string>>({});
	const [liveAnnouncement, setLiveAnnouncement] = useState("");

	const urlInputRef = useRef<HTMLInputElement | null>(null);
	const triggerButtonRefs = useRef<Record<string, HTMLButtonElement | null>>({});

	const storedRetailer = useSyncExternalStore(
		subscribeRetailer,
		getRetailerSnapshot,
		getRetailerServerSnapshot,
	);
	const [fallbackRetailer, setFallbackRetailer] = useState<RetailerSlug | null>(null);
	const selectedRetailer = fallbackRetailer ?? storedRetailer;
	const currentRetailer = RETAILERS[selectedRetailer];

	const isSignedIn = Boolean(auth?.user) && !sessionExpired;
	const isExplicitlyLoggedOut =
		(auth !== null && !auth.loading && !auth.user) || sessionExpired;
	const activeChoices = isSignedIn ? (choicesByRetailer[selectedRetailer] ?? {}) : {};

	const handleRetailerChange = (slug: RetailerSlug) => {
		setEditingKey(null);
		setPinError(null);
		setItemActionErrors({});
		try {
			window.localStorage.setItem(RETAILER_STORAGE_KEY, slug);
			setFallbackRetailer(null);
			notifyRetailerListeners();
		} catch {
			setFallbackRetailer(slug);
		}
	};

	useEffect(() => {
		let cancelled = false;
		const loadGeneration = ++loadGenerationRef.current;
		const mutationAtStart = mutationGenerationRef.current;
		getShoppingList(planId, portions)
			.then((data) => {
				if (cancelled || loadGeneration !== loadGenerationRef.current) return;
				itemsRef.current = data.items;
				setItems(data.items);
				const responseExtras = extrasFromResponse(data);
				const mutationDuringLoad = mutationGenerationRef.current !== mutationAtStart;
				let extrasForReconcile: PlanExtra[] | undefined;
				if (mutationDuringLoad) {
					extrasForReconcile = extrasKnownRef.current ? extrasRef.current : responseExtras;
				} else if (responseExtras === undefined) {
					extrasForReconcile = undefined;
					if (!extrasKnownRef.current) {
						setExtras([]);
					}
				} else {
					extrasForReconcile = responseExtras;
					extrasKnownRef.current = true;
					setExtras(responseExtras);
				}
				updateGuidedProgress(planId, (prev) =>
					reconcileShoppingProgress(
						prev,
						qtyItemsForShoppingReconcile(data.items, extrasForReconcile, prev),
					),
				);
				setError(null);
				setListReady(true);
			})
			.catch((err: unknown) => {
				if (cancelled || loadGeneration !== loadGenerationRef.current) return;
				setError(err instanceof Error ? err.message : "Something went wrong");
			})
			.finally(() => {
				if (!cancelled && loadGeneration === loadGenerationRef.current) {
					setLoading(false);
				}
			});

		return () => {
			cancelled = true;
		};
	}, [planId, portions, listRevision]);

	const authUserId = auth?.user?.id ?? null;

	useEffect(() => {
		if (!authUserId || sessionExpired) {
			return;
		}
		let cancelled = false;
		getProductChoices(selectedRetailer)
			.then(({ choices }) => {
				if (cancelled) return;
				const mapped: Record<number, ProductChoice> = {};
				for (const choice of choices) {
					mapped[choice.ingredientId] = choice;
				}
				setChoicesByRetailer((prev) => ({
					...prev,
					[selectedRetailer]: mapped,
				}));
			})
			.catch((err: unknown) => {
				if (cancelled) return;
				if (err instanceof ApiError && err.status === 401) {
					setSessionExpired(true);
				}
			});

		return () => {
			cancelled = true;
		};
	}, [authUserId, selectedRetailer, sessionExpired]);

	useEffect(() => {
		if (editingKey !== null) {
			urlInputRef.current?.focus();
		}
	}, [editingKey]);

	useEffect(() => {
		const failedId = pendingFailedRemoveFocusIdRef.current;
		if (failedId == null) return;
		if (viewMode === "shop" && shopLayout === "guided") {
			pendingFailedRemoveFocusIdRef.current = null;
			return;
		}
		if (removingExtraIds.includes(failedId)) return;
		pendingFailedRemoveFocusIdRef.current = null;
		extraRemoveButtonRefs.current[failedId]?.focus({ preventScroll: true });
	}, [extraRemoveErrors, removingExtraIds, shopLayout, viewMode]);

	const extraItems = useMemo(() => extras.map(extraToShoppingItem), [extras]);
	const listItems = useMemo(() => [...items, ...extraItems], [items, extraItems]);
	const shoppingItems = items.filter((i) => !i.isPantry);
	const grouped = useMemo(() => groupShoppingList(listItems), [listItems]);
	const pantryItems = grouped.pantryItems;
	const keyedVisible = useMemo(
		() => toKeyedShoppingItems(listItems, hidePantry),
		[listItems, hidePantry],
	);
	const canExportCsv = !loading && !error && (items.length > 0 || extras.length > 0);
	const canShare = shouldUseShare();
	const showList = listReady && !error && (items.length > 0 || extras.length > 0);
	const guidedScreen = getGuidedScreen(keyedVisible, progress);
	const guidedRemoveError =
		guidedScreen.kind === "item" && guidedScreen.item.extraId != null
			? (extraRemoveErrors[guidedScreen.item.extraId] ?? null)
			: null;

	const qtyForKey = (key: string) => {
		if (key.startsWith("extra:")) return null;
		return itemsRef.current.find((item) => itemKey(item) === key)?.qty ?? null;
	};

	const reconcileCurrentList = (nextExtras: PlanExtra[]) => {
		updateGuidedProgress(planId, (prev) =>
			reconcileShoppingProgress(
				prev,
				qtyItemsForShoppingReconcile(itemsRef.current, nextExtras, prev),
			),
		);
	};

	const visibleItemsFor = (nextExtras: PlanExtra[]) =>
		toKeyedShoppingItems(
			[...itemsRef.current, ...nextExtras.map(extraToShoppingItem)],
			hidePantry,
		);

	const toggleItem = (key: string) => {
		updateGuidedProgress(planId, (prev) => {
			const nextChecked = !prev.done.includes(key);
			const toggled = applyChecklistToggle(keyedVisible, prev, key, nextChecked);
			return nextChecked ? markQuantityChecked(toggled, key, qtyForKey(key)) : toggled;
		});
	};

	const guidedListText = () => {
		const parts = filterPantryItems(items, hidePantry);
		return buildPlainTextList(parts.shoppingItems, parts.pantryItems, portions, extras);
	};

	const handleGuidedCopy = async () => {
		const copied = await copyListText(guidedListText());
		setListNotice(copied ? "List copied" : "Could not copy the list");
	};

	const handleGuidedShare = async () => {
		const result = await shareListText(`Shopping List - Plan ${planId}`, guidedListText());
		if (result === "shared") setListNotice("List shared");
		else if (result === "copied") setListNotice("Couldn't share, so the list was copied instead");
		else if (result === "failed") setListNotice("Could not copy the list");
		else setListNotice(null);
	};

	const updateProgress = (updater: (prev: GuidedProgress) => GuidedProgress) => {
		updateGuidedProgress(planId, updater);
	};

	const updatePortions = (nextPortions: number) => {
		if (!Number.isInteger(nextPortions)) return;
		const clamped = Math.min(MAX_PORTIONS, Math.max(MIN_PORTIONS, nextPortions));
		if (clamped !== portions) {
			setLoading(true);
			setError(null);
			writeOverallPortions(clamped);
		}
	};

	const decrementPortions = () => updatePortions(portions - 1);
	const incrementPortions = () => updatePortions(portions + 1);

	const formatQty = (item: ShoppingListItem) => {
		if (item.extraId != null) {
			const amount = formatExtraAmount(item);
			return amount ? `${amount} ${item.name}` : item.name;
		}
		const unit = item.unit ? ` ${item.unit}` : "";
		if (item.isPantry) {
			return `${item.name}`;
		}
		return `${item.qty}${unit} ${item.name}`;
	};

	const handleExportCsv = () => {
		const csv = buildShoppingListCsv(shoppingItems, extras, pantryItems);
		const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
		const url = URL.createObjectURL(blob);
		const link = document.createElement("a");

		link.href = url;
		link.download = `shopping-list-plan-${planId}-${portions}-portions.csv`;
		document.body.appendChild(link);
		link.click();
		link.remove();
		URL.revokeObjectURL(url);
	};

	const handleCopyText = async () => {
		const allShoppingItems = items.filter((i) => !i.isPantry);
		const allPantryItems = items.filter((i) => i.isPantry);
		const text = buildPlainTextList(allShoppingItems, allPantryItems, portions, extras);
		const copied = await copyListText(text);
		if (!copied) console.error("Failed to copy");
	};

	const handleShare = async () => {
		const allShoppingItems = items.filter((i) => !i.isPantry);
		const allPantryItems = items.filter((i) => i.isPantry);
		const text = buildPlainTextList(allShoppingItems, allPantryItems, portions, extras);
		if (navigator.share) {
			try {
				await navigator.share({
					title: `Shopping List - Plan ${planId}`,
					text: text,
				});
			} catch (err) {
				console.error("Share failed:", err);
			}
		} else {
			await handleCopyText();
		}
	};

	const openPinEditor = (key: string, existingChoice?: ProductChoice) => {
		setEditingKey(key);
		setPinUrlInput(existingChoice?.product.productUrl ?? "");
		setPinLabelInput(existingChoice?.label ?? "");
		setPinError(null);
		setItemActionErrors((prev) => {
			if (!(key in prev)) return prev;
			const next = { ...prev };
			delete next[key];
			return next;
		});
	};

	const closePinEditor = (restoreFocusForKey?: string) => {
		setEditingKey(null);
		setPinUrlInput("");
		setPinLabelInput("");
		setPinError(null);
		if (restoreFocusForKey) {
			queueMicrotask(() => {
				triggerButtonRefs.current[restoreFocusForKey]?.focus();
			});
		}
	};

	const handleSavePin = async (
		event: React.FormEvent<HTMLFormElement>,
		item: ShoppingListItem,
		key: string,
	) => {
		event.preventDefault();
		if (item.ingredientId === undefined) return;

		const trimmedUrl = pinUrlInput.trim();
		if (!trimmedUrl) {
			setPinError("Please paste a product URL.");
			urlInputRef.current?.focus();
			return;
		}

		setPinSaving(true);
		setPinError(null);
		try {
			const { choice } = await upsertProductChoice({
				ingredientId: item.ingredientId,
				retailerSlug: selectedRetailer,
				productUrl: trimmedUrl,
				label: pinLabelInput.trim() || null,
			});
			setChoicesByRetailer((prev) => ({
				...prev,
				[selectedRetailer]: {
					...(prev[selectedRetailer] ?? {}),
					[item.ingredientId!]: choice,
				},
			}));
			setLiveAnnouncement(`Pinned ${currentRetailer.name} product for ${item.name}.`);
			closePinEditor(key);
		} catch (err) {
			if (err instanceof ApiError && err.status === 401) {
				setSessionExpired(true);
				closePinEditor();
				return;
			}
			setPinError(getUserFacingErrorMessage(err, "Could not pin product."));
			urlInputRef.current?.focus();
		} finally {
			setPinSaving(false);
		}
	};

	const handleClearPin = async (item: ShoppingListItem, key: string) => {
		if (item.ingredientId === undefined) return;
		const ingredientId = item.ingredientId;
		setClearingKey(key);
		setItemActionErrors((prev) => {
			if (!(key in prev)) return prev;
			const next = { ...prev };
			delete next[key];
			return next;
		});
		try {
			await clearProductChoice(ingredientId, selectedRetailer);
			setChoicesByRetailer((prev) => {
				const retailerMap = { ...(prev[selectedRetailer] ?? {}) };
				delete retailerMap[ingredientId];
				return {
					...prev,
					[selectedRetailer]: retailerMap,
				};
			});
			if (editingKey === key) {
				closePinEditor();
			}
			setLiveAnnouncement(`Cleared pinned ${currentRetailer.name} product for ${item.name}.`);
			queueMicrotask(() => {
				triggerButtonRefs.current[key]?.focus();
			});
		} catch (err) {
			if (err instanceof ApiError && err.status === 401) {
				setSessionExpired(true);
				return;
			}
			setItemActionErrors((prev) => ({
				...prev,
				[key]: getUserFacingErrorMessage(err, "Could not clear pinned product."),
			}));
		} finally {
			setClearingKey(null);
		}
	};

	const rememberExtraFocusOrigin = () =>
		document.activeElement instanceof HTMLElement ? document.activeElement : null;

	const shouldRestoreExtraFocus = (origin: HTMLElement | null) =>
		!extraFocusWasTakenElsewhere(origin);

	const focusNearestExtraControl = (preferredId?: number) => {
		const tryFocus = (element: HTMLElement | null | undefined) => {
			if (!element || !element.isConnected) return false;
			if (element instanceof HTMLButtonElement && element.disabled) return false;
			element.focus({ preventScroll: true });
			return document.activeElement === element;
		};
		if (preferredId != null && tryFocus(extraRemoveButtonRefs.current[preferredId])) return;
		const ids = extrasRef.current.map((extra) => extra.id);
		const start = preferredId != null ? ids.indexOf(preferredId) : -1;
		for (let distance = 1; distance <= ids.length; distance += 1) {
			for (const index of [start + distance, start - distance]) {
				if (index < 0 || index >= ids.length) continue;
				if (tryFocus(extraRemoveButtonRefs.current[ids[index]])) return;
			}
		}
		extraNameInputRef.current?.focus({ preventScroll: true });
	};

	const focusAfterExtraChange = (preferredId?: number) => {
		queueMicrotask(() => {
			focusNearestExtraControl(preferredId);
		});
	};

	const handleAddExtra = async (event: React.FormEvent<HTMLFormElement>) => {
		event.preventDefault();
		if (addingExtraRef.current) return;
		const submittedName = extraName;
		const submittedAmount = extraAmount;
		const validated = validateExtraDraft(submittedName, submittedAmount, extras);
		if (!validated.ok) {
			setExtraFormError(validated.error);
			if (validated.error === EXTRA_AMOUNT_TOO_LONG_ERROR) {
				extraAmountInputRef.current?.focus({ preventScroll: true });
			} else {
				extraNameInputRef.current?.focus({ preventScroll: true });
			}
			return;
		}

		const guidedScreen =
			viewMode === "shop" && shopLayout === "guided"
				? getGuidedScreen(keyedVisible, parseGuidedProgress(readGuidedProgressRaw(planId)))
				: null;
		const keepGuidedKey = guidedScreen?.kind === "item" ? guidedScreen.item.key : null;

		extraNameEditedRef.current = false;
		extraAmountEditedRef.current = false;
		setExtraName("");
		setExtraAmount("");
		extraNameInputRef.current?.focus({ preventScroll: true });
		addingExtraRef.current = true;
		setAddingExtra(true);
		setExtraFormError(null);
		try {
			const { extra } = await addPlanExtra(planId, {
				name: validated.name,
				qtyText: validated.qtyText,
			});
			mutationGenerationRef.current += 1;
			extrasKnownRef.current = true;
			const nextExtras = extrasRef.current.some((existing) => existing.id === extra.id)
				? extrasRef.current
				: [...extrasRef.current, extra];
			extrasRef.current = nextExtras;
			setExtras(nextExtras);
			reconcileCurrentList(nextExtras);
			if (keepGuidedKey) {
				updateGuidedProgress(planId, (prev) => {
					if (prev.phase === "finished" || prev.cursorKey) return prev;
					return { ...prev, cursorKey: keepGuidedKey };
				});
			}
			setLiveAnnouncement(`Added ${extra.name} to the shopping list.`);
		} catch (err) {
			const message = getUserFacingErrorMessage(err, "Could not add that extra.");
			if (!extraNameEditedRef.current && !extraAmountEditedRef.current) {
				setExtraName(submittedName);
				setExtraAmount(submittedAmount);
				setExtraFormError(message);
				setLiveAnnouncement(message);
			} else {
				const named = `${validated.name} was not added. ${message}`;
				setExtraFormError(named);
				setLiveAnnouncement(named);
			}
		} finally {
			addingExtraRef.current = false;
			setAddingExtra(false);
		}
	};

	const finishRemoveExtra = (
		extraId: number,
		neighbourId: number | undefined,
		focusOrigin: HTMLElement | null,
	) => {
		mutationGenerationRef.current += 1;
		const nextExtras = extrasRef.current.filter((extra) => extra.id !== extraId);
		extrasRef.current = nextExtras;
		setExtras(nextExtras);
		reconcileCurrentList(nextExtras);
		const nextVisible = visibleItemsFor(nextExtras);
		updateGuidedProgress(planId, (prev) => {
			if (prev.phase === "review") return prev;
			const pending = nextVisible.some(
				(item) => !prev.done.includes(item.key) && !prev.skipped.includes(item.key),
			);
			if (!pending && nextVisible.length > 0) {
				return { ...prev, phase: "finished", cursorKey: null };
			}
			return prev;
		});
		const removed = extras.find((extra) => extra.id === extraId);
		setLiveAnnouncement(
			removed ? `Removed ${removed.name} from the shopping list.` : "Removed extra.",
		);
		setExtraRemoveErrors((prev) => {
			if (!(extraId in prev)) return prev;
			const next = { ...prev };
			delete next[extraId];
			return next;
		});
		const restoreFocus = shouldRestoreExtraFocus(focusOrigin);
		if (viewMode === "shop" && shopLayout === "guided") {
			if (restoreFocus) {
				setGuidedFocusNonce((nonce) => nonce + 1);
			}
			return;
		}
		if (restoreFocus) {
			focusAfterExtraChange(neighbourId);
		}
	};

	const handleRemoveExtra = async (extraId: number) => {
		if (removingExtraIdsRef.current.has(extraId)) return;
		const focusOrigin = rememberExtraFocusOrigin();
		const currentIndex = extras.findIndex((extra) => extra.id === extraId);
		const neighbourId =
			extras[currentIndex + 1]?.id ?? extras[currentIndex - 1]?.id ?? undefined;
		removingExtraIdsRef.current.add(extraId);
		setRemovingExtraIds([...removingExtraIdsRef.current]);
		setExtraRemoveErrors((prev) => {
			if (!(extraId in prev)) return prev;
			const next = { ...prev };
			delete next[extraId];
			return next;
		});
		try {
			await removePlanExtra(planId, extraId);
			finishRemoveExtra(extraId, neighbourId, focusOrigin);
		} catch (err) {
			if (isMissingPlanExtraError(err)) {
				finishRemoveExtra(extraId, neighbourId, focusOrigin);
				return;
			}
			const message = getUserFacingErrorMessage(err, "Could not remove that extra.");
			const restoreFocus = shouldRestoreExtraFocus(focusOrigin);
			setExtraRemoveErrors((prev) => ({ ...prev, [extraId]: message }));
			setLiveAnnouncement(message);
			if (restoreFocus) {
				if (viewMode === "shop" && shopLayout === "guided") {
					setGuidedRemoveFocusNonce((nonce) => nonce + 1);
				} else {
					pendingFailedRemoveFocusIdRef.current = extraId;
				}
			}
		} finally {
			removingExtraIdsRef.current.delete(extraId);
			setRemovingExtraIds([...removingExtraIdsRef.current]);
		}
	};

	const renderSection = (title: string, sectionItems: ShoppingListItem[]) => {
		if (sectionItems.length === 0) return null;

		const isShopMode = viewMode === "shop";

		return (
			<div className="mb-6">
				{title && <SectionHeading as="h2" className="mb-3">{title}</SectionHeading>}
				<ul className="flex flex-col gap-1">
					{sectionItems.map((item) => {
						const key = itemKey(item);
						const isChecked = checked.has(key);
						const needsReview = item.extraId == null && reviewKeys.has(key);
						const ingredientId = item.ingredientId;
						const canPin = isShopMode && isSignedIn && ingredientId !== undefined && item.extraId == null;
						const rawChoice =
							canPin && ingredientId !== undefined
								? activeChoices[ingredientId]
								: undefined;
						const pinnedChoice =
							rawChoice && isSafeHttpsUrl(rawChoice.product.productUrl)
								? rawChoice
								: undefined;
						const pinnedDisplayName = pinnedChoice
							? pinnedChoice.label || pinnedChoice.product.name
							: null;
						const isEditing = editingKey === key;
						const isClearing = clearingKey === key;
						const actionError = itemActionErrors[key];
						const extraRemoveError =
							item.extraId != null ? extraRemoveErrors[item.extraId] : undefined;
						const extraRemoving =
							item.extraId != null && removingExtraIds.includes(item.extraId);
						const safeDomId = key.replace(/[^a-zA-Z0-9_-]/g, "-");
						const urlInputId = `pin-url-${safeDomId}`;
						const labelInputId = `pin-label-${safeDomId}`;
						const errorId = `pin-error-${safeDomId}`;

						return (
							<li
								key={key}
								className={`rounded-md px-3 py-2 transition-colors hover:bg-surface ${
									isChecked ? "opacity-50" : ""
								}`}
							>
								<div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
									<label className="flex min-w-0 flex-1 cursor-pointer items-center gap-3">
										<input
											type="checkbox"
											checked={isChecked}
											onChange={() => toggleItem(key)}
											className="h-4 w-4 flex-shrink-0 rounded border-border accent-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
										/>
										<span
											className={`${
												item.extraId != null ? "min-w-0 break-words " : ""
											}text-sm text-ink ${
												isChecked ? "line-through" : ""
											}`}
										>
											{formatQty(item)}
										</span>
									</label>
									{needsReview && (
										<Badge variant="accent">Needs another look</Badge>
									)}
									{item.extraId != null && <Badge>Extra</Badge>}
									{item.extraId != null && (
										<button
											ref={(el) => {
												extraRemoveButtonRefs.current[item.extraId!] = el;
											}}
											type="button"
											onClick={() => {
												void handleRemoveExtra(item.extraId!);
											}}
											disabled={extraRemoving}
											aria-busy={extraRemoving}
											aria-label={`Remove ${item.name}`}
											className={`inline-flex min-h-11 min-w-11 -my-2 cursor-pointer items-center justify-center rounded px-2 text-xs text-muted underline hover:text-red-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-50 ${EXTRA_FOCUS_SCROLL_CLASS}`}
										>
											{extraRemoving ? "Removing..." : "Remove"}
										</button>
									)}
									{isShopMode && (
										<div className="flex flex-wrap items-center gap-2">
											{pinnedChoice ? (
												<>
													<Badge variant="accent">Pinned</Badge>
													<a
														href={pinnedChoice.product.productUrl}
														target="_blank"
														rel="noopener noreferrer"
														aria-label={`Open pinned ${currentRetailer.name} product for ${item.name}${pinnedDisplayName ? `: ${pinnedDisplayName}` : ""}`}
														className="max-w-[14rem] truncate text-xs font-medium text-accent underline hover:text-accent/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
													>
														{pinnedDisplayName || "View product"}
													</a>
													<button
														ref={(el) => {
															triggerButtonRefs.current[key] = el;
														}}
														type="button"
														onClick={() => openPinEditor(key, pinnedChoice)}
														aria-label={`Change pinned ${currentRetailer.name} product for ${item.name}`}
														aria-expanded={isEditing}
														className="cursor-pointer rounded px-1.5 py-0.5 text-xs text-muted underline hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
													>
														Change
													</button>
													<button
														type="button"
														onClick={() => handleClearPin(item, key)}
														disabled={isClearing}
														aria-label={`Clear pinned ${currentRetailer.name} product for ${item.name}`}
														className="cursor-pointer rounded px-1.5 py-0.5 text-xs text-muted underline hover:text-red-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50"
													>
														{isClearing ? "Clearing..." : "Clear"}
													</button>
												</>
											) : (
												<>
													<a
														href={buildRetailerSearchUrl(
															selectedRetailer,
															normalizeIngredientForSearch(item.name),
														)}
														target="_blank"
														rel="noopener noreferrer"
														aria-label={`Search ${currentRetailer.name} for ${item.name}`}
														className="flex-shrink-0 text-xs text-accent underline hover:text-accent/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
													>
														Search
													</a>
													{canPin && (
														<button
															ref={(el) => {
																triggerButtonRefs.current[key] = el;
															}}
															type="button"
															onClick={() => openPinEditor(key)}
															aria-label={`Pin ${currentRetailer.name} product for ${item.name}`}
															aria-expanded={isEditing}
															className="cursor-pointer rounded px-1.5 py-0.5 text-xs text-muted underline hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
														>
															Pin product
														</button>
													)}
												</>
											)}
										</div>
									)}
								</div>

								{actionError && (
									<p
										role="alert"
										className="mt-1.5 pl-7 text-xs text-red-600 dark:text-red-400"
									>
										{actionError}
									</p>
								)}
								{extraRemoveError && (
									<p
										role="alert"
										className="mt-1.5 pl-7 text-xs text-red-600 dark:text-red-400"
									>
										{extraRemoveError}
									</p>
								)}

								{canPin && isEditing && (
									<form
										onSubmit={(e) => handleSavePin(e, item, key)}
										onKeyDown={(e) => {
											if (e.key === "Escape") {
												e.preventDefault();
												closePinEditor(key);
											}
										}}
										aria-label={`Pin ${currentRetailer.name} product for ${item.name}`}
										className="mt-2 ml-7 space-y-2 rounded-md border border-border bg-background p-3"
									>
										<div>
											<label
												htmlFor={urlInputId}
												className="mb-1 block text-xs font-medium text-ink"
											>
												{currentRetailer.name} product URL
											</label>
											<Input
												ref={urlInputRef}
												id={urlInputId}
												type="url"
												required
												maxLength={MAX_PRODUCT_URL_LENGTH}
												value={pinUrlInput}
												onChange={(e) => setPinUrlInput(e.target.value)}
												placeholder={PRODUCT_URL_PLACEHOLDERS[selectedRetailer]}
												aria-invalid={Boolean(pinError)}
												aria-describedby={pinError ? errorId : undefined}
												className="py-1.5 text-xs"
											/>
										</div>
										<div>
											<label
												htmlFor={labelInputId}
												className="mb-1 block text-xs font-medium text-ink"
											>
												Label (optional)
											</label>
											<Input
												id={labelInputId}
												type="text"
												maxLength={MAX_PRODUCT_LABEL_LENGTH}
												value={pinLabelInput}
												onChange={(e) => setPinLabelInput(e.target.value)}
												placeholder="e.g. Free-range 500g"
												className="py-1.5 text-xs"
											/>
										</div>
										{pinError && (
											<p
												id={errorId}
												role="alert"
												className="text-xs text-red-600 dark:text-red-400"
											>
												{pinError}
											</p>
										)}
										<div className="flex items-center gap-2">
											<Button
												type="submit"
												size="sm"
												disabled={pinSaving}
											>
												{pinSaving ? "Saving..." : "Save pin"}
											</Button>
											<Button
												type="button"
												variant="outline"
												size="sm"
												onClick={() => closePinEditor(key)}
												disabled={pinSaving}
											>
												Cancel
											</Button>
										</div>
									</form>
								)}
							</li>
						);
					})}
				</ul>
			</div>
		);
	};

	const { totalItems, checkedCount } = calculateProgress(listItems, checked, hidePantry, itemKey);

	return (
		<div>
			<div className="sr-only" role="status" aria-live="polite">
				{liveAnnouncement}
			</div>

			<div className="mb-6 space-y-3">
				<div className="flex flex-wrap items-center gap-3">
					<div className="flex items-center gap-2">
						<label htmlFor="portions" className="text-sm font-medium text-ink">
							Portions
						</label>
						<div className="inline-flex overflow-hidden rounded-md border border-border bg-surface">
							<button
								type="button"
								onClick={decrementPortions}
								disabled={portions <= MIN_PORTIONS}
								aria-label="Decrease portions"
								className="flex h-11 w-11 items-center justify-center text-lg font-medium text-ink transition-colors hover:bg-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-40"
							>
								-
							</button>
							<Input
								id="portions"
								type="text"
								inputMode="numeric"
								pattern="[0-9]*"
								value={portions}
								aria-label="Portion count"
								onChange={(e) => {
									const val = Number(e.target.value.trim());
									updatePortions(val);
								}}
								className="h-11 w-14 rounded-none border-y-0 border-x border-border px-2 text-center tabular-nums focus-visible:ring-inset"
							/>
							<button
								type="button"
								onClick={incrementPortions}
								disabled={portions >= MAX_PORTIONS}
								aria-label="Increase portions"
								className="flex h-11 w-11 items-center justify-center text-lg font-medium text-ink transition-colors hover:bg-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-40"
							>
								+
							</button>
						</div>
					</div>
					<Button
						variant="outline"
						size="sm"
						onClick={handleExportCsv}
						disabled={!canExportCsv}
					>
						Export CSV
					</Button>
					<Button
						variant="outline"
						size="sm"
						onClick={canShare ? handleShare : handleCopyText}
						disabled={!canExportCsv}
					>
						{canShare ? "Share" : "Copy"}
					</Button>
				</div>

				<div className="flex flex-wrap items-center gap-3">
					<Button
						variant={viewMode === "shop" ? "primary" : "outline"}
						size="sm"
						onClick={() => {
							setEditingKey(null);
							setPinError(null);
							setViewMode(viewMode === "shop" ? "default" : "shop");
						}}
						disabled={!canExportCsv}
					>
						{viewMode === "shop" ? "Exit Shop Mode" : `Shop at ${currentRetailer.name}`}
					</Button>
					{viewMode === "shop" && (
						<div role="group" aria-label="Shop view" className="inline-flex overflow-hidden rounded-md border border-border">
							<button
								type="button"
								aria-pressed={shopLayout === "checklist"}
								onClick={() => {
									setEditingKey(null);
									setPinError(null);
									setShopLayoutChoice("checklist");
								}}
								className={`min-h-11 px-3 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent ${
									shopLayout === "checklist" ? "bg-accent text-white" : "bg-surface text-ink hover:bg-background"
								}`}
							>
								Checklist
							</button>
							<button
								type="button"
								aria-pressed={shopLayout === "guided"}
								onClick={() => {
									setEditingKey(null);
									setPinError(null);
									setShopLayoutChoice("guided");
								}}
								className={`min-h-11 px-3 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent ${
									shopLayout === "guided" ? "bg-accent text-white" : "bg-surface text-ink hover:bg-background"
								}`}
							>
								Guided
							</button>
						</div>
					)}
					<div className="flex items-center gap-2">
						<label htmlFor="supermarket-select" className="text-sm font-medium text-ink">
							Supermarket
						</label>
						<Select
							id="supermarket-select"
							value={selectedRetailer}
							onChange={(e) => {
								const value = e.target.value;
								if (isValidRetailerSlug(value)) {
									handleRetailerChange(value);
								}
							}}
							className="w-auto py-1.5"
						>
							{ALL_RETAILERS.map((retailer) => (
								<option key={retailer.slug} value={retailer.slug}>
									{retailer.name}
								</option>
							))}
						</Select>
					</div>
					{pantryItems.length > 0 && (
						<label className="flex cursor-pointer items-center gap-2 text-sm text-ink">
							<input
								type="checkbox"
								checked={hidePantry}
								onChange={(e) => setHidePantry(e.target.checked)}
								className="h-4 w-4 rounded border-border accent-accent"
							/>
							<span>Hide pantry items</span>
						</label>
					)}
				</div>

				{viewMode === "shop" && totalItems > 0 && (
					<div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-surface px-3 py-2 text-sm text-muted">
						<span>
							Shopping at <strong className="font-medium text-ink">{currentRetailer.name}</strong>
							{isExplicitlyLoggedOut && (
								<>
									{" — "}
									<Link
										href="/login"
										className="text-accent underline hover:text-accent/80"
									>
										Log in
									</Link>{" "}
									to pin products
								</>
							)}
						</span>
						<span>Progress: {checkedCount} of {totalItems} items checked</span>
					</div>
				)}
			</div>

			{recipes.length > 0 && (
				<section aria-labelledby="recipe-portions-heading" className="mb-6">
					<h2 id="recipe-portions-heading" className="text-sm font-medium text-ink">
						Recipe portions
					</h2>
					<p className="mb-3 mt-1 text-sm text-muted">
						Each recipe follows the overall portion count unless you choose its own.
					</p>
					<ul className="flex flex-col gap-2">
						{recipes.map((item) => {
							const itemPortions = recipePortions.portionsFor(item.recipeId);
							const override = itemPortions !== null;
							return (
								<li
									key={item.recipeId}
									data-portion-override={override ? "true" : "false"}
									className={`flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md border px-3 py-2 ${
										override ? "border-accent bg-accent/5" : "border-border bg-surface"
									}`}
								>
									<span className="min-w-0 flex-1 text-sm font-medium text-ink">
										{item.title}
									</span>
									{item.servings != null && item.servings > 0 && (
										<span className="whitespace-nowrap text-xs text-muted">
											Serves {item.servings}
										</span>
									)}
									<RecipePortionControl
										planId={planId}
										recipeId={item.recipeId}
										recipeTitle={item.title}
										portions={itemPortions}
										busy={recipePortions.savingFor(item.recipeId)}
										error={recipePortions.errorFor(item.recipeId)}
										onChange={(next) => recipePortions.setPortions(item.recipeId, next)}
									/>
								</li>
							);
						})}
					</ul>
				</section>
			)}

			{loading && (
				<p className="py-4 text-sm text-muted">Loading...</p>
			)}

			{error && (
				<p className="mb-4 rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-600 dark:border-red-900/50 dark:bg-red-900/30 dark:text-red-400">
					{error}
				</p>
			)}

			{listReady && !error && (
				<form
					onSubmit={(event) => {
						void handleAddExtra(event);
					}}
					className="mb-6 rounded-md border border-border bg-surface p-3"
					aria-labelledby="add-extra-heading"
				>
					<h2 id="add-extra-heading" className="mb-2 text-sm font-medium text-ink">
						Add an extra
					</h2>
					<div className="flex flex-col gap-2 sm:flex-row sm:items-end">
						<div className="min-w-0 flex-1">
							<label htmlFor="extra-name" className="mb-1 block text-xs font-medium text-ink">
								Item name
							</label>
							<Input
								ref={extraNameInputRef}
								id="extra-name"
								type="text"
								name="extra-name"
								autoComplete="off"
								className={EXTRA_FOCUS_SCROLL_CLASS}
								value={extraName}
								onChange={(event) => {
									extraNameEditedRef.current = true;
									setExtraName(event.target.value);
								}}
								aria-invalid={Boolean(extraFormError) && extraFormError !== EXTRA_AMOUNT_TOO_LONG_ERROR}
								aria-describedby={
									extraFormError && extraFormError !== EXTRA_AMOUNT_TOO_LONG_ERROR
										? "extra-form-error"
										: undefined
								}
							/>
						</div>
						<div className="sm:w-40">
							<label htmlFor="extra-amount" className="mb-1 block text-xs font-medium text-ink">
								Amount (optional)
							</label>
							<Input
								ref={extraAmountInputRef}
								id="extra-amount"
								type="text"
								name="extra-amount"
								autoComplete="off"
								className={EXTRA_FOCUS_SCROLL_CLASS}
								value={extraAmount}
								onChange={(event) => {
									extraAmountEditedRef.current = true;
									setExtraAmount(event.target.value);
								}}
								placeholder="e.g. 2 pints"
								aria-invalid={extraFormError === EXTRA_AMOUNT_TOO_LONG_ERROR}
								aria-describedby={
									extraFormError === EXTRA_AMOUNT_TOO_LONG_ERROR ? "extra-form-error" : undefined
								}
							/>
						</div>
						<Button
							type="submit"
							size="sm"
							className={`min-h-11 sm:mb-0 ${EXTRA_FOCUS_SCROLL_CLASS}`}
							disabled={addingExtra}
						>
							{addingExtra ? "Adding..." : "Add"}
						</Button>
					</div>
					{extraFormError && (
						<p
							id="extra-form-error"
							role="alert"
							className="mt-2 text-sm text-red-600 dark:text-red-400"
						>
							{extraFormError}
						</p>
					)}
				</form>
			)}

			{!loading && !error && listReady && items.length === 0 && extras.length === 0 && (
				<p className="py-4 text-sm text-muted">No ingredients found for this plan.</p>
			)}

			{showList && (
				viewMode === "shop" && shopLayout === "guided" ? (
					<GuidedShopping
						items={keyedVisible}
						retailerName={currentRetailer.name}
						retailerSlug={selectedRetailer}
						choices={activeChoices}
						progress={progress}
						reviewKeys={reviewKeys}
						notice={listNotice}
						onDone={(key) =>
							updateProgress((prev) =>
								markQuantityChecked(markItemDone(keyedVisible, prev, key), key, qtyForKey(key)),
							)
						}
						onSkip={(key) => updateProgress((prev) => markItemSkipped(keyedVisible, prev, key))}
						onBack={() => updateProgress((prev) => goToPreviousItem(keyedVisible, prev))}
						onReset={() => updateProgress(() => emptyGuidedProgress())}
						onReviewSkipped={() => updateProgress((prev) => reviewSkippedItems(keyedVisible, prev))}
						onCopy={() => {
							void handleGuidedCopy();
						}}
						onShare={() => {
							void handleGuidedShare();
						}}
						onRemoveExtra={(extraId) => {
							void handleRemoveExtra(extraId);
						}}
						removingExtraIds={removingExtraIds}
						removeError={guidedRemoveError}
						focusNonce={guidedFocusNonce}
						removeFocusNonce={guidedRemoveFocusNonce}
					/>
				) : (
					<>
						{grouped.aisles.map((group) => (
							<Fragment key={group.aisle}>
								{renderSection(group.aisle, group.items)}
							</Fragment>
						))}
						{!hidePantry && renderSection("Pantry Ingredients", pantryItems)}
					</>
				)
			)}
		</div>
	);
}
