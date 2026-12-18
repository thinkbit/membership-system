import type { NextConfig } from "next";

import { securityHeadersFromEnv } from "./src/lib/security-headers";

const nextConfig: NextConfig = {
  // MEM-SEC: CSP, HSTS, nosniff, frame-ancestors and friends on every route (pages, route
  // handlers, static files). The proxy sets the same headers on the responses it builds.
  async headers() {
    return [{ source: "/:path*", headers: securityHeadersFromEnv() }];
  },
  poweredByHeader: false,
  experimental: {
    // Join form file fields (MEM-04-5): up to 2 files of 5 MB each (MAX_FILE_FIELDS,
    // CUSTOM_FIELD_FILE_MAX_BYTES), plus room for the other fields and the multipart overhead.
    // Logo uploads (2 MB) fit too. The server checks each file's size again.
    serverActions: { bodySizeLimit: "11mb" },
    // The proxy buffers request bodies up to this size (default 10 MB); keep it at the action limit
    // so a join form with two 5 MB files is not cut short.
    proxyClientMaxBodySize: "11mb",
    // Enables forbidden() (HTTP 403) in server actions, e.g. the membership level actions.
    authInterrupts: true,
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
