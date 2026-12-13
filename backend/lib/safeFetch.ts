/**
 * Fetch a recipe page without letting the URL choose a private target.
 * Each hop is validated, DNS answers that include a blocked address are
 * refused, and the socket is pinned to the address that was checked so a
 * later lookup cannot move the connection.
 */

import http from "http";
import https from "https";
import { lookup } from "dns/promises";
import type { LookupAddress, LookupOptions } from "dns";
import { isIP } from "net";
import zlib from "zlib";
import { isBlockedHostname, isBlockedIp, normalizeHostname, validateImportUrl } from "./safeUrl";

export const RECIPE_IMPORT_TIMEOUT_MS = 10_000;
export const RECIPE_IMPORT_MAX_BYTES = 3 * 1024 * 1024;
export const RECIPE_IMPORT_MAX_REDIRECTS = 3;
export const RECIPE_IMPORT_USER_AGENT = "DinnerDroidRecipeImport/1.0";

export type SafeFetchCode =
	| "invalid_url"
	| "blocked"
	| "timeout"
	| "too_large"
	| "bad_content_type"
	| "too_many_redirects"
	| "fetch_failed";

export class SafeFetchError extends Error {
	readonly code: SafeFetchCode;

	constructor(code: SafeFetchCode) {
		super(code);
		this.name = "SafeFetchError";
		this.code = code;
	}
}

export type SafeFetchExchange = {
	protocol: "http:" | "https:";
	hostname: string;
	pinnedIp: string;
	port: number;
	path: string;
	hostHeader: string;
	headers: Record<string, string>;
	timeoutMs: number;
	signal: AbortSignal;
};

export type SafeFetchHeaders = Record<string, string | string[] | undefined>;

export type SafeFetchReply = {
	status: number;
	headers: SafeFetchHeaders;
	body: AsyncIterable<Uint8Array> | Uint8Array;
};

export type SafeFetchTransport = (exchange: SafeFetchExchange) => Promise<SafeFetchReply>;

export type SafeFetchOptions = {
	timeoutMs?: number;
	maxBytes?: number;
	maxRedirects?: number;
	resolve?: (hostname: string) => Promise<string[]>;
	transport?: SafeFetchTransport;
};

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

export function createPinnedLookup(pinnedIp: string) {
	const family = isIP(pinnedIp) === 6 ? 6 : 4;
	return (
		_hostname: string,
		options: LookupOptions,
		callback: (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family: number) => void,
	) => {
		if (options.all) {
			callback(null, [{ address: pinnedIp, family }], family);
			return;
		}
		callback(null, pinnedIp, family);
	};
}

export async function resolveHostAddresses(hostname: string): Promise<string[]> {
	const host = normalizeHostname(hostname);
	if (isBlockedHostname(host)) throw new SafeFetchError("blocked");
	if (isIP(host)) {
		if (isBlockedIp(host)) throw new SafeFetchError("blocked");
		return [host];
	}

	let records: LookupAddress[];
	try {
		records = await lookup(host, { all: true, verbatim: true });
	} catch {
		throw new SafeFetchError("fetch_failed");
	}
	const addresses = records.map((record) => record.address).filter((address) => isIP(address) !== 0);
	if (addresses.length === 0) throw new SafeFetchError("fetch_failed");
	if (addresses.some((address) => isBlockedIp(address))) throw new SafeFetchError("blocked");
	return addresses;
}

function headerValue(headers: SafeFetchHeaders, name: string): string | undefined {
	const value = headers[name] ?? headers[name.toLowerCase()];
	if (typeof value === "string") return value;
	if (Array.isArray(value)) return value[0];
	return undefined;
}

export function isHtmlContentType(value: string | undefined): boolean {
	if (!value) return false;
	const media = value.split(";")[0]?.trim().toLowerCase();
	return media === "text/html" || media === "application/xhtml+xml";
}

function asSafeFetchError(err: unknown, deadline: number): SafeFetchError {
	if (err instanceof SafeFetchError) return err;
	if (Date.now() >= deadline) return new SafeFetchError("timeout");
	if (err instanceof Error && (err.name === "AbortError" || err.name === "TimeoutError")) {
		return new SafeFetchError("timeout");
	}
	return new SafeFetchError("fetch_failed");
}

async function readLimited(
	body: SafeFetchReply["body"],
	maxBytes: number,
	deadline: number,
): Promise<Buffer> {
	if (body instanceof Uint8Array) {
		if (body.byteLength > maxBytes) throw new SafeFetchError("too_large");
		return Buffer.from(body);
	}

	const chunks: Buffer[] = [];
	let total = 0;
	const iterator = body[Symbol.asyncIterator]();
	try {
		while (true) {
			const remaining = deadline - Date.now();
			if (remaining <= 0) throw new SafeFetchError("timeout");
			let timer: ReturnType<typeof setTimeout> | undefined;
			const timeout = new Promise<never>((_, reject) => {
				timer = setTimeout(() => reject(new SafeFetchError("timeout")), remaining);
			});
			let step: IteratorResult<Uint8Array>;
			try {
				step = await Promise.race([iterator.next(), timeout]);
			} finally {
				if (timer) clearTimeout(timer);
			}
			if (step.done) break;
			const chunk = Buffer.from(step.value);
			total += chunk.length;
			if (total > maxBytes) throw new SafeFetchError("too_large");
			chunks.push(chunk);
		}
	} catch (err) {
		await iterator.return?.();
		throw err;
	}
	return Buffer.concat(chunks);
}

function isOversizedDecode(err: unknown): boolean {
	if (!(err instanceof Error)) return false;
	const code = (err as NodeJS.ErrnoException).code;
	return err instanceof RangeError || code === "ERR_BUFFER_TOO_LARGE";
}

function decodeCompressed(body: Buffer, encoding: string | undefined, maxBytes: number): Buffer {
	const kind = encoding?.trim().toLowerCase();
	if (!kind || kind === "identity") return body;
	const limit = { maxOutputLength: maxBytes };
	let decoded: Buffer;
	try {
		if (kind === "gzip" || kind === "x-gzip") decoded = zlib.gunzipSync(body, limit);
		else if (kind === "deflate") decoded = zlib.inflateSync(body, limit);
		else if (kind === "br") decoded = zlib.brotliDecompressSync(body, limit);
		else throw new SafeFetchError("fetch_failed");
	} catch (err) {
		if (err instanceof SafeFetchError) throw err;
		if (isOversizedDecode(err)) throw new SafeFetchError("too_large");
		throw new SafeFetchError("fetch_failed");
	}
	if (decoded.length > maxBytes) throw new SafeFetchError("too_large");
	return decoded;
}

function decodeHtml(body: Buffer, contentType: string | undefined): string {
	const charset = /charset\s*=\s*"?([^";\s]+)/i.exec(contentType ?? "")?.[1]?.toLowerCase();
	const text =
		charset === "iso-8859-1" || charset === "latin1" || charset === "windows-1252"
			? body.toString("latin1")
			: body.toString("utf8");
	return text.replace(/^\uFEFF/, "");
}

async function discard(body: SafeFetchReply["body"]): Promise<void> {
	if (body instanceof Uint8Array) return;
	const iterator = body[Symbol.asyncIterator]();
	try {
		await iterator.return?.();
	} catch {
		// The body is unused either way.
	}
}

export const nodeTransport: SafeFetchTransport = (exchange) =>
	new Promise((resolve, reject) => {
		if (exchange.signal.aborted) {
			reject(new SafeFetchError("timeout"));
			return;
		}
		const lib = exchange.protocol === "https:" ? https : http;
		const requestOptions: https.RequestOptions = {
			protocol: exchange.protocol,
			hostname: exchange.hostname,
			port: exchange.port,
			path: exchange.path,
			method: "GET",
			headers: exchange.headers,
			timeout: exchange.timeoutMs,
			lookup: createPinnedLookup(exchange.pinnedIp),
			agent: false,
		};
		if (isIP(exchange.hostname) === 0) {
			requestOptions.servername = exchange.hostname;
		}
		const request = lib.request(
			requestOptions,
			(response) => {
				resolve({
					status: response.statusCode ?? 0,
					headers: response.headers as SafeFetchHeaders,
					body: response,
				});
			},
		);

		const fail = (err: unknown) => {
			request.destroy();
			reject(asSafeFetchError(err, Date.now() + exchange.timeoutMs));
		};
		request.on("timeout", () => fail(new SafeFetchError("timeout")));
		request.on("error", (err) => fail(err));
		exchange.signal.addEventListener(
			"abort",
			() => {
				request.destroy();
				reject(new SafeFetchError("timeout"));
			},
			{ once: true },
		);
		request.end();
	});

async function resolveWithinDeadline(
	resolve: (hostname: string) => Promise<string[]>,
	hostname: string,
	deadline: number,
): Promise<string[]> {
	const remaining = deadline - Date.now();
	if (remaining <= 0) throw new SafeFetchError("timeout");
	let timer: ReturnType<typeof setTimeout> | undefined;
	const pending = resolve(hostname);
	pending.catch(() => undefined);
	try {
		return await Promise.race([
			pending,
			new Promise<string[]>((_, reject) => {
				timer = setTimeout(() => reject(new SafeFetchError("timeout")), remaining);
			}),
		]);
	} finally {
		if (timer) clearTimeout(timer);
	}
}

function requestHeaders(hostHeader: string): Record<string, string> {
	return {
		Host: hostHeader,
		"User-Agent": RECIPE_IMPORT_USER_AGENT,
		Accept: "text/html, application/xhtml+xml;q=0.9",
		"Accept-Encoding": "identity",
	};
}

export async function fetchRecipeHtml(
	rawUrl: string,
	options: SafeFetchOptions = {},
): Promise<{ html: string; finalUrl: string }> {
	const timeoutMs = options.timeoutMs ?? RECIPE_IMPORT_TIMEOUT_MS;
	const maxBytes = options.maxBytes ?? RECIPE_IMPORT_MAX_BYTES;
	const maxRedirects = options.maxRedirects ?? RECIPE_IMPORT_MAX_REDIRECTS;
	const resolve = options.resolve ?? resolveHostAddresses;
	const transport = options.transport ?? nodeTransport;
	const deadline = Date.now() + timeoutMs;
	let current = rawUrl;

	for (let followed = 0; followed <= maxRedirects; followed += 1) {
		const validated = validateImportUrl(current);
		if (!validated.ok) {
			throw new SafeFetchError(validated.reason === "blocked" ? "blocked" : "invalid_url");
		}
		const target = validated.url;

		let addresses: string[];
		try {
			addresses = await resolveWithinDeadline(resolve, target.hostname, deadline);
		} catch (err) {
			throw asSafeFetchError(err, deadline);
		}
		const pinnedIp = addresses[0];
		if (
			!pinnedIp ||
			isIP(pinnedIp) === 0 ||
			addresses.some((address) => isIP(address) === 0 || isBlockedIp(address))
		) {
			throw new SafeFetchError("blocked");
		}

		const remaining = deadline - Date.now();
		if (remaining <= 0) throw new SafeFetchError("timeout");

		let response: SafeFetchReply;
		try {
			response = await transport({
				protocol: target.protocol,
				hostname: target.hostname,
				pinnedIp,
				port: target.port,
				path: target.path,
				hostHeader: target.hostHeader,
				headers: requestHeaders(target.hostHeader),
				timeoutMs: remaining,
				signal: AbortSignal.timeout(remaining),
			});
		} catch (err) {
			throw asSafeFetchError(err, deadline);
		}

		if (REDIRECT_STATUSES.has(response.status)) {
			const location = headerValue(response.headers, "location");
			await discard(response.body);
			if (followed === maxRedirects) throw new SafeFetchError("too_many_redirects");
			if (!location || location.length > 2048) throw new SafeFetchError("fetch_failed");
			try {
				current = new URL(location, target.href).href;
			} catch {
				throw new SafeFetchError("invalid_url");
			}
			continue;
		}

		if (response.status < 200 || response.status >= 300) {
			await discard(response.body);
			throw new SafeFetchError("fetch_failed");
		}

		const contentType = headerValue(response.headers, "content-type");
		if (!isHtmlContentType(contentType)) {
			await discard(response.body);
			throw new SafeFetchError("bad_content_type");
		}

		let raw: Buffer;
		try {
			raw = await readLimited(response.body, maxBytes, deadline);
		} catch (err) {
			throw asSafeFetchError(err, deadline);
		}
		const decoded = decodeCompressed(raw, headerValue(response.headers, "content-encoding"), maxBytes);
		return { html: decodeHtml(decoded, contentType), finalUrl: target.href };
	}

	throw new SafeFetchError("too_many_redirects");
}
