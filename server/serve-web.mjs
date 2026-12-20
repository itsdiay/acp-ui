import http from "node:http";
import net from "node:net";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HOST = process.env.HOST || "127.0.0.1";
const PORT = Number(process.env.PORT || 4500);
const WS_UPSTREAM_HOST = process.env.WS_UPSTREAM_HOST || "127.0.0.1";
const WS_UPSTREAM_PORT = Number(process.env.WS_UPSTREAM_PORT || 4501);
const DIST_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "dist-web");

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".json": "application/json; charset=utf-8",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".wasm": "application/wasm",
  ".map": "application/json; charset=utf-8",
};

function sendFile(res, filePath, urlPathname, method) {
  fs.stat(filePath, (err, stat) => {
    if (err || !stat.isFile()) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Not Found\n");
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || "application/octet-stream";
    const headers = {
      "Content-Type": contentType,
      "Content-Length": stat.size,
      "X-Content-Type-Options": "nosniff",
    };
    if (ext === ".html") {
      headers["Cache-Control"] = "no-cache";
    } else if (urlPathname.startsWith("/assets/")) {
      headers["Cache-Control"] = "public, max-age=31536000, immutable";
    }
    res.writeHead(200, headers);
    if (method === "HEAD") {
      res.end();
      return;
    }
    const stream = fs.createReadStream(filePath);
    stream.on("error", () => {
      if (!res.headersSent) {
        res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
      }
      res.end("Internal Server Error\n");
    });
    stream.pipe(res);
  });
}

const server = http.createServer((req, res) => {
  const method = req.method || "GET";
  if (method !== "GET" && method !== "HEAD") {
    res.writeHead(405, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Method Not Allowed\n");
    return;
  }

  let pathname;
  try {
    const u = new URL(req.url || "/", `http://${req.headers.host || "127.0.0.1"}`);
    pathname = decodeURIComponent(u.pathname);
  } catch {
    res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Bad Request\n");
    return;
  }

  if (pathname === "/healthz") {
    const body = Buffer.from("ok\n", "utf-8");
    res.writeHead(200, {
      "Content-Type": "text/plain; charset=utf-8",
      "Content-Length": body.length,
      "Cache-Control": "no-store",
    });
    res.end(method === "HEAD" ? undefined : body);
    return;
  }

  if (pathname === "/ws" || pathname.startsWith("/ws/")) {
    res.writeHead(426, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Upgrade Required\n");
    return;
  }

  const relativePath = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
  const resolved = path.resolve(DIST_DIR, relativePath);
  if (!resolved.startsWith(DIST_DIR + path.sep)) {
    res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Forbidden\n");
    return;
  }

  fs.stat(resolved, (err, stat) => {
    if (!err && stat.isFile()) {
      sendFile(res, resolved, pathname, method);
      return;
    }
    const indexPath = path.join(DIST_DIR, "index.html");
    sendFile(res, indexPath, "/index.html", method);
  });
});

server.on("upgrade", (req, socket, head) => {
  const rawUrl = req.url || "/";
  const qIndex = rawUrl.indexOf("?");
  const pathname = qIndex === -1 ? rawUrl : rawUrl.slice(0, qIndex);
  const search = qIndex === -1 ? "" : rawUrl.slice(qIndex);

  if (pathname !== "/ws" && pathname !== "/ws/") {
    socket.write("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
    socket.destroy();
    return;
  }

  const upstreamPath = `/${search}`;
  const upstream = net.connect(WS_UPSTREAM_PORT, WS_UPSTREAM_HOST);

  const cleanup = () => {
    if (!socket.destroyed) socket.destroy();
    if (!upstream.destroyed) upstream.destroy();
  };

  upstream.on("error", () => {
    if (!socket.destroyed) {
      socket.write("HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n");
    }
    cleanup();
  });
  socket.on("error", cleanup);
  socket.on("close", cleanup);
  upstream.on("close", cleanup);

  upstream.on("connect", () => {
    const lines = [`${req.method || "GET"} ${upstreamPath} HTTP/1.1`];
    let sawHost = false;
    for (let i = 0; i < req.rawHeaders.length; i += 2) {
      const name = req.rawHeaders[i];
      const value = req.rawHeaders[i + 1];
      if (name.toLowerCase() === "host") {
        lines.push(`Host: ${WS_UPSTREAM_HOST}:${WS_UPSTREAM_PORT}`);
        sawHost = true;
      } else {
        lines.push(`${name}: ${value}`);
      }
    }
    if (!sawHost) {
      lines.push(`Host: ${WS_UPSTREAM_HOST}:${WS_UPSTREAM_PORT}`);
    }
    upstream.write(lines.join("\r\n") + "\r\n\r\n");
    if (head && head.length > 0) {
      upstream.write(head);
    }
    upstream.pipe(socket);
    socket.pipe(upstream);
  });
});

server.listen(PORT, HOST, () => {
  console.log(`acp-ui web server listening on http://${HOST}:${PORT} (ws proxy /ws -> ${WS_UPSTREAM_HOST}:${WS_UPSTREAM_PORT}, dist=${DIST_DIR})`);
});
