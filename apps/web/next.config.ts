import type { NextConfig } from 'next';

// Server-side API target for Vercel proxy (allows HTTPS Vercel -> HTTP RDP API with zero SSL/tunnel install on RDP)
const backendApiUrl = process.env.BACKEND_API_URL?.trim().replace(/\/+$/, '');

const nextConfig: NextConfig = {
  transpilePackages: ['@gas/shared'],
  images: {
    unoptimized: true,
  },
  async rewrites() {
    if (!backendApiUrl) return [];
    return [
      {
        source: '/api/v1/:path*',
        destination: `${backendApiUrl}/:path*`,
      },
    ];
  },
};

export default nextConfig;
