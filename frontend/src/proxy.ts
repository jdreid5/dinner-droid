import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

export const PROXY_SECRET_HEADER = "x-proxy-secret";

export function proxy(request: NextRequest) {
	const requestHeaders = new Headers(request.headers);
	// Strip any client-supplied secret header before conditionally attaching the
	// server-side shared secret so browsers cannot forge trusted-proxy status.
	requestHeaders.delete(PROXY_SECRET_HEADER);

	const proxySharedSecret = process.env.PROXY_SHARED_SECRET?.trim();
	if (proxySharedSecret) {
		requestHeaders.set(PROXY_SECRET_HEADER, proxySharedSecret);
	}

	return NextResponse.next({
		request: {
			headers: requestHeaders,
		},
	});
}

export const config = {
	matcher: "/api/:path*",
};
