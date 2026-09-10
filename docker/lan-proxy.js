/**
 * Docker Desktop / WSL2 on Windows often makes HOST_IP:8000 / :9000 unusable
 * (EADDRINUSE on the LAN IP but connections time out). Publish alternate LAN
 * ports that forward to localhost where Docker's port proxy actually works.
 *
 *   HOST_IP:8081  → 127.0.0.1:3000   (app)
 *   HOST_IP:3001  → 127.0.0.1:13001  (admin; Docker publishes localhost:13001)
 *   HOST_IP:18000 → 127.0.0.1:8000   (Kong / PostgREST)
 *   HOST_IP:19000 → 127.0.0.1:9000   (MinIO — must match S3_PUBLIC_ENDPOINT)
 */
const net = require('net');

const HOST = process.env.HOST_IP || '10.14.4.130';
const ROUTES = [
  {
    listen: Number(process.env.CLIENT_PUBLIC_PORT || 8081),
    target: Number(process.env.CLIENT_PUBLISH_PORT || 3000),
  },
  {
    listen: Number(process.env.ADMIN_PUBLIC_PORT || 3001),
    target: Number(process.env.ADMIN_PUBLISH_PORT || 13001),
  },
  { listen: Number(process.env.LAN_KONG_PORT || 18000), target: Number(process.env.KONG_HTTP_PORT || 8000) },
  { listen: Number(process.env.LAN_MINIO_PORT || 19000), target: 9000 },
];

function proxyPort(listenPort, targetPort) {
  const server = net.createServer((client) => {
    const upstream = net.connect({ host: '127.0.0.1', port: targetPort }, () => {
      client.pipe(upstream);
      upstream.pipe(client);
    });
    upstream.on('error', () => client.destroy());
    client.on('error', () => upstream.destroy());
  });
  server.on('error', (e) => {
    console.error(`[lan-proxy] ${HOST}:${listenPort} → 127.0.0.1:${targetPort} failed:`, e.message);
  });
  server.listen(listenPort, HOST, () => {
    console.log(`[lan-proxy] ${HOST}:${listenPort} → 127.0.0.1:${targetPort}`);
  });
}

for (const route of ROUTES) {
  proxyPort(route.listen, route.target);
}
