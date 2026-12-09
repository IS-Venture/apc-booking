import type { NextConfig } from "next";

// Cache Components is off on purpose: almost every screen reads live data
// (bookings, chats, payments) per request, so classic dynamic rendering fits.
const nextConfig: NextConfig = {
  cacheComponents: false,
  serverExternalPackages: ["@react-pdf/renderer", "postgres"],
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
