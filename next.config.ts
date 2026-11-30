import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Lets a verification build go elsewhere without touching the running server's .next.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  // Cloudflare already compresses at the edge; skip double work on the mini PC.
  compress: false,
};

export default nextConfig;
