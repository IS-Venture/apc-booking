import type { NextConfig } from "next";

// Cache Components is off on purpose: almost every screen reads live data
// (bookings, chats, payments) per request, so classic dynamic rendering fits.
const nextConfig: NextConfig = {
  cacheComponents: false,
  // English-friendly addresses for the public pages: /bridal and /book open them in English.
  async redirects() {
    return [
      { source: "/bridal", destination: "/novias?lang=en", permanent: false },
      { source: "/book", destination: "/reservar?lang=en", permanent: false },
    ];
  },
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
