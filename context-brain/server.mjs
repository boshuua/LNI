import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.join(__dirname, "dist");

function loadDotEnv(filePath) {
  if (!fs.existsSync(filePath)) return;
  const lines = fs.readFileSync(filePath, "utf8").split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eqIndex = line.indexOf("=");
    if (eqIndex === -1) continue;
    const key = line.slice(0, eqIndex).trim();
    let val = line.slice(eqIndex + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (key && process.env[key] === undefined) {
      process.env[key] = val;
    }
  }
}

loadDotEnv(path.join(__dirname, ".env"));

const PORT = Number(process.env.PORT ?? 3001);
const HOST = process.env.HOST ?? "127.0.0.1";
const OLLAMA_URL = process.env.OLLAMA_URL ?? "http://127.0.0.1:11434";
const AUTH_USER = process.env.LNI_USERNAME ?? "";
const AUTH_PASS = process.env.LNI_PASSWORD ?? "";
const SESSION_TTL_MS = Math.max(1, Number(process.env.SESSION_HOURS ?? 24)) * 60 * 60 * 1000;

if (!AUTH_USER || !AUTH_PASS) {
  console.error("Missing LNI_USERNAME or LNI_PASSWORD in .env — refusing to start unlocked.");
  process.exit(1);
}

const COOKIE_NAME = "lni_session";
const ALLOWED_ENDPOINTS = new Set(["/api/chat", "/api/embed"]);
const ALLOWED_MODELS = new Set(["qwen2.5-coder:7b", "nomic-embed-text"]);
const MAX_BODY_BYTES = 2 * 1024 * 1024; // 2 MB cap per request

// In-memory sessions and login rate limiter (5 failed tries -> 15 min lockout)
const sessions = new Map();
const failedAttempts = new Map();
const MAX_LOGIN_FAILS = 5;
const LOCKOUT_MS = 15 * 60 * 1000;

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

function safeEqual(a, b) {
  const hashA = crypto.createHash("sha256").update(String(a)).digest();
  const hashB = crypto.createHash("sha256").update(String(b)).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

function getClientIp(req) {
  const cfIp = req.headers["cf-connecting-ip"];
  if (typeof cfIp === "string" && cfIp.trim()) return cfIp.trim();
  const forwarded = req.headers["x-forwarded-for"];
  if (typeof forwarded === "string" && forwarded.trim()) {
    return forwarded.split(",")[0].trim();
  }
  return req.socket.remoteAddress ?? "unknown";
}

function parseCookies(req) {
  const out = {};
  const header = req.headers.cookie;
  if (!header) return out;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    out[k] = decodeURIComponent(v);
  }
  return out;
}

function buildCookie(req, value, maxAgeSeconds) {
  const isHttps =
    req.headers["x-forwarded-proto"] === "https" ||
    process.env.COOKIE_SECURE === "true";
  const parts = [
    `${COOKIE_NAME}=${encodeURIComponent(value)}`,
    "HttpOnly",
    "SameSite=Lax",
    "Path=/",
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (isHttps) parts.push("Secure");
  return parts.join("; ");
}

function getValidSession(req) {
  const token = parseCookies(req)[COOKIE_NAME];
  if (!token) return null;
  const session = sessions.get(token);
  if (!session) return null;
  if (Date.now() > session.expiresAt) {
    sessions.delete(token);
    return null;
  }
  return { token, ...session };
}

function sendJson(res, status, payload, extraHeaders = {}) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    ...extraHeaders,
  });
  res.end(JSON.stringify(payload));
}

function readBody(req, limitBytes = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;

    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > limitBytes) {
        reject(new Error("Payload too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

async function handleAuth(req, res, pathname) {
  if (pathname === "/auth/me" && req.method === "GET") {
    const session = getValidSession(req);
    if (!session) {
      sendJson(res, 401, { authenticated: false });
      return;
    }
    sendJson(res, 200, { authenticated: true, username: session.username });
    return;
  }

  if (pathname === "/auth/login" && req.method === "POST") {
    const ip = getClientIp(req);
    const now = Date.now();
    const record = failedAttempts.get(ip);

    if (record && record.lockedUntil > now) {
      const minsLeft = Math.ceil((record.lockedUntil - now) / 60000);
      sendJson(res, 429, {
        error: `TERMINAL LOCKED. RETRY IN ${minsLeft} MIN.`,
      });
      return;
    }

    let body;
    try {
      body = JSON.parse(await readBody(req, 8 * 1024));
    } catch {
      sendJson(res, 400, { error: "Invalid JSON payload" });
      return;
    }

    const userOk = safeEqual(body.username ?? "", AUTH_USER);
    const passOk = safeEqual(body.password ?? "", AUTH_PASS);

    if (!userOk || !passOk) {
      const count = (record?.count ?? 0) + 1;
      failedAttempts.set(ip, {
        count,
        lockedUntil: count >= MAX_LOGIN_FAILS ? now + LOCKOUT_MS : 0,
      });
      sendJson(res, 401, { error: "ACCESS DENIED: INVALID CREDENTIALS" });
      return;
    }

    failedAttempts.delete(ip);
    const token = crypto.randomBytes(32).toString("hex");
    sessions.set(token, {
      username: AUTH_USER,
      expiresAt: now + SESSION_TTL_MS,
    });

    sendJson(
      res,
      200,
      { authenticated: true, username: AUTH_USER },
      { "Set-Cookie": buildCookie(req, token, Math.floor(SESSION_TTL_MS / 1000)) },
    );
    return;
  }

  if (pathname === "/auth/logout" && req.method === "POST") {
    const session = getValidSession(req);
    if (session) sessions.delete(session.token);
    sendJson(
      res,
      200,
      { authenticated: false },
      { "Set-Cookie": buildCookie(req, "", 0) },
    );
    return;
  }

  sendJson(res, 404, { error: "Unknown auth endpoint" });
}

async function handleOllamaProxy(req, res, pathname) {
  const session = getValidSession(req);
  if (!session) {
    sendJson(res, 401, { error: "UNAUTHORIZED: PLEASE LOG IN" });
    return;
  }

  if (req.method !== "POST" || !ALLOWED_ENDPOINTS.has(pathname)) {
    sendJson(res, 403, { error: "Endpoint blocked by LNI proxy" });
    return;
  }

  let rawBody;
  let parsed;
  try {
    rawBody = await readBody(req);
    parsed = JSON.parse(rawBody);
  } catch (err) {
    sendJson(res, 400, { error: err.message });
    return;
  }

  if (!ALLOWED_MODELS.has(parsed.model)) {
    sendJson(res, 403, {
      error: `Model '${parsed.model}' is not allowed. Allowed: ${[...ALLOWED_MODELS].join(", ")}`,
    });
    return;
  }

  const controller = new AbortController();
  res.on("close", () => {
    if (!res.writableEnded) controller.abort();
  });

  try {
    const upstream = await fetch(`${OLLAMA_URL}${pathname}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: rawBody,
      signal: controller.signal,
    });

    res.writeHead(upstream.status, {
      "Content-Type": upstream.headers.get("content-type") ?? "application/json",
      "Cache-Control": "no-cache",
      "X-Accel-Buffering": "no",
    });

    if (upstream.body) {
      const stream = Readable.fromWeb(upstream.body);
      stream.on("error", () => {
        if (!res.writableEnded) res.end();
      });
      stream.pipe(res);
    } else {
      res.end();
    }
  } catch (err) {
    if (err.name === "AbortError") return;
    if (!res.headersSent) {
      sendJson(res, 502, { error: `Ollama unreachable: ${err.message}` });
      return;
    }
    res.end();
  }
}

function serveStatic(_req, res, pathname) {
  const indexHtml = path.join(DIST_DIR, "index.html");
  if (!fs.existsSync(indexHtml)) {
    res.writeHead(503, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("dist/index.html not built yet. Run 'npm run build' or access via 'npm run dev'.");
    return;
  }

  const relPath = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
  let filePath = path.resolve(DIST_DIR, relPath);

  if (
    !filePath.startsWith(DIST_DIR) ||
    !fs.existsSync(filePath) ||
    fs.statSync(filePath).isDirectory()
  ) {
    filePath = indexHtml;
  }

  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(200, { "Content-Type": MIME_TYPES[ext] ?? "application/octet-stream" });
  fs.createReadStream(filePath).pipe(res);
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
  if (url.pathname.startsWith("/auth/")) {
    void handleAuth(req, res, url.pathname);
    return;
  }
  if (url.pathname.startsWith("/api/")) {
    void handleOllamaProxy(req, res, url.pathname);
    return;
  }
  serveStatic(req, res, url.pathname);
});

server.listen(PORT, HOST, () => {
  console.log(`UAC CORTEX-93 server online at http://${HOST}:${PORT} -> ${OLLAMA_URL} (auth enabled)`);
  if (!fs.existsSync(path.join(DIST_DIR, "index.html"))) {
    console.warn("Note: dist/ not built yet. Run 'npm run build' to serve the production UI on this port.");
  }
});