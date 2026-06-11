// Next.js 16 blocks dev resources from non-localhost origins. IAM redirects
// the OAuth callback to NEXT_PUBLIC_SUNGROW_SSO_REDIRECT_URI's host, so that
// host must be on the dev allowlist or the callback page white-screens.
// Mirrors the same trick used in apps/readest-app/next.config.mjs.
const ssoRedirectHost = (() => {
  try {
    const uri = process.env['NEXT_PUBLIC_SUNGROW_SSO_REDIRECT_URI'];
    return uri ? new URL(uri).hostname : null;
  } catch {
    return null;
  }
})();

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // The S3 SDK is large and uses Node-only features; keep it external from
  // the Edge runtime bundle. All API routes here run on the Node runtime.
  serverExternalPackages: ['@aws-sdk/client-s3', '@aws-sdk/s3-request-presigner', 'pg'],
  devIndicators: false,
  allowedDevOrigins: ssoRedirectHost ? [ssoRedirectHost] : [],
  experimental: {
    // Next.js 16 buffers the request body for middleware/proxy (default 10MB).
    // Book uploads can exceed that; truncation makes the multipart body
    // unparsable downstream and surfaces as a misleading 400 on
    // /api/admin/books. Sized at 128mb so a full ~100MB book still fits after
    // multipart overhead (title/author/cover form fields + boundaries) — a
    // flat 100mb would reject a file that is itself exactly 100MB.
    // The legacy alias is `middlewareClientMaxBodySize`.
    proxyClientMaxBodySize: '128mb',
  },
};

export default nextConfig;
