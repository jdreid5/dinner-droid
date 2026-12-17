/**
 * Decide whether a URL is safe to fetch for recipe import.
 * IP classification is pure: DNS and the socket live in safeFetch.
 * IPv4 and IPv6 use separate block lists. Node treats an IPv4 address as
 * matching an IPv4-mapped IPv6 rule, so the mapped range must not sit on the
 * list that checks public IPv4 addresses.
 */

import { BlockList, isIP } from "net";

export const IMPORT_URL_MAX_LENGTH = 2048;

export type UrlRejectionReason = "invalid" | "scheme" | "credentials" | "port" | "blocked";

export type ValidatedImportUrl = {
	href: string;
	protocol: "http:" | "https:";
	hostname: string;
	port: number;
	path: string;
	hostHeader: string;
};

export type UrlValidation =
	| { ok: true; url: ValidatedImportUrl }
	| { ok: false; reason: UrlRejectionReason };

const IPV4_CIDRS: readonly (readonly [string, number])[] = [
	["0.0.0.0", 8],
	["10.0.0.0", 8],
	["100.64.0.0", 10],
	["127.0.0.0", 8],
	["169.254.0.0", 16],
	["172.16.0.0", 12],
	["192.0.0.0", 24],
	["192.0.2.0", 24],
	["192.31.196.0", 24],
	["192.52.193.0", 24],
	["192.88.99.0", 24],
	["192.168.0.0", 16],
	["192.175.48.0", 24],
	["198.18.0.0", 15],
	["198.51.100.0", 24],
	["203.0.113.0", 24],
	["224.0.0.0", 4],
	["240.0.0.0", 4],
];

const IPV6_CIDRS: readonly (readonly [string, number])[] = [
	["::", 96],
	["::ffff:0:0", 96],
	["64:ff9b:1::", 48],
	["100::", 64],
	["2001::", 32],
	["2001:2::", 48],
	["2001:10::", 28],
	["2001:db8::", 32],
	["2002::", 16],
	["fc00::", 7],
	["fe80::", 10],
	["fec0::", 10],
	["ff00::", 8],
];

const BLOCKED_NAMES = new Set([
	"localhost",
	"localhost.localdomain",
	"metadata.google.internal",
	"metadata.google.com",
]);

const ipv4Block = new BlockList();
for (const [network, prefix] of IPV4_CIDRS) {
	ipv4Block.addSubnet(network, prefix, "ipv4");
}

const ipv6Block = new BlockList();
for (const [network, prefix] of IPV6_CIDRS) {
	ipv6Block.addSubnet(network, prefix, "ipv6");
}

export function normalizeHostname(hostname: string): string {
	let host = hostname.trim().toLowerCase();
	if (host.startsWith("[") && host.endsWith("]")) {
		host = host.slice(1, -1);
	}
	return host.replace(/\.+$/, "");
}

function ipv6Bytes(ip: string): Uint8Array | null {
	if (isIP(ip) !== 6) return null;
	const halves = ip.split("::");
	if (halves.length > 2) return null;

	const parseGroups = (part: string): number[] | null => {
		if (!part) return [];
		const groups: number[] = [];
		for (const piece of part.split(":")) {
			if (piece.includes(".")) {
				const octets = piece.split(".");
				if (octets.length !== 4) return null;
				const nums = octets.map((octet) => Number(octet));
				if (nums.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)) return null;
				const hi = nums[0];
				const mid = nums[1];
				const lo = nums[2];
				const last = nums[3];
				if (hi === undefined || mid === undefined || lo === undefined || last === undefined) return null;
				groups.push((hi << 8) | mid, (lo << 8) | last);
				continue;
			}
			if (!/^[0-9a-f]{1,4}$/i.test(piece)) return null;
			groups.push(Number.parseInt(piece, 16));
		}
		return groups;
	};

	const head = parseGroups(halves[0] ?? "");
	const tail = halves.length === 2 ? parseGroups(halves[1] ?? "") : [];
	if (!head || !tail) return null;
	const missing = 8 - head.length - tail.length;
	if (missing < 0) return null;
	const groups = [...head, ...new Array<number>(missing).fill(0), ...tail];
	if (groups.length !== 8) return null;
	const bytes = new Uint8Array(16);
	groups.forEach((group, index) => {
		bytes[index * 2] = (group >> 8) & 0xff;
		bytes[index * 2 + 1] = group & 0xff;
	});
	return bytes;
}

function isIpv4Mapped(bytes: Uint8Array): boolean {
	for (let index = 0; index < 10; index += 1) {
		if (bytes[index] !== 0) return false;
	}
	return bytes[10] === 0xff && bytes[11] === 0xff;
}

/** Well-known NAT64 prefix 64:ff9b::/96. The last four bytes are an IPv4 address. */
function nat64EmbeddedIpv4(bytes: Uint8Array): string | null {
	const prefix = [0x00, 0x64, 0xff, 0x9b, 0, 0, 0, 0, 0, 0, 0, 0];
	for (let index = 0; index < prefix.length; index += 1) {
		if (bytes[index] !== prefix[index]) return null;
	}
	return `${bytes[12]}.${bytes[13]}.${bytes[14]}.${bytes[15]}`;
}

export function isBlockedIp(ip: string): boolean {
	const kind = isIP(ip);
	if (kind === 4) return ipv4Block.check(ip, "ipv4");
	if (kind !== 6) return false;
	const bytes = ipv6Bytes(ip);
	if (bytes && isIpv4Mapped(bytes)) return true;
	if (bytes) {
		const embedded = nat64EmbeddedIpv4(bytes);
		if (embedded && isBlockedIp(embedded)) return true;
	}
	return ipv6Block.check(ip, "ipv6");
}

export function isBlockedHostname(hostname: string): boolean {
	const host = normalizeHostname(hostname);
	if (!host) return true;
	if (BLOCKED_NAMES.has(host)) return true;
	if (host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) return true;
	if (isIP(host)) return isBlockedIp(host);
	return false;
}

function defaultPort(protocol: "http:" | "https:"): number {
	return protocol === "https:" ? 443 : 80;
}

function formatHostHeader(hostname: string, protocol: "http:" | "https:", port: number): string {
	const bare = isIP(hostname) === 6 ? `[${hostname}]` : hostname;
	return port === defaultPort(protocol) ? bare : `${bare}:${port}`;
}

export function validateImportUrl(raw: unknown): UrlValidation {
	if (typeof raw !== "string") return { ok: false, reason: "invalid" };
	if (raw.length === 0 || raw.length > IMPORT_URL_MAX_LENGTH) return { ok: false, reason: "invalid" };
	if (/[\u0000-\u001F\u007F\s]/.test(raw)) return { ok: false, reason: "invalid" };

	let parsed: URL;
	try {
		parsed = new URL(raw);
	} catch {
		return { ok: false, reason: "invalid" };
	}

	if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
		return { ok: false, reason: "scheme" };
	}
	const protocol = parsed.protocol;
	if (parsed.username !== "" || parsed.password !== "") {
		return { ok: false, reason: "credentials" };
	}

	const port = parsed.port === "" ? defaultPort(protocol) : Number(parsed.port);
	if (!Number.isInteger(port) || (port !== 80 && port !== 443)) {
		return { ok: false, reason: "port" };
	}

	const hostname = normalizeHostname(parsed.hostname);
	if (!hostname || hostname.includes("%")) return { ok: false, reason: "invalid" };
	if (isBlockedHostname(hostname)) return { ok: false, reason: "blocked" };

	const path = `${parsed.pathname || "/"}${parsed.search}`;
	const hostHeader = formatHostHeader(hostname, protocol, port);
	return {
		ok: true,
		url: {
			href: `${protocol}//${hostHeader}${path}`,
			protocol,
			hostname,
			port,
			path,
			hostHeader,
		},
	};
}
