import { describe, expect, it } from "vitest";
import { ApiError, getUserFacingErrorMessage } from "./api";

describe("ApiError", () => {
	it("creates an error with status and body information", () => {
		const error = new ApiError(
			"Not found",
			404,
			"Not Found",
			'{"error": "Resource not found"}'
		);

		expect(error.message).toBe("Not found");
		expect(error.status).toBe(404);
		expect(error.statusText).toBe("Not Found");
		expect(error.body).toBe('{"error": "Resource not found"}');
		expect(error.name).toBe("ApiError");
	});

	it("extends Error correctly", () => {
		const error = new ApiError("Test error", 500, "Server Error", "{}");
		expect(error instanceof Error).toBe(true);
		expect(error instanceof ApiError).toBe(true);
	});
});

describe("getUserFacingErrorMessage", () => {
	it("extracts message from ApiError", () => {
		const error = new ApiError("Please log in", 401, "Unauthorized", "{}");
		const message = getUserFacingErrorMessage(error, "Default message");
		expect(message).toBe("Please log in");
	});

	it("extracts message from standard Error", () => {
		const error = new Error("Network connection failed");
		const message = getUserFacingErrorMessage(error, "Default message");
		expect(message).toBe("Network connection failed");
	});

	it("returns fallback for unknown error types", () => {
		const message = getUserFacingErrorMessage(
			{ random: "object" },
			"Something went wrong"
		);
		expect(message).toBe("Something went wrong");
	});

	it("returns fallback for Error with HTML content", () => {
		const error = new Error("<html><body>Error page</body></html>");
		const message = getUserFacingErrorMessage(error, "Server error");
		expect(message).toBe("Server error");
	});

	it("handles null and undefined errors", () => {
		expect(getUserFacingErrorMessage(null, "Fallback")).toBe("Fallback");
		expect(getUserFacingErrorMessage(undefined, "Fallback")).toBe("Fallback");
	});
});
