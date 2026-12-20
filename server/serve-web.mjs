import http from "node:http";
import net from "node:net";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const HOST = process.env.HOST || "127.0.0.1";
const PORT = Number(process.env.PORT || 4500);
const WS_UPSTREAM_HOST = process.env.WS_UPSTREAM_HOST || "127.0.0.1";
const WS_UPSTREAM_PORT = Number(process.env.WS_UPSTREAM_PORT || 4501);
const DIST_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "dist-web");
const CODE_DIR = process.env.CODE_DIR || path.join(os.homedir(), "Code");
const PROJECTS_DIR =
  process.env.ANTIGRAVITY_PROJECTS_DIR ||
  path.join(os.homedir(), ".gemini", "config", "projects");
const AGY_BIN = process.env.AGY_BIN || path.join(os.homedir(), ".local", "bin", "agy");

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

function readGitBranch(dir) {
  const gitPath = path.join(dir, ".git");
  try {
    const stat = fs.statSync(gitPath);
    let headPath;
    if (stat.isDirectory()) {
      headPath = path.join(gitPath, "HEAD");
    } else if (stat.isFile()) {
      const content = fs.readFileSync(gitPath, "utf-8").trim();
      const m = content.match(/^gitdir:\s*(.+)$/);
      if (!m) return null;
      headPath = path.resolve(dir, m[1], "HEAD");
    } else {
      return null;
    }
    const head = fs.readFileSync(headPath, "utf-8").trim();
    if (head.startsWith("ref: refs/heads/")) {
      return head.slice("ref: refs/heads/".length);
    }
    return head ? head.slice(0, 8) : null;
  } catch {
    return null;
  }
}

function listProjectsAndFolders() {
  const projects = [];
  try {
    const entries = fs.readdirSync(PROJECTS_DIR, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
      try {
        const data = JSON.parse(
          fs.readFileSync(path.join(PROJECTS_DIR, entry.name), "utf-8")
        );
        if (data?.sidecar) continue;
        const resources = data?.projectResources?.resources;
        if (!Array.isArray(resources) || resources.length === 0) continue;
        const folders = [];
        for (const r of resources) {
          const uri = r?.gitFolder?.folderUri || r?.folderUri;
          if (typeof uri !== "string" || !uri) continue;
          let p = uri;
          if (uri.startsWith("file://")) {
            try {
              p = fileURLToPath(uri);
            } catch {
              continue;
            }
          }
          if (fs.existsSync(p) && !folders.includes(p)) {
            folders.push(p);
          }
        }
        if (folders.length === 0) continue;
        projects.push({
          id: String(data.id || entry.name),
          name: String(data.name || path.basename(folders[0])),
          path: folders[0],
          folders,
        });
      } catch {
        // Skip malformed project files
      }
    }
    projects.sort((a, b) => a.name.localeCompare(b.name));
  } catch {
    // Projects directory missing or unreadable
  }

  const folders = [];
  try {
    const entries = fs.readdirSync(CODE_DIR, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name.startsWith(".")) continue;
      const fullPath = path.join(CODE_DIR, entry.name);
      try {
        if (!fs.statSync(fullPath).isDirectory()) continue;
      } catch {
        continue;
      }
      folders.push({
        name: entry.name,
        path: fullPath,
        branch: readGitBranch(fullPath),
      });
    }
    folders.sort((a, b) => a.name.localeCompare(b.name));
  } catch {
    // Code directory missing or unreadable
  }
  if (fs.existsSync(CODE_DIR)) {
    folders.push({
      name: "Code (all repos)",
      path: CODE_DIR,
      branch: null,
    });
  }

  return { codeDir: CODE_DIR, projects, folders };
}

function listAcpSessions(timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let buf = "";
    const child = spawn(AGY_BIN, ["acp"], {
      stdio: ["pipe", "pipe", "ignore"],
    });

    const finish = (err, result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        if (!child.killed) child.kill("SIGTERM");
      } catch {
        // ignore
      }
      if (err) reject(err);
      else resolve(result);
    };

    const timer = setTimeout(() => {
      finish(new Error("Timed out waiting for agy acp session/list"));
    }, timeoutMs);

    child.on("error", (err) => finish(err));
    child.on("exit", (code) => {
      if (!settled) {
        finish(new Error(`agy acp exited before session/list completed (code=${code})`));
      }
    });

    child.stdout.on("data", (chunk) => {
      buf += chunk.toString("utf-8");
      let nl;
      while ((nl = buf.indexOf("\n")) !== -1) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line) continue;
        let msg;
        try {
          msg = JSON.parse(line);
        } catch {
          continue;
        }
        if (msg.id === 1) {
          if (msg.error) {
            finish(new Error(msg.error.message || "initialize failed"));
            return;
          }
          child.stdin.write(
            JSON.stringify({
              jsonrpc: "2.0",
              id: 2,
              method: "session/list",
              params: {},
            }) + "\n"
          );
        } else if (msg.id === 2) {
          if (msg.error) {
            finish(new Error(msg.error.message || "session/list failed"));
            return;
          }
          const sessions = Array.isArray(msg.result?.sessions)
            ? msg.result.sessions
            : [];
          finish(null, sessions);
          return;
        }
      }
    });

    child.stdin.write(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: 1, clientCapabilities: {} },
      }) + "\n"
    );
  });
}

function sendJson(res, status, data, method) {
  const body = Buffer.from(JSON.stringify(data), "utf-8");
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": body.length,
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(method === "HEAD" ? undefined : body);
}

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

  if (pathname === "/api/projects") {
    sendJson(res, 200, listProjectsAndFolders(), method);
    return;
  }

  if (pathname === "/api/sessions") {
    if (method === "HEAD") {
      sendJson(res, 200, { sessions: [] }, method);
      return;
    }
    listAcpSessions()
      .then((sessions) => sendJson(res, 200, { sessions }, method))
      .catch((err) => {
        console.error("[api/sessions] error:", err);
        sendJson(
          res,
          500,
          { error: err instanceof Error ? err.message : String(err), sessions: [] },
          method
        );
      });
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
  console.log(`acp-ui web server listening on http://${HOST}:${PORT} (ws proxy /ws -> ${WS_UPSTREAM_HOST}:${WS_UPSTREAM_PORT}, dist=${DIST_DIR}, code=${CODE_DIR})`);
});
