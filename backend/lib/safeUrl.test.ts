import { describe, expect, it } from "vitest";
import { isBlockedHostname, isBlockedIp, validateImportUrl } from "./safeUrl";

const BLOCKED_IPV4 = [
	["0.0.0.0/8", "0.0.0.0"],
	["0.0.0.0/8", "0.255.255.255"],
	["10.0.0.0/8", "10.0.0.1"],
	["10.0.0.0/8", "10.255.255.255"],
	["100.64.0.0/10", "100.64.0.0"],
	["100.64.0.0/10", "100.100.100.200"],
	["100.64.0.0/10", "100.127.255.255"],
	["127.0.0.0/8", "127.0.0.1"],
	["127.0.0.0/8", "127.255.255.255"],
	["169.254.0.0/16", "169.254.0.1"],
	["169.254.0.0/16", "169.254.169.254"],
	["172.16.0.0/12", "172.16.0.0"],
	["172.16.0.0/12", "172.31.255.255"],
	["192.0.0.0/24", "192.0.0.1"],
	["192.0.0.0/24", "192.0.0.8"],
	["192.0.2.0/24", "192.0.2.1"],
	["192.31.196.0/24", "192.31.196.1"],
	["192.52.193.0/24", "192.52.193.1"],
	["192.88.99.0/24", "192.88.99.1"],
	["192.168.0.0/16", "192.168.0.1"],
	["192.168.0.0/16", "192.168.255.255"],
	["192.175.48.0/24", "192.175.48.1"],
	["198.18.0.0/15", "198.18.0.1"],
	["198.18.0.0/15", "198.19.255.1"],
	["198.51.100.0/24", "198.51.100.1"],
	["203.0.113.0/24", "203.0.113.1"],
	["224.0.0.0/4", "224.0.0.1"],
	["224.0.0.0/4", "239.255.255.255"],
	["240.0.0.0/4", "240.0.0.1"],
	["240.0.0.0/4", "255.255.255.255"],
] as const;

const ALLOWED_IPV4 = [
	"1.1.1.1",
	"8.8.8.8",
	"9.9.9.9",
	"11.0.0.1",
	"100.63.255.255",
	"100.128.0.1",
	"172.15.255.255",
	"172.32.0.1",
	"192.0.1.1",
	"192.167.255.255",
	"192.169.0.1",
	"223.255.255.255",
];

const BLOCKED_IPV6 = [
	["unspecified", "::"],
	["loopback", "::1"],
	["unique-local", "fc00::1"],
	["unique-local", "fd00::1"],
	["unique-local", "fd00:ec2::254"],
	["link-local", "fe80::1"],
	["multicast", "ff02::1"],
	["ipv4-mapped loopback", "::ffff:127.0.0.1"],
	["ipv4-mapped hex", "::ffff:7f00:1"],
	["ipv4-mapped public", "::ffff:8.8.8.8"],
	["ipv4-mapped public hex", "::ffff:808:808"],
	["documentation", "2001:db8::1"],
	["discard", "100::1"],
	["benchmark", "2001:2::1"],
	["teredo", "2001:0:1::"],
	["6to4", "2002:808:808::"],
	["6to4 private", "2002:7f00:1::"],
	["nat64 local", "64:ff9b:1::1"],
	["nat64 embedded loopback", "64:ff9b::7f00:1"],
	["nat64 embedded private", "64:ff9b::a00:1"],
	["site-local", "fec0::1"],
];

describe("isBlockedIp", () => {
	it.each(BLOCKED_IPV4)("blocks %s address %s", (_range, ip) => {
		expect(isBlockedIp(ip)).toBe(true);
	});

	it.each(ALLOWED_IPV4)("allows public address %s", (ip) => {
		expect(isBlockedIp(ip)).toBe(false);
	});

	it.each(BLOCKED_IPV6)("blocks IPv6 %s %s", (_label, ip) => {
		expect(isBlockedIp(ip)).toBe(true);
	});

	it("allows a public IPv6 address and a NAT64 address embedding a public IPv4", () => {
		expect(isBlockedIp("2606:4700:4700::1111")).toBe(false);
		expect(isBlockedIp("64:ff9b::808:808")).toBe(false);
	});

	it("does not treat a hostname as an IP", () => {
		expect(isBlockedIp("example.com")).toBe(false);
	});
});

describe("isBlockedHostname", () => {
	it.each([
		"localhost",
		"LOCALHOST",
		"localhost.localdomain",
		"foo.localhost",
		"printer.local",
		"metadata.google.internal",
		"metadata.google.com",
		"something.internal",
	])("blocks %s", (hostname) => {
		expect(isBlockedHostname(hostname)).toBe(true);
	});

	it("allows a public hostname", () => {
		expect(isBlockedHostname("recipes.example")).toBe(false);
		expect(isBlockedHostname("example.com.")).toBe(false);
	});
});

describe("validateImportUrl", () => {
	it("accepts http and https on ports 80 and 443", () => {
		expect(validateImportUrl("https://example.com/recipes/soup?x=1")).toEqual({
			ok: true,
			url: {
				href: "https://example.com/recipes/soup?x=1",
				protocol: "https:",
				hostname: "example.com",
				port: 443,
				path: "/recipes/soup?x=1",
				hostHeader: "example.com",
			},
		});
		expect(validateImportUrl("http://example.com:80/a").ok).toBe(true);
		expect(validateImportUrl("https://example.com:443/a").ok).toBe(true);
		expect(validateImportUrl("http://example.com:443/a")).toMatchObject({
			ok: true,
			url: { port: 443, hostHeader: "example.com:443" },
		});
		expect(validateImportUrl("https://8.8.8.8/a").ok).toBe(true);
		expect(validateImportUrl("https://[2606:4700:4700::1111]/recipe")).toMatchObject({
			ok: true,
			url: {
				hostname: "2606:4700:4700::1111",
				port: 443,
				hostHeader: "[2606:4700:4700::1111]",
				path: "/recipe",
			},
		});
	});

	it.each([
		"javascript:alert(1)",
		"JAVASCRIPT:alert(1)",
		"data:text/html,hi",
		"file:///etc/passwd",
		"ftp://example.com/image.jpg",
		"gopher://example.com/",
		"vbscript:msgbox(1)",
	])("rejects scheme %s", (url) => {
		expect(validateImportUrl(url)).toEqual({ ok: false, reason: "scheme" });
	});

	it.each([
		"https://user:pass@example.com/img.png",
		"https://user@example.com/img.png",
		"http://user:@example.com/",
	])("rejects credentials in %s", (url) => {
		expect(validateImportUrl(url)).toEqual({ ok: false, reason: "credentials" });
	});

	it.each([
		"http://example.com:8080/",
		"https://example.com:8443/recipe",
		"http://example.com:22/",
		"https://1.1.1.1:8443/",
		"http://example.com:0/",
	])("rejects non-standard port %s", (url) => {
		expect(validateImportUrl(url)).toEqual({ ok: false, reason: "port" });
	});

	it.each([
		"http://127.0.0.1/",
		"http://127.0.0.1/latest/meta-data",
		"http://2130706433/",
		"http://0x7f000001/",
		"http://127.1/",
		"http://0177.0.0.1/",
		"http://0x7f.0.0.1/",
		"http://10.0.0.1/secret",
		"http://192.168.1.1/",
		"http://172.16.0.1/",
		"http://169.254.169.254/latest/meta-data",
		"http://0.0.0.0/",
		"http://100.64.0.1/",
		"http://[::1]/",
		"http://[::ffff:127.0.0.1]/",
		"http://[::ffff:8.8.8.8]/",
		"http://[fd00::1]/",
		"http://[fe80::1]/",
		"http://localhost/recipe",
		"http://localhost:80/",
		"https://metadata.google.internal/computeMetadata/v1/",
		"http://printer.local/",
		"http://foo.internal/recipe",
	])("rejects blocked target %s", (url) => {
		expect(validateImportUrl(url)).toEqual({ ok: false, reason: "blocked" });
	});

	it.each([
		"",
		"   ",
		"not a url",
		"https://",
		"//example.com/a",
		"/relative",
		"https://example.com/path\nwith-newline",
		`https://example.com/${"a".repeat(2048)}`,
		null,
		1,
	])("rejects invalid value %s", (url) => {
		expect(validateImportUrl(url)).toEqual({ ok: false, reason: "invalid" });
	});
});
