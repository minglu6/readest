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
    // /api/admin/books. Sized at 300mb to cover large scanned/OCR PDFs — a real
    // "可检索带目录版" full-text book measured 153MB (well past 128MB). Trade-off:
    // the proxy buffers the entire body in memory, so this caps single-upload
    // RAM around ~300MB; for routinely huge files switch to a client-direct
    // MinIO presigned-PUT flow (bypasses the Next.js body buffer entirely).
    // The legacy alias is `middlewareClientMaxBodySize`.
    proxyClientMaxBodySize: '300mb',
  },
};

export default nextConfig;
