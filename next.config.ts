import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Keep `next dev` from writing an AGENTS.md into this example repo.
  agentRules: false,
  experimental: { agentUpgrade: false },
};

export default nextConfig;
