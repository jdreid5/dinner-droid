import http from "http";
import zlib from "zlib";
import type { AddressInfo } from "net";
import { describe, expect, it } from "vitest";
import {
	createPinnedLookup,
	fetchRecipeHtml,
	isHtmlContentType,
	nodeTransport,
	RECIPE_IMPORT_USER_AGENT,
	SafeFetchError,
	type SafeFetchExchange,
	type SafeFetchReply,
	type SafeFetchTransport,
} from "./safeFetch";

const PUBLIC_IP = "93.184.216.34";

function htmlReply(html: string, headers: SafeFetchReply["headers"] = {}): SafeFetchReply {
	return {
		status: 200,
		headers: { "content-type": "text/html; charset=utf-8", ...headers },
		body: Buffer.from(html),
	};
}

function publicResolve(addresses: string[] = [PUBLIC_IP]) {
	return async () => addresses;
}

describe("isHtmlContentType", () => {
	it("accepts html and xhtml, including a charset", () => {
		expect(isHtmlContentType("text/html")).toBe(true);
		expect(isHtmlContentType("text/html; charset=utf-8")).toBe(true);
		expect(isHtmlContentType("TEXT/HTML;charset=UTF-8")).toBe(true);
		expect(isHtmlContentType("application/xhtml+xml")).toBe(true);
	});

	it("rejects other media types", () => {
		expect(isHtmlContentType(undefined)).toBe(false);
		expect(isHtmlContentType("application/json")).toBe(false);
		expect(isHtmlContentType("text/plain")).toBe(false);
		expect(isHtmlContentType("text/plain; charset=text/html")).toBe(false);
	});
});

describe("createPinnedLookup", () => {
	it("returns the pinned address and ignores the hostname", () => {
		const lookup = createPinnedLookup("1.2.3.4");
		lookup("evil.example", {}, (err, address, family) => {
			expect(err).toBeNull();
			expect(address).toBe("1.2.3.4");
			expect(family).toBe(4);
		});
		lookup("evil.example", { all: true }, (err, address) => {
			expect(err).toBeNull();
			expect(address).toEqual([{ address: "1.2.3.4", family: 4 }]);
		});
	});
});

describe("fetchRecipeHtml", () => {
	it("pins the connection to the validated address and sends a browser-safe header set", async () => {
		const seen: SafeFetchExchange[] = [];
		const transport: SafeFetchTransport = async (exchange) => {
			seen.push(exchange);
			return htmlReply("<html>ok</html>");
		};
		const page = await fetchRecipeHtml("https://recipes.example/soup", {
			resolve: publicResolve(),
			transport,
		});
		expect(page).toEqual({ html: "<html>ok</html>", finalUrl: "https://recipes.example/soup" });
		expect(seen).toHaveLength(1);
		expect(seen[0]).toMatchObject({
			protocol: "https:",
			hostname: "recipes.example",
			pinnedIp: PUBLIC_IP,
			port: 443,
			path: "/soup",
			hostHeader: "recipes.example",
		});
		expect(seen[0]?.headers["User-Agent"]).toBe(RECIPE_IMPORT_USER_AGENT);
		expect(seen[0]?.headers.Host).toBe("recipes.example");
		expect(seen[0]?.headers.Accept).toContain("text/html");
		expect(Object.keys(seen[0]?.headers ?? {}).map((key) => key.toLowerCase())).not.toContain("cookie");
		expect(Object.keys(seen[0]?.headers ?? {}).map((key) => key.toLowerCase())).not.toContain("authorization");
	});

	it("does not connect when any resolved address is blocked", async () => {
		const transport = async () => {
			throw new Error("transport should not run");
		};
		await expect(
			fetchRecipeHtml("https://mixed.example/a", {
				resolve: publicResolve([PUBLIC_IP, "10.0.0.1"]),
				transport,
			}),
		).rejects.toMatchObject({ code: "blocked" });
		await expect(
			fetchRecipeHtml("https://rebind.example/a", {
				resolve: publicResolve(["127.0.0.1"]),
				transport,
			}),
		).rejects.toMatchObject({ code: "blocked" });
	});

	it("hides resolver failures", async () => {
		const error = await fetchRecipeHtml("https://missing.example/", {
			resolve: async () => {
				throw new Error("getaddrinfo ENOTFOUND secret.internal 169.254.169.254");
			},
			transport: async () => htmlReply("nope"),
		}).catch((err: unknown) => err);
		expect(error).toBeInstanceOf(SafeFetchError);
		expect(error).toMatchObject({ code: "fetch_failed" });
		expect(String(error)).not.toContain("169.254");
		expect(String(error)).not.toContain("secret.internal");
	});

	it.each([
		["http://127.0.0.1/latest/meta-data", "blocked"],
		["http://169.254.169.254/", "blocked"],
		["http://[::1]/", "blocked"],
		["http://10.0.0.1/", "blocked"],
		["ftp://example.com/a", "invalid_url"],
		["https://user:pass@example.com/", "invalid_url"],
		["https://example.com:8443/", "invalid_url"],
	])("rejects %s before connecting (%s)", async (url, code) => {
		const transport = async () => {
			throw new Error("transport should not run");
		};
		await expect(fetchRecipeHtml(url, { resolve: publicResolve(), transport })).rejects.toMatchObject({ code });
	});

	it("follows at most three redirects and re-checks every hop", async () => {
		const calls: string[] = [];
		const transport: SafeFetchTransport = async (exchange) => {
			calls.push(`${exchange.pinnedIp} ${exchange.path}`);
			if (exchange.path === "/d") return htmlReply("<html>done</html>");
			const next = exchange.path === "/a" ? "/b" : exchange.path === "/b" ? "/c" : "/d";
			return { status: 302, headers: { location: next }, body: Buffer.from("SECRET_REDIRECT_BODY") };
		};
		const page = await fetchRecipeHtml("https://recipes.example/a", {
			resolve: publicResolve(),
			transport,
		});
		expect(page.html).toBe("<html>done</html>");
		expect(page.finalUrl).toBe("https://recipes.example/d");
		expect(calls).toEqual([
			`${PUBLIC_IP} /a`,
			`${PUBLIC_IP} /b`,
			`${PUBLIC_IP} /c`,
			`${PUBLIC_IP} /d`,
		]);
	});

	it("stops when a redirect targets a private address and does not return the redirect body", async () => {
		const calls: string[] = [];
		const transport: SafeFetchTransport = async (exchange) => {
			calls.push(exchange.hostname);
			return {
				status: 302,
				headers: { location: "http://127.0.0.1/secret" },
				body: Buffer.from("SECRET_REDIRECT_BODY"),
			};
		};
		const error = await fetchRecipeHtml("https://recipes.example/start", {
			resolve: async (hostname) => (hostname === "recipes.example" ? [PUBLIC_IP] : ["127.0.0.1"]),
			transport,
		}).catch((err: unknown) => err);
		expect(error).toMatchObject({ code: "blocked" });
		expect(String(error)).not.toContain("SECRET_REDIRECT_BODY");
		expect(String(error)).not.toContain("127.0.0.1");
		expect(calls).toEqual(["recipes.example"]);
	});

	it.each([
		"http://10.0.0.1/x",
		"http://192.168.0.5/x",
		"http://169.254.169.254/latest/meta-data",
		"http://[::1]/x",
		"http://[fd00::1]/x",
		"ftp://example.com/x",
		"https://example.com:8080/x",
	])("refuses a redirect to %s", async (location) => {
		const transport: SafeFetchTransport = async () => ({
			status: 302,
			headers: { location },
			body: Buffer.from("nope"),
		});
		await expect(
			fetchRecipeHtml("https://recipes.example/start", { resolve: publicResolve(), transport }),
		).rejects.toBeInstanceOf(SafeFetchError);
	});

	it("refuses a hop whose DNS answer is private", async () => {
		const calls: string[] = [];
		const transport: SafeFetchTransport = async (exchange) => {
			calls.push(exchange.hostname);
			return {
				status: 302,
				headers: { location: "https://rebind.example/x" },
				body: Buffer.from(""),
			};
		};
		await expect(
			fetchRecipeHtml("https://recipes.example/start", {
				resolve: async (hostname) => (hostname === "rebind.example" ? ["192.168.0.9"] : [PUBLIC_IP]),
				transport,
			}),
		).rejects.toMatchObject({ code: "blocked" });
		expect(calls).toEqual(["recipes.example"]);
	});

	it("fails when the fourth redirect arrives", async () => {
		let calls = 0;
		const transport: SafeFetchTransport = async () => {
			calls += 1;
			return { status: 302, headers: { location: "/again" }, body: Buffer.from("") };
		};
		await expect(
			fetchRecipeHtml("https://recipes.example/start", { resolve: publicResolve(), transport }),
		).rejects.toMatchObject({ code: "too_many_redirects" });
		expect(calls).toBe(4);
	});

	it("times out while DNS resolution is still pending", async () => {
		let settled = false;
		const started = Date.now();
		await expect(
			fetchRecipeHtml("https://recipes.example/slow-dns", {
				timeoutMs: 40,
				resolve: () =>
					new Promise((resolve) => {
						setTimeout(() => {
							settled = true;
							resolve([PUBLIC_IP]);
						}, 400);
					}),
				transport: async () => {
					throw new Error("should not connect");
				},
			}),
		).rejects.toMatchObject({ code: "timeout" });
		expect(Date.now() - started).toBeLessThan(180);
		expect(settled).toBe(false);
	});

	it("times out when the response never arrives", async () => {
		const transport: SafeFetchTransport = (exchange) =>
			new Promise((_resolve, reject) => {
				exchange.signal.addEventListener("abort", () => {
					reject(Object.assign(new Error("aborted"), { name: "AbortError" }));
				});
			});
		await expect(
			fetchRecipeHtml("https://recipes.example/slow", {
				timeoutMs: 30,
				resolve: publicResolve(),
				transport,
			}),
		).rejects.toMatchObject({ code: "timeout" });
	});

	it("aborts a body that grows past the size limit", async () => {
		let pulls = 0;
		const transport: SafeFetchTransport = async () => ({
			status: 200,
			headers: { "content-type": "text/html" },
			body: (async function* body() {
				pulls += 1;
				yield Buffer.alloc(80);
				pulls += 1;
				yield Buffer.alloc(80);
				pulls += 1;
				yield Buffer.alloc(80);
			})(),
		});
		await expect(
			fetchRecipeHtml("https://recipes.example/big", {
				maxBytes: 100,
				resolve: publicResolve(),
				transport,
			}),
		).rejects.toMatchObject({ code: "too_large" });
		expect(pulls).toBe(2);
	});

	it("rejects a non-html response without returning the body", async () => {
		const transport: SafeFetchTransport = async () => ({
			status: 200,
			headers: { "content-type": "application/json" },
			body: Buffer.from('{"secret":"SECRET_NOT_RETURNED"}'),
		});
		const error = await fetchRecipeHtml("https://recipes.example/data", {
			resolve: publicResolve(),
			transport,
		}).catch((err: unknown) => err);
		expect(error).toMatchObject({ code: "bad_content_type" });
		expect(String(error)).not.toContain("SECRET_NOT_RETURNED");
	});

	it("accepts xhtml and decompresses gzip without returning compressed bytes", async () => {
		const html = "<html><p>xhtml body</p></html>";
		const transport: SafeFetchTransport = async (exchange) => {
			if (exchange.path.endsWith("/x")) {
				return {
					status: 200,
					headers: { "content-type": "application/xhtml+xml; charset=utf-8" },
					body: Buffer.from(html),
				};
			}
			return {
				status: 200,
				headers: { "content-type": "text/html", "content-encoding": "gzip" },
				body: zlib.gzipSync(Buffer.from(html)),
			};
		};
		const xhtml = await fetchRecipeHtml("https://recipes.example/x", {
			resolve: publicResolve(),
			transport,
		});
		const gzipped = await fetchRecipeHtml("https://recipes.example/g", {
			resolve: publicResolve(),
			transport,
		});
		expect(xhtml.html).toBe(html);
		expect(gzipped.html).toBe(html);
	});

	it("rejects a gzip body whose decoded size exceeds the limit", async () => {
		const transport: SafeFetchTransport = async () => ({
			status: 200,
			headers: { "content-type": "text/html", "content-encoding": "gzip" },
			body: zlib.gzipSync(Buffer.alloc(500, 0x61)),
		});
		await expect(
			fetchRecipeHtml("https://recipes.example/bomb", {
				maxBytes: 100,
				resolve: publicResolve(),
				transport,
			}),
		).rejects.toMatchObject({ code: "too_large" });
	});

	it("hides socket errors from the caller", async () => {
		const transport: SafeFetchTransport = async () => {
			throw new Error("connect ECONNREFUSED 169.254.169.254:80");
		};
		const error = await fetchRecipeHtml("https://recipes.example/down", {
			resolve: publicResolve(),
			transport,
		}).catch((err: unknown) => err);
		expect(error).toMatchObject({ code: "fetch_failed" });
		expect(String(error)).not.toContain("169.254");
	});
});

describe("nodeTransport", () => {
	it("connects to the pinned address instead of resolving the hostname", async () => {
		const server = http.createServer((req, res) => {
			res.setHeader("content-type", "text/html");
			res.end(`pinned:${req.headers.host ?? ""}`);
		});
		await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
		const port = (server.address() as AddressInfo).port;
		try {
			const reply = await nodeTransport({
				protocol: "http:",
				hostname: "example.com",
				pinnedIp: "127.0.0.1",
				port,
				path: "/recipe",
				hostHeader: "example.com",
				headers: {
					Host: "example.com",
					"User-Agent": RECIPE_IMPORT_USER_AGENT,
					Accept: "text/html",
					"Accept-Encoding": "identity",
				},
				timeoutMs: 2000,
				signal: AbortSignal.timeout(2000),
			});
			const chunks: Buffer[] = [];
			if (reply.body instanceof Uint8Array) {
				chunks.push(Buffer.from(reply.body));
			} else {
				for await (const chunk of reply.body) chunks.push(Buffer.from(chunk));
			}
			expect(reply.status).toBe(200);
			expect(Buffer.concat(chunks).toString("utf8")).toBe("pinned:example.com");
		} finally {
			await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
		}
	});
});
