import type { NextConfig } from 'next';

const isDev = process.env.NODE_ENV !== 'production';

/**
 * Politique de sécurité du contenu.
 * Les images viennent de l'application et de Google Cloud Storage (URL signées ou bucket public).
 * Note : 'unsafe-inline' sur script-src est nécessaire tant que les nonces CSP ne sont pas
 * mis en place (réévalué au lot 1.3, car les nonces imposent un rendu dynamique de toutes les pages).
 */
const contentSecurityPolicy = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ''}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://storage.googleapis.com",
  "font-src 'self'",
  `connect-src 'self' https://storage.googleapis.com${isDev ? ' http://localhost:4443 ws:' : ''}`,
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join('; ');

const securityHeaders = [
  { key: 'Content-Security-Policy', value: contentSecurityPolicy },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(self), microphone=(), geolocation=(self), payment=()' },
];

const nextConfig: NextConfig = {
  output: 'standalone',
  // Rendu PDF côté serveur : chargé tel quel par Node, sans passer par le bundler.
  serverExternalPackages: ['@react-pdf/renderer'],
  poweredByHeader: false,
  agentRules: false,
  reactStrictMode: true,

  experimental: {
    // Envoi de photos (10 Mo par image) et de fichiers d'import par les Server Actions.
    serverActions: { bodySizeLimit: '25mb' },
  },
  images: {
    localPatterns: [{ pathname: '/api/media/**' }, { pathname: '/brand/**' }],
    remotePatterns: [{ protocol: 'https', hostname: 'storage.googleapis.com' }],
  },
  async headers() {
    return [{ source: '/:path*', headers: securityHeaders }];
  },
};

export default nextConfig;
