/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // The S3 SDK is large and uses Node-only features; keep it external from
  // the Edge runtime bundle. All API routes here run on the Node runtime.
  serverExternalPackages: ['@aws-sdk/client-s3', '@aws-sdk/s3-request-presigner', 'pg'],
  devIndicators: false,
};

export default nextConfig;
