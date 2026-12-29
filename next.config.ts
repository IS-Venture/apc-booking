import type { NextConfig } from "next";

// Cache Components is off on purpose: almost every screen reads live data
// (bookings, chats, payments) per request, so classic dynamic rendering fits.
const nextConfig: NextConfig = {
  cacheComponents: false,
  // Let an ngrok tunnel load the dev server's scripts; without this the page renders but never
  // hydrates, so nothing is clickable. Only affects `next dev`.
  allowedDevOrigins: ["*.ngrok-free.dev", "*.ngrok-free.app", "*.ngrok.app"],
  // English-friendly addresses for the public pages: /bridal, /book and /privacy open them in English.
  async redirects() {
    return [
      { source: "/bridal", destination: "/novias?lang=en", permanent: false },
      { source: "/book", destination: "/reservar?lang=en", permanent: false },
      { source: "/privacy", destination: "/aviso-de-privacidad?lang=en", permanent: false },
    ];
  },
  // Uploads (artist photos, payment receipts) go through server actions, which accept 1 MB by
  // default. Vercel itself refuses request bodies over about 4.5 MB, so stay below that.
  experimental: { serverActions: { bodySizeLimit: "4.5mb" } },
  serverExternalPackages: ["@react-pdf/renderer", "postgres"],
  // fonts and logo the quote PDF reads from disk at runtime (not imported, so not traced on their own)
  outputFileTracingIncludes: { "/quote/*/pdf": ["./lib/pdf/assets/**/*"] },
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
