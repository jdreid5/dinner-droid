import { afterEach, describe, expect, it, vi } from "vitest";
import {
	DEFAULT_OVERALL_PORTIONS,
	MAX_OVERALL_PORTIONS,
	MIN_OVERALL_PORTIONS,
	OVERALL_PORTIONS_STORAGE_KEY,
	normalizePlanItemPortions,
	parseOverallPortions,
	readOverallPortions,
	resetOverallPortionsCache,
	writeOverallPortions,
} from "./portions";

describe("parseOverallPortions", () => {
	it("uses 2 when the stored value is missing", () => {
		expect(parseOverallPortions(null)).toBe(DEFAULT_OVERALL_PORTIONS);
		expect(parseOverallPortions(undefined)).toBe(DEFAULT_OVERALL_PORTIONS);
	});

	it("accepts the boundaries and surrounding whitespace", () => {
		expect(parseOverallPortions("1")).toBe(MIN_OVERALL_PORTIONS);
		expect(parseOverallPortions("10")).toBe(MAX_OVERALL_PORTIONS);
		expect(parseOverallPortions(" 4 ")).toBe(4);
		expect(parseOverallPortions("\n6\t")).toBe(6);
		expect(parseOverallPortions("08")).toBe(8);
	});

	it.each([
		"",
		" ",
		"0",
		"11",
		"21",
		"-1",
		"1.5",
		"2.0",
		"nope",
		"null",
		"undefined",
		"NaN",
		"true",
		"false",
		"4abc",
		"1e1",
		"+4",
		"4.0",
		"Infinity",
	])("falls back to 2 for invalid stored value %j", (raw) => {
		expect(parseOverallPortions(raw)).toBe(DEFAULT_OVERALL_PORTIONS);
	});
});

describe("normalizePlanItemPortions", () => {
	it("keeps integers from 1 to 20 and null", () => {
		expect(normalizePlanItemPortions(null)).toBeNull();
		expect(normalizePlanItemPortions(undefined)).toBeNull();
		expect(normalizePlanItemPortions(1)).toBe(1);
		expect(normalizePlanItemPortions(20)).toBe(20);
	});

	it.each([0, 21, -1, 1.5, "4", true, false, Number.NaN, Number.POSITIVE_INFINITY])(
		"rejects %j",
		(value) => {
			expect(normalizePlanItemPortions(value)).toBeNull();
		},
	);
});

describe("overall portions storage", () => {
	afterEach(() => {
		resetOverallPortionsCache();
		window.localStorage.clear();
		vi.restoreAllMocks();
	});

	it("reads a valid stored value and falls back when it is missing or invalid", () => {
		expect(readOverallPortions()).toBe(2);

		window.localStorage.setItem(OVERALL_PORTIONS_STORAGE_KEY, "7");
		expect(readOverallPortions()).toBe(7);

		window.localStorage.setItem(OVERALL_PORTIONS_STORAGE_KEY, "banana");
		expect(readOverallPortions()).toBe(2);
		expect(window.localStorage.getItem(OVERALL_PORTIONS_STORAGE_KEY)).toBe("banana");
	});

	it("writes the clamped value and leaves an in-memory value when storage throws", () => {
		writeOverallPortions(4);
		expect(window.localStorage.getItem(OVERALL_PORTIONS_STORAGE_KEY)).toBe("4");

		writeOverallPortions(0);
		expect(readOverallPortions()).toBe(1);

		writeOverallPortions(99);
		expect(readOverallPortions()).toBe(10);

		writeOverallPortions(1.5);
		expect(readOverallPortions()).toBe(2);

		vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
			throw new Error("storage denied");
		});
		writeOverallPortions(6);
		expect(readOverallPortions()).toBe(6);

		vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
			throw new Error("storage denied");
		});
		resetOverallPortionsCache();
		expect(readOverallPortions()).toBe(2);
	});
});
