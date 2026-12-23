import type { NextConfig } from "next";

const API_BACKEND = process.env.API_BASE_URL || "http://localhost:3001";

const nextConfig: NextConfig = {
  reactCompiler: true,
  experimental: {
    agentUpgrade: "security",
    // Photo uploads are capped at 10 MB; multipart overhead needs a little headroom
    // because proxy.ts matches /api/* and buffers the request body.
    proxyClientMaxBodySize: "12mb",
  },
  async rewrites() {
    return [
      {
        source: "/api/:path*",
        destination: `${API_BACKEND}/api/:path*`,
      },
    ];
  },
};

export default nextConfig;
