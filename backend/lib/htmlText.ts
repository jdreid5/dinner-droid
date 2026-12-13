/**
 * Turn untrusted page text into plain text.
 * Tags are removed before entities are decoded, then tags are removed again
 * so an encoded tag cannot survive as markup. Nothing here fetches or parses JSON.
 */

const NAMED_ENTITIES: Record<string, string> = {
	amp: "&",
	lt: "<",
	gt: ">",
	quot: '"',
	apos: "'",
	nbsp: " ",
	hellip: "…",
	ndash: "–",
	mdash: "—",
	rsquo: "’",
	lsquo: "‘",
	rdquo: "”",
	ldquo: "“",
	deg: "°",
	copy: "©",
	reg: "®",
	trade: "™",
	bull: "•",
	middot: "·",
	times: "×",
	frac12: "½",
	frac14: "¼",
	frac34: "¾",
};

function codePointToChar(code: number): string | null {
	if (!Number.isInteger(code) || code < 0 || code > 0x10ffff) return null;
	if (code >= 0xd800 && code <= 0xdfff) return null;
	if ((code < 32 && code !== 9 && code !== 10 && code !== 13) || code === 127) return "";
	return String.fromCodePoint(code);
}

function decodeEntitiesOnce(value: string): string {
	return value.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z][a-zA-Z0-9]+);/g, (entity, body: string) => {
		if (body[0] === "#") {
			const hex = body[1] === "x" || body[1] === "X";
			const code = hex ? Number.parseInt(body.slice(2), 16) : Number.parseInt(body.slice(1), 10);
			return codePointToChar(code) ?? entity;
		}
		return NAMED_ENTITIES[body.toLowerCase()] ?? entity;
	});
}

function stripTags(value: string): string {
	return value
		.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
		.replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
		.replace(/<br\s*\/?>/gi, "\n")
		.replace(/<\/(p|div|li|h[1-6]|tr|section)>/gi, "\n")
		.replace(/<[^>]*>/g, " ");
}

export function sanitizeRecipeText(value: string, mode: "inline" | "lines" = "inline"): string {
	let text = value.replace(/^\uFEFF/, "");
	text = stripTags(text);
	text = decodeEntitiesOnce(decodeEntitiesOnce(text));
	text = stripTags(text);
	text = text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "");
	if (mode === "inline") {
		return text
			.replace(/\s+/g, " ")
			.replace(/\s+([.,;:!?])/g, "$1")
			.trim();
	}
	return text
		.split(/\r?\n/)
		.map((line) => line.replace(/[ \t\f\v]+/g, " ").trim())
		.filter((line) => line.length > 0)
		.join("\n")
		.trim();
}

export function capText(value: string, maxLength: number): string {
	const chars = Array.from(value);
	if (chars.length <= maxLength) return value;
	return chars.slice(0, maxLength).join("").trim();
}
