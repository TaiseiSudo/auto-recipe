import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // 応答に X-Powered-By(使っているフレームワークの名前)を付けない
  poweredByHeader: false,
  // AGENTS.md を自動で作らせない
  agentRules: false,
  experimental: { agentUpgrade: false },
};

export default nextConfig;
