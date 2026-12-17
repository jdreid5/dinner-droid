const SAME_ORIGIN_BASE = "https://dinner-droid.invalid";

/**
 * Post-login destination from a `next` query value.
 *
 * Only a path that the URL parser keeps on the same host is returned.
 * A leading `//` is the usual protocol-relative form. A backslash is also a
 * slash to that parser, and tab, newline, and carriage return are removed, so
 * `/\example.com` and a tab before a second slash would otherwise leave this
 * site. Those values, other schemes, and ASCII control characters fall back
 * to `/`.
 */
export function safeNextPath(next: string | null | undefined): string {
	if (typeof next !== "string" || next.length === 0 || next[0] !== "/") {
		return "/";
	}
	if (next.startsWith("//") || next.includes("\\") || /[\u0000-\u001F\u007F]/.test(next)) {
		return "/";
	}

	try {
		const url = new URL(next, SAME_ORIGIN_BASE);
		if (url.origin !== SAME_ORIGIN_BASE || !url.pathname.startsWith("/")) {
			return "/";
		}
		return next;
	} catch {
		return "/";
	}
}
