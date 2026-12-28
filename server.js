// Legacy Render URL compatibility shim.
// The production storefront and API are hosted on Cloudflare Workers.
// Keep this Render web service healthy and redirect visitors to the live site.
import http from "node:http";

const target = "https://world-tg-miniapp.worldtgshop.workers.dev";
const port = Number(process.env.PORT || 10000);

const server = http.createServer((request, response) => {
  const destination = new URL(request.url || "/", target);
  response.writeHead(302, {
    Location: destination.toString(),
    "Cache-Control": "no-store",
    "Referrer-Policy": "strict-origin-when-cross-origin"
  });
  response.end();
});

server.listen(port, "0.0.0.0", () => {
  console.log("Legacy Render endpoint redirects to Cloudflare production:", target);
});

process.on("SIGTERM", () => server.close(() => process.exit(0)));
