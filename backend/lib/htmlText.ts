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

function isNameChar(char: string): boolean {
	const code = char.charCodeAt(0);
	return (code >= 48 && code <= 57) || (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

function foldAscii(code: number): number {
	return code >= 65 && code <= 90 ? code + 32 : code;
}

type TagKind = "script" | "style" | "br" | "block-end" | "other";

const BLOCK_END_NAMES = new Set(["p", "div", "li", "tr", "section", "h1", "h2", "h3", "h4", "h5", "h6"]);

/** Classify one `<...>` slice. The slice includes both brackets. */
function classifyTag(raw: string): TagKind {
	let index = 1;
	let closing = false;
	if (raw[index] === "/") {
		closing = true;
		index += 1;
	}
	const nameStart = index;
	while (index < raw.length - 1 && isNameChar(raw[index] ?? "")) index += 1;
	if (index === nameStart) return "other";
	const name = raw.slice(nameStart, index).toLowerCase();
	const rest = raw.slice(index, -1);
	if (!closing && (name === "script" || name === "style")) return name;
	if (!closing && name === "br" && /^\s*\/?$/.test(rest)) return "br";
	if (closing && rest === "" && BLOCK_END_NAMES.has(name)) return "block-end";
	return "other";
}

/**
 * Index just after the first `</name>` at or after `from`.
 * A failed search is remembered so later tags do not scan the same suffix again.
 */
function indexOfClosingTag(
	value: string,
	from: number,
	name: "script" | "style",
	absentAfter: { script: number; style: number },
): number {
	if (from >= absentAfter[name]) return -1;
	const needle = `</${name}>`;
	const needleLength = needle.length;
	for (let index = from; index <= value.length - needleLength; index += 1) {
		let matched = true;
		for (let offset = 0; offset < needleLength; offset += 1) {
			if (foldAscii(value.charCodeAt(index + offset)) !== needle.charCodeAt(offset)) {
				matched = false;
				break;
			}
		}
		if (matched) return index + needleLength;
	}
	absentAfter[name] = from;
	return -1;
}

/**
 * Remove tags in one forward pass. An unclosed `<` is left as text, matching a
 * search that requires `>`. Script and style bodies are dropped only when the
 * closing tag is present.
 */
function stripTags(value: string): string {
	const parts: string[] = [];
	const absentAfter = { script: value.length + 1, style: value.length + 1 };
	let index = 0;
	while (index < value.length) {
		const start = value.indexOf("<", index);
		if (start === -1) {
			parts.push(value.slice(index));
			break;
		}
		if (start > index) parts.push(value.slice(index, start));
		const end = value.indexOf(">", start + 1);
		if (end === -1) {
			parts.push(value.slice(start));
			break;
		}
		const kind = classifyTag(value.slice(start, end + 1));
		if (kind === "script" || kind === "style") {
			const closeAt = indexOfClosingTag(value, end + 1, kind, absentAfter);
			if (closeAt !== -1) {
				parts.push(" ");
				index = closeAt;
				continue;
			}
		}
		parts.push(kind === "br" || kind === "block-end" ? "\n" : " ");
		index = end + 1;
	}
	return parts.join("");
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
