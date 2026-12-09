import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  experimental: {
    // Logo uploads are up to 2 MB (see LOGO_MAX_BYTES); leave room for the multipart overhead.
    serverActions: { bodySizeLimit: "3mb" },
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
