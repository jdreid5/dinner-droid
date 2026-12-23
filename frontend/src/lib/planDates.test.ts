import { describe, expect, it } from "vitest";
import { formatPlanDate, planDateInputValue } from "./planDates";

describe("plan dates in UK time", () => {
	it("treats a 23:30Z summer timestamp as the next UK day", () => {
		expect(planDateInputValue("2026-07-15T23:30:00.000Z")).toBe("2026-07-16");
		expect(formatPlanDate("2026-07-15T23:30:00.000Z")).toMatch(/16 July 2026/);
	});

	it("keeps a date-only plan on that calendar day", () => {
		expect(planDateInputValue("2026-12-20T00:00:00.000Z")).toBe("2026-12-20");
		expect(formatPlanDate("2026-12-20T00:00:00.000Z")).toMatch(/20 December 2026/);
	});

	it("keeps a winter 23:30Z timestamp on the same UK day", () => {
		expect(planDateInputValue("2026-01-15T23:30:00.000Z")).toBe("2026-01-15");
		expect(formatPlanDate("2026-01-15T23:30:00.000Z")).toMatch(/15 January 2026/);
	});
});
