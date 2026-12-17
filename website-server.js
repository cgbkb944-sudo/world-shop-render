// Legacy Render website compatibility redirect.
// The live storefront and shared API are hosted on Cloudflare Workers.
// This service must not connect to the suspended legacy PostgreSQL database.
'use strict';
const http = require('node:http');
const target = 'https://world-tg-site.worldtgshop.workers.dev';
const port = Number(process.env.PORT || 10000);

const server = http.createServer((request, response) => {
  const destination = new URL(request.url || '/', target);
  response.writeHead(302, {
    Location: destination.toString(),
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'strict-origin-when-cross-origin'
  });
  response.end();
});

server.listen(port, '0.0.0.0', () => {
  console.log('Legacy Render website redirects to Cloudflare production:', target);
});

process.on('SIGTERM', () => server.close(() => process.exit(0)));
