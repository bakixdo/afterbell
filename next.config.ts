import type { NextConfig } from "next";

const config: NextConfig = {
  serverExternalPackages: ["better-sqlite3"],
  outputFileTracingIncludes: { "/**": ["./data/**/*", "./db/migrations/*", "./hermes/prompts/*"] },
  poweredByHeader: false,
  // Lets a second build (e.g. the public-site build for a local test) live next to the engine's .next.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  async redirects() {
    const app = (process.env.NEXT_PUBLIC_APP_URL || "").replace(/\/+$/, "");
    const site = (process.env.AFTERBELL_SITE_URL || "").replace(/\/+$/, "");
    // Public site (Vercel): the app and private APIs live on the engine (app.afterbellagents.xyz).
    if (process.env.AFTERBELL_ENGINE_URL && app) {
      return ["/app", "/app/:path*", "/api/runs/:path*", "/api/runs", "/api/auth/:path*", "/api/watch/:path*", "/api/watch", "/api/alerts/:path*", "/api/status"]
        .map((source) => ({ source, destination: `${app}${source}`, permanent: false }));
    }
    // Engine: send visitors of the public pages to the public site.
    if (site) {
      return ["/", "/agents", "/markets", "/methodology", "/docs", "/elysium", "/replay", "/replay/:path*"]
        .map((source) => ({ source, destination: `${site}${source}`, permanent: false }));
    }
    return [];
  },
  turbopack: { root: __dirname },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
    ];
  },
};
export default config;
