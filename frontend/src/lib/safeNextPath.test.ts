import { describe, expect, it } from "vitest";
import { safeNextPath } from "./safeNextPath";

describe("safeNextPath", () => {
	it("keeps same-origin paths, including a query and hash", () => {
		expect(safeNextPath("/plan/new")).toBe("/plan/new");
		expect(safeNextPath("/recipes/12/edit")).toBe("/recipes/12/edit");
		expect(safeNextPath("/plan/new?x=1#section")).toBe("/plan/new?x=1#section");
		expect(safeNextPath("/")).toBe("/");
	});

	it("falls back when next is missing or not a path", () => {
		expect(safeNextPath(null)).toBe("/");
		expect(safeNextPath(undefined)).toBe("/");
		expect(safeNextPath("")).toBe("/");
		expect(safeNextPath("plan/new")).toBe("/");
		expect(safeNextPath("https://evil.example.com")).toBe("/");
		expect(safeNextPath("http://evil.example.com")).toBe("/");
		expect(safeNextPath("javascript:alert(1)")).toBe("/");
	});

	it("rejects protocol-relative URLs", () => {
		expect(safeNextPath("//evil.example.com")).toBe("/");
		expect(safeNextPath("///evil.example.com")).toBe("/");
		expect(safeNextPath("//evil.example.com/path")).toBe("/");
	});

	it("rejects backslash forms the URL parser treats as another host", () => {
		for (const next of [
			"/\\evil.example.com",
			"/\\\\evil.example.com",
			"/\\/evil.example.com",
			"/\\/\\/evil.example.com",
			"/\\evil.example.com\\@dinnerdroid.vercel.app",
		]) {
			expect(safeNextPath(next), next).toBe("/");
			const parsed = new URL(next, "https://dinner-droid.invalid");
			expect(parsed.origin, next).not.toBe("https://dinner-droid.invalid");
		}
	});

	it("rejects control characters the URL parser strips into a protocol-relative URL", () => {
		expect(safeNextPath("/\t/evil.example.com")).toBe("/");
		expect(safeNextPath("/\n/evil.example.com")).toBe("/");
		expect(safeNextPath("/\r/evil.example.com")).toBe("/");
		expect(safeNextPath(`/\u0000/evil.example.com`)).toBe("/");
		expect(new URL("/\t/evil.example.com", "https://dinner-droid.invalid").origin).toBe(
			"https://evil.example.com",
		);
	});
});
