// Headless-browser harness for the browser-level tests (no dependency, Node 22 built-in).
//
// It serves one directory over loopback HTTP with CORS enabled and runs a headless Chromium
// browser with `--dump-dom` and a virtual-time budget, so a page that runs an async module flow
// (fetch, WebCrypto, DOM rendering) is dumped only after its timers and network settle. The
// temporary browser profile lives in the system temp directory and is removed after the run.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const MIME = new Map([
  [".html", "text/html; charset=utf-8"],
  [".js", "text/javascript; charset=utf-8"],
  [".mjs", "text/javascript; charset=utf-8"],
  [".json", "application/json; charset=utf-8"],
  [".css", "text/css; charset=utf-8"],
  [".txt", "text/plain; charset=utf-8"],
  [".wasm", "application/wasm"],
]);

function isWsl() {
  if (process.platform !== "linux") return false;
  try {
    return readFileSync("/proc/version", "utf8").toLowerCase().includes("microsoft");
  } catch {
    return false;
  }
}

/** A Windows executable invoked from WSL needs a Windows path for its arguments. */
function hostPath(filePath) {
  if (!isWsl()) return filePath;
  const converted = spawnSync("wslpath", ["-w", filePath], { encoding: "utf8" });
  return converted.status === 0 ? converted.stdout.trim() : filePath;
}

/** Candidate Chromium-family executables on this machine, in preference order. */
function browserCandidates() {
  const candidates = [];
  if (process.env.T031_BROWSER) candidates.push(process.env.T031_BROWSER);
  candidates.push(
    "/mnt/c/Program Files/Google/Chrome/Application/chrome.exe",
    "/mnt/c/Program Files (x86)/Google/Chrome/Application/chrome.exe",
    "/mnt/c/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    "/mnt/c/Program Files/Microsoft/Edge/Application/msedge.exe",
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  );
  return candidates;
}

/**
 * Resolve a headless browser executable.
 * @returns {{path: string, label: string} | null}
 */
export function findBrowser() {
  for (const candidate of browserCandidates()) {
    if (candidate && existsSync(candidate)) return { path: candidate, label: path.basename(candidate) };
  }
  return null;
}

/** Serve one directory over loopback HTTP (no-store, CORS open). */
export async function serveDir(dir, options = {}) {
  const root = path.resolve(dir);
  const transform = typeof options.transform === "function" ? options.transform : null;
  const requests = [];
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, "http://127.0.0.1");
      let rel = decodeURIComponent(url.pathname);
      if (rel.endsWith("/")) rel += "index.html";
      requests.push({ method: req.method, path: rel, search: url.search });
      const file = path.resolve(root, "." + rel);
      if (file !== root && !file.startsWith(root + path.sep)) {
        res.writeHead(403, { "Access-Control-Allow-Origin": "*" });
        res.end("forbidden");
        return;
      }
      let body = await readFile(file);
      const type = MIME.get(path.extname(file).toLowerCase()) || "application/octet-stream";
      if (transform) {
        const changed = await transform({ path: rel, search: url.search, type, body });
        if (changed !== undefined) body = changed;
      }
      res.writeHead(200, {
        "Content-Type": type,
        "Access-Control-Allow-Origin": "*",
        "Cache-Control": "no-store",
      });
      res.end(body);
    } catch {
      res.writeHead(404, { "Content-Type": "text/plain", "Access-Control-Allow-Origin": "*" });
      res.end("not found");
    }
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const { port } = server.address();
  return {
    origin: `http://127.0.0.1:${port}`,
    requests,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

/**
 * Load one URL in a headless Chromium browser and return the serialised DOM after the virtual
 * time budget settles the page's asynchronous work.
 * @param {{path: string, label: string}} browser
 * @param {string} url
 * @param {{virtualTimeBudgetMs?: number, timeoutSeconds?: number}} [options]
 * @returns {Promise<{dom: string, exitCode: number|null, browser: string}>}
 */
export async function dumpDom(browser, url, options = {}) {
  const budget = options.virtualTimeBudgetMs ?? 20000;
  const timeoutMs = (options.timeoutSeconds ?? 90) * 1000;
  const profile = await mkdtemp(path.join(os.tmpdir(), "t031-browser-"));
  const args = [
    "--headless=new",
    "--disable-gpu",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-extensions",
    "--virtual-time-budget=" + budget,
    "--dump-dom",
    "--user-data-dir=" + hostPath(profile),
    url,
  ];
  try {
    const child = spawn(browser.path, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    const exitCode = await new Promise((resolve) => {
      const timer = setTimeout(() => {
        try {
          child.kill();
        } catch {}
        resolve(null);
      }, timeoutMs);
      child.on("error", () => {
        clearTimeout(timer);
        resolve(null);
      });
      child.on("close", (code) => {
        clearTimeout(timer);
        resolve(code);
      });
    });
    if (stdout.length === 0) {
      throw new Error(`headless browser produced no DOM (exit ${exitCode}): ${stderr.trim().split("\n").slice(-4).join(" | ")}`);
    }
    const dump = { dom: stdout, exitCode, browser: browser.label };
    // Keep the parse failures diagnosable without dumping the whole DOM in a message.
    if (options.requireMarker && !stdout.includes(options.requireMarker)) {
      throw new Error(
        `headless browser DOM has no marker ${JSON.stringify(options.requireMarker)} (exit ${exitCode}); stderr tail: ${stderr
          .trim()
          .split("\n")
          .slice(-4)
          .join(" | ")}`,
      );
    }
    return dump;
  } finally {
    try {
      await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch {}
  }
}

/** Decode the HTML entities a serializer emits inside text nodes and attribute values. */
export function decodeEntities(text) {
  return String(text)
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&");
}

/** Read one attribute of the first start tag matching `tagPattern` in `html`. */
export function attrOf(html, tagPattern, name) {
  const match = tagPattern.exec(html);
  if (!match) return null;
  const tag = match[0];
  const value = new RegExp(`\\b${name}="([^"]*)"`).exec(tag);
  return value ? decodeEntities(value[1]) : null;
}

/** The inner HTML of the first `<tag ...>...</tag>` matching `openPattern`. */
export function innerOf(html, openPattern, closingTag) {
  const match = openPattern.exec(html);
  if (!match) return null;
  const start = match.index + match[0].length;
  const end = html.indexOf(closingTag, start);
  if (end < 0) return null;
  return html.slice(start, end);
}

/** Text content of a fragment: tags stripped and entities decoded. */
export function textOf(fragment) {
  return decodeEntities(String(fragment).replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
}
