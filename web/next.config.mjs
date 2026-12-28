// Next sends usage telemetry unless this is set. server.mjs sets it for dev and start. This is for `next build`, which loads
// this file before it records anything.
process.env.NEXT_TELEMETRY_DISABLED = "1";

/** @type {import('next').NextConfig} */
const nextConfig = {
  // `next dev` would write an AGENTS.md, and its file watcher then reloads without end.
  agentRules: false,
  // With two lockfiles (the top folder and web/) Next takes the top folder for its root, and on Windows Turbopack's postcss
  // workers can then restart without end and use up all memory (vercel/next.js#92978).
  turbopack: { root: import.meta.dirname },
  // Next cuts what a page sends after 10 MB, without an error. The archive from LinkedIn may have 60 MB
  // (web/src/app/api/you/people/route.ts), and one megabyte more lets that route say that a file is too large.
  experimental: { proxyClientMaxBodySize: "61mb" },
  // `npm run typecheck` does this, and so does GitHub for every change. At an installation it finds nothing new, and takes longest on a slow computer.
  typescript: { ignoreBuildErrors: true },
  // Another build folder (BUILD_DIST=.next-prod), so `next build` can run beside a live `next dev`.
  ...(process.env.BUILD_DIST ? { distDir: process.env.BUILD_DIST } : {}),
};

export default nextConfig;
