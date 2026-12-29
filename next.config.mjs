import { fileURLToPath } from 'node:url';

import { withSentryConfig } from '@sentry/nextjs/config';

const walletLogoLoader = fileURLToPath(
  new URL('./scripts/shrink-wallet-logo-loader.cjs', import.meta.url),
);
const contractBytecodeLoader = fileURLToPath(
  new URL('./scripts/drop-contract-bytecode-loader.cjs', import.meta.url),
);
const unusedSocialLogin = fileURLToPath(
  new URL('./src/lib/unusedSocialLogin.ts', import.meta.url),
);

// See src/lib/stableAssetUrls.ts. Next would put this id on every file address,
// which makes phones download unchanged files again after each deployment. The
// config is read more than once, also in build workers, so the id is kept under
// a name of our own before it is hidden from Next.
const assetDeploymentId =
  process.env.NEXT_DEPLOYMENT_ID ||
  (process.env.VERCEL_SKEW_PROTECTION_ENABLED === '1' &&
    process.env.VERCEL_DEPLOYMENT_ID);
if (assetDeploymentId) {
  process.env.NEXT_PUBLIC_ASSET_DEPLOYMENT_ID = assetDeploymentId;
  delete process.env.NEXT_DEPLOYMENT_ID;
}

/** @type {import('next').NextConfig} */
const nextConfig = {
  // Empty, not left out: Vercel's build adapter fills in a missing id.
  deploymentId: '',
  // Reduce peak Webpack build memory on Vercel's 4-vCPU/8-GB machines.
  // Avoid changing billable build-machine tier for this rollout.
  experimental: {
    webpackMemoryOptimizations: true,
  },
  reactStrictMode: true,
  webpack(config) {
    // See the loader: two icon pictures inside the wallet package are huge.
    config.module.rules.push({
      test: /[\\/]@vechain[\\/]dapp-kit-ui[\\/]dist[\\/]index\.js$/,
      use: [walletLogoLoader],
    });
    config.module.rules.push({
      test: /[\\/]vechain-contract-types[\\/]dist[\\/].*__factory\.js$/,
      use: [contractBytecodeLoader],
    });
    // See the file: a login we do not offer, but every phone downloaded.
    config.resolve.alias['@privy-io/react-auth$'] = unusedSocialLogin;
    return config;
  },
  poweredByHeader: false,
  // Demo rendering is a preview/development aid only. Even if a stale Vercel
  // project variable is accidentally left enabled, Production bundles must
  // compile the public demo flag to false. The demo completion API has its own
  // independent server-side Production block as a second line of defense.
  env: {
    NEXT_PUBLIC_ASSET_DEPLOYMENT_ID:
      process.env.NEXT_PUBLIC_ASSET_DEPLOYMENT_ID ?? '',
    NEXT_PUBLIC_DEMO_MODE:
      process.env.VERCEL_ENV === 'production'
        ? 'false'
        : process.env.NEXT_PUBLIC_DEMO_MODE ?? 'false',
    // Embed the exact Vercel/Git release into the client bundle so an
    // embedded VeWorld session can detect when it is still running an older
    // document/bundle after a Production deployment.
    NEXT_PUBLIC_APP_RELEASE:
      process.env.VERCEL_GIT_COMMIT_SHA ??
      process.env.NEXT_PUBLIC_APP_RELEASE ??
      'dev',
  },
  async headers() {
    return [
      {
        // App Hub / VeWorld opens the root document inside an embedded
        // browser. Never let that HTML shell become a long-lived cached
        // snapshot; hashed Next.js static assets remain cacheable separately.
        source: '/',
        headers: [
          {
            key: 'Cache-Control',
            value: 'no-store, no-cache, must-revalidate, max-age=0',
          },
          {
            key: 'CDN-Cache-Control',
            value: 'no-store',
          },
          {
            key: 'Vercel-CDN-Cache-Control',
            value: 'no-store',
          },
          {
            key: 'Pragma',
            value: 'no-cache',
          },
          {
            key: 'Expires',
            value: '0',
          },
        ],
      },
      {
        // The version is part of the address, so a flag never has to be asked for twice.
        source: '/flags/country-flag-icons@1.6.20/:path*',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }],
      },
      {
        source: '/:path*',
        headers: [
          {
            key: 'X-Content-Type-Options',
            value: 'nosniff',
          },
          {
            key: 'Referrer-Policy',
            value: 'strict-origin-when-cross-origin',
          },
          {
            key: 'Permissions-Policy',
            value: 'camera=(), microphone=(), geolocation=()',
          },
        ],
      },
      {
        source: '/admin/:path*',
        headers: [
          {
            key: 'X-Robots-Tag',
            value: 'noindex, nofollow, noarchive',
          },
          {
            key: 'Cache-Control',
            value: 'no-store',
          },
        ],
      },
      {
        source: '/api/admin/:path*',
        headers: [
          {
            key: 'X-Robots-Tag',
            value: 'noindex, nofollow, noarchive',
          },
          {
            key: 'Cache-Control',
            value: 'no-store',
          },
        ],
      },
      {
        source: '/qa/:path*',
        headers: [
          {
            key: 'X-Robots-Tag',
            value: 'noindex, nofollow, noarchive',
          },
          {
            key: 'Cache-Control',
            value: 'no-store',
          },
        ],
      },
    ];
  },
};

const sentryEnabled = Boolean(
  process.env.SENTRY_DSN || process.env.NEXT_PUBLIC_SENTRY_DSN,
);

// Source-map upload is activated only when Sentry build credentials are present.
export default sentryEnabled
  ? withSentryConfig(nextConfig, {
      org: process.env.SENTRY_ORG,
      project: process.env.SENTRY_PROJECT,
      authToken: process.env.SENTRY_AUTH_TOKEN,
      silent: true,
      webpack: {
        treeshake: {
          removeDebugLogging: true,
        },
      },
    })
  : nextConfig;
