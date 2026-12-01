import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  logging: {
    incomingRequests: {
      ignore: [/^\/player(?:\?|$)/, /^\/api\/(?:resolve|streamProxy|streamProbe)(?:\?|$)/, /^\/trakt\/callback(?:\?|$)/],
    },
  },
  experimental: {
    viewTransition: true,
  },
  async headers() {
    return [
      {
        source: '/coi-serviceworker.js',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, max-age=0, must-revalidate',
          },
          {
            key: 'Service-Worker-Allowed',
            value: '/',
          },
        ],
      },
      {
        source: '/:path*',
        headers: [
          {
            key: 'Cross-Origin-Opener-Policy',
            value: 'same-origin',
          },
          {
            key: 'Cross-Origin-Embedder-Policy',
            value: 'credentialless',
          },
        ],
      },
    ];
  },
};

export default nextConfig;
