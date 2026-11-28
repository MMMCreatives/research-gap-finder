import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  // Loaded from node_modules at runtime rather than bundled (pdf.js worker files, the pg driver).
  serverExternalPackages: ['pdf-parse', 'pg'],
  poweredByHeader: false,
  async redirects() {
    return [{ source: '/', destination: '/app/home', permanent: false }];
  },
  turbopack: {
    rules: {
      '*.css': {
        loaders: ['@tailwindcss/turbopack'],
        as: '*.css',
      },
    },
  },
};

export default nextConfig;
