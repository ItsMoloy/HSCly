/** @type {import('next').NextConfig} */
const nextConfig = {
  turbopack: {
    root: __dirname,
  },
  serverExternalPackages: ["pdf-parse"],
  devIndicators: false,
  async redirects() {
    return [
      { source: "/documents", destination: "/admin/upload", permanent: false },
      { source: "/chat/:documentId", destination: "/", permanent: false },
    ];
  },
};

module.exports = nextConfig;
