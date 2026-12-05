import { isValidRetailerSlug, RETAILERS, type RetailerSlug } from "./retailerUrlBuilder";

export const MAX_PRODUCT_URL_LENGTH = 500;
export const MAX_PRODUCT_LABEL_LENGTH = 120;

export type ParsedRetailerProductUrl = {
	retailerSlug: RetailerSlug;
	productId: string;
	canonicalUrl: string;
	derivedName: string;
};

export type ParseProductUrlResult =
	| { ok: true; product: ParsedRetailerProductUrl }
	| { ok: false; error: string };

export type ValidateLabelResult =
	| { ok: true; label: string | null }
	| { ok: false; error: string };

const ALLOWED_HOSTS_BY_RETAILER: Record<RetailerSlug, readonly string[]> = {
	tesco: ["www.tesco.com", "tesco.com"],
	sainsburys: ["www.sainsburys.co.uk", "sainsburys.co.uk"],
	ocado: ["www.ocado.com", "ocado.com"],
	asda: ["groceries.asda.com", "www.asda.com", "asda.com"],
	morrisons: ["groceries.morrisons.com"],
	waitrose: ["www.waitrose.com", "waitrose.com"],
};

const CONTROL_OR_WHITESPACE_REGEX = /[\u0000-\u001F\u007F\s]/;
const CONTROL_CHAR_REGEX = /[\u0000-\u001F\u007F]/;
const ENCODED_SLASH_OR_BACKSLASH_REGEX = /%2f|%5c|\\/i;
const PATH_TRAVERSAL_REGEX = /(?:^|\/)\.\.(?:\/|$)/;

const TESCO_PRODUCT_PATH_REGEX = /^\/(groceries|shop)\/en-gb\/products\/(\d{1,32})\/?$/i;
const SAINSBURYS_DISPLAY_PATH_REGEX = /^\/gol-ui\/product\/productdisplay\/?$/i;
const SAINSBURYS_SLUG_PATH_REGEX = /^\/(gol-ui|groceries)\/product\/([a-z0-9][a-z0-9-]{0,199})\/?$/i;
const OCADO_PRODUCT_PATH_REGEX = /^\/products\/([a-z0-9][a-z0-9-]{0,199})\/(\d{1,32})\/?$/i;
const ASDA_GROCERIES_HOST_PATH_REGEX =
	/^\/product\/(?:([a-z0-9][a-z0-9-]{0,199})\/)?(?:([a-z0-9][a-z0-9-]{0,199})\/)?(\d{1,32})\/?$/i;
const ASDA_MAIN_HOST_PATH_REGEX =
	/^\/groceries\/product\/(?:([a-z0-9][a-z0-9-]{0,199})\/)?(?:([a-z0-9][a-z0-9-]{0,199})\/)?(\d{1,32})\/?$/i;
const MORRISONS_PRODUCT_PATH_REGEX = /^\/products\/([a-z0-9][a-z0-9-]{0,199})\/(\d{1,32})\/?$/i;
const WAITROSE_PRODUCT_PATH_REGEX =
	/^\/ecom\/products\/([a-z0-9][a-z0-9-]{0,199})\/(\d{1,16}(?:-\d{1,16}){0,4})\/?$/i;
const DIGITS_1_TO_32_REGEX = /^\d{1,32}$/;

function humanizeSlug(slug: string): string {
	const words = slug
		.split("-")
		.filter(Boolean)
		.map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase());
	const joined = words.join(" ").trim();
	if (joined.length <= MAX_PRODUCT_LABEL_LENGTH) {
		return joined;
	}
	return joined.slice(0, MAX_PRODUCT_LABEL_LENGTH).trimEnd();
}

export function validateOptionalLabel(rawLabel: unknown): ValidateLabelResult {
	if (rawLabel === undefined || rawLabel === null) {
		return { ok: true, label: null };
	}
	if (typeof rawLabel !== "string") {
		return { ok: false, error: "label must be a string" };
	}
	const trimmed = rawLabel.trim();
	if (trimmed.length === 0) {
		return { ok: true, label: null };
	}
	if (trimmed.length > MAX_PRODUCT_LABEL_LENGTH) {
		return {
			ok: false,
			error: `label must be at most ${MAX_PRODUCT_LABEL_LENGTH} characters`,
		};
	}
	if (CONTROL_CHAR_REGEX.test(trimmed)) {
		return { ok: false, error: "label contains invalid characters" };
	}
	return { ok: true, label: trimmed };
}

/**
 * Strictly validates and parses a pasted UK supermarket product page URL
 * without making any network requests.
 */
export function parseRetailerProductUrl(
	retailerSlug: string,
	rawUrl: unknown,
): ParseProductUrlResult {
	if (!isValidRetailerSlug(retailerSlug)) {
		return { ok: false, error: "Unsupported retailer" };
	}
	const retailer = RETAILERS[retailerSlug];

	if (typeof rawUrl !== "string") {
		return { ok: false, error: "Product URL is required" };
	}

	const trimmed = rawUrl.trim();
	if (trimmed.length === 0) {
		return { ok: false, error: "Product URL is required" };
	}

	if (trimmed.length > MAX_PRODUCT_URL_LENGTH) {
		return {
			ok: false,
			error: `Product URL must be at most ${MAX_PRODUCT_URL_LENGTH} characters`,
		};
	}

	if (CONTROL_OR_WHITESPACE_REGEX.test(trimmed)) {
		return { ok: false, error: "Product URL contains invalid characters" };
	}

	if (ENCODED_SLASH_OR_BACKSLASH_REGEX.test(trimmed)) {
		return { ok: false, error: "Product URL contains invalid path characters" };
	}

	let parsed: URL;
	try {
		parsed = new URL(trimmed);
	} catch {
		return { ok: false, error: "Invalid product URL" };
	}

	if (parsed.protocol !== "https:") {
		return { ok: false, error: "Product URL must use https://" };
	}

	if (parsed.username !== "" || parsed.password !== "") {
		return { ok: false, error: "Product URL must not contain credentials" };
	}

	if (parsed.port !== "") {
		return { ok: false, error: "Product URL must not specify a custom port" };
	}

	const rawAfterOrigin = trimmed.slice(parsed.origin.length).split(/[?#]/)[0] ?? "";
	if (PATH_TRAVERSAL_REGEX.test(rawAfterOrigin)) {
		return { ok: false, error: "Product URL path is not valid" };
	}

	const host = parsed.hostname.toLowerCase();
	const allowedHosts = ALLOWED_HOSTS_BY_RETAILER[retailerSlug];
	if (!allowedHosts.includes(host)) {
		return { ok: false, error: `URL host does not belong to ${retailer.name}` };
	}

	const pathname = parsed.pathname;

	switch (retailerSlug) {
		case "tesco": {
			const match = TESCO_PRODUCT_PATH_REGEX.exec(pathname);
			if (!match || !match[1] || !match[2]) {
				return {
					ok: false,
					error:
						"Unrecognised Tesco product URL (expected https://www.tesco.com/groceries/en-GB/products/<id> or /shop/en-GB/products/<id>)",
				};
			}
			const section = match[1].toLowerCase();
			const productId = match[2];
			return {
				ok: true,
				product: {
					retailerSlug,
					productId,
					canonicalUrl: `https://www.tesco.com/${section}/en-GB/products/${productId}`,
					derivedName: `Tesco product ${productId}`,
				},
			};
		}

		case "sainsburys": {
			if (SAINSBURYS_DISPLAY_PATH_REGEX.test(pathname)) {
				const uid = parsed.searchParams.get("productUid")?.trim() ?? "";
				if (!DIGITS_1_TO_32_REGEX.test(uid)) {
					return {
						ok: false,
						error:
							"Unrecognised Sainsbury's product URL (expected /gol-ui/product/<slug>, /groceries/product/<slug>, or ProductDisplay?productUid=<id>)",
					};
				}
				return {
					ok: true,
					product: {
						retailerSlug,
						productId: uid,
						canonicalUrl: `https://www.sainsburys.co.uk/gol-ui/product/ProductDisplay?productUid=${uid}`,
						derivedName: `Sainsbury's product ${uid}`,
					},
				};
			}

			const match = SAINSBURYS_SLUG_PATH_REGEX.exec(pathname);
			if (!match || !match[1] || !match[2]) {
				return {
					ok: false,
					error:
						"Unrecognised Sainsbury's product URL (expected https://www.sainsburys.co.uk/gol-ui/product/<slug> or /groceries/product/<slug>)",
				};
			}
			const section = match[1].toLowerCase();
			const slug = match[2].toLowerCase();
			return {
				ok: true,
				product: {
					retailerSlug,
					productId: slug,
					canonicalUrl: `https://www.sainsburys.co.uk/${section}/product/${slug}`,
					derivedName: humanizeSlug(slug) || `Sainsbury's product ${slug}`,
				},
			};
		}

		case "ocado": {
			const match = OCADO_PRODUCT_PATH_REGEX.exec(pathname);
			if (!match || !match[1] || !match[2]) {
				return {
					ok: false,
					error:
						"Unrecognised Ocado product URL (expected https://www.ocado.com/products/<slug>/<id>)",
				};
			}
			const slug = match[1].toLowerCase();
			const productId = match[2];
			return {
				ok: true,
				product: {
					retailerSlug,
					productId,
					canonicalUrl: `https://www.ocado.com/products/${slug}/${productId}`,
					derivedName: humanizeSlug(slug) || `Ocado product ${productId}`,
				},
			};
		}

		case "asda": {
			const isGroceriesHost = host === "groceries.asda.com";
			const match = isGroceriesHost
				? ASDA_GROCERIES_HOST_PATH_REGEX.exec(pathname)
				: ASDA_MAIN_HOST_PATH_REGEX.exec(pathname);
			if (!match || !match[3]) {
				return {
					ok: false,
					error:
						"Unrecognised Asda product URL (expected https://groceries.asda.com/product/.../<id> or https://www.asda.com/groceries/product/.../<id>)",
				};
			}
			const segments: string[] = [];
			if (match[1]) segments.push(match[1].toLowerCase());
			if (match[2]) segments.push(match[2].toLowerCase());
			const productId = match[3];
			const canonicalHost = isGroceriesHost ? "groceries.asda.com" : "www.asda.com";
			const pathPrefix = isGroceriesHost ? "/product" : "/groceries/product";
			const lastSlug = segments[segments.length - 1];
			return {
				ok: true,
				product: {
					retailerSlug,
					productId,
					canonicalUrl: `https://${canonicalHost}${pathPrefix}/${[...segments, productId].join("/")}`,
					derivedName: lastSlug ? humanizeSlug(lastSlug) : `Asda product ${productId}`,
				},
			};
		}

		case "morrisons": {
			const match = MORRISONS_PRODUCT_PATH_REGEX.exec(pathname);
			if (!match || !match[1] || !match[2]) {
				return {
					ok: false,
					error:
						"Unrecognised Morrisons product URL (expected https://groceries.morrisons.com/products/<slug>/<id>)",
				};
			}
			const slug = match[1].toLowerCase();
			const productId = match[2];
			return {
				ok: true,
				product: {
					retailerSlug,
					productId,
					canonicalUrl: `https://groceries.morrisons.com/products/${slug}/${productId}`,
					derivedName: humanizeSlug(slug) || `Morrisons product ${productId}`,
				},
			};
		}

		case "waitrose": {
			const match = WAITROSE_PRODUCT_PATH_REGEX.exec(pathname);
			if (!match || !match[1] || !match[2]) {
				return {
					ok: false,
					error:
						"Unrecognised Waitrose product URL (expected https://www.waitrose.com/ecom/products/<slug>/<id>)",
				};
			}
			const slug = match[1].toLowerCase();
			const productId = match[2];
			return {
				ok: true,
				product: {
					retailerSlug,
					productId,
					canonicalUrl: `https://www.waitrose.com/ecom/products/${slug}/${productId}`,
					derivedName: humanizeSlug(slug) || `Waitrose product ${productId}`,
				},
			};
		}
	}
}
