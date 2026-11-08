import express from "express";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { inventoryRouter } from "./routes/inventory";
import { sellingRouter } from "./routes/selling";
import { adminRouter } from "./routes/admin";
import { renderSidebar } from "./nav";
import {
  createSessionMiddleware,
  requireApiAuth,
  requirePageAuth,
  requireAdminApiAuth,
  requireAdminPageAuth,
  publicAuthRouter,
  protectedAuthRouter,
} from "./auth";

const publicDir = path.join(__dirname, "..", "..", "public");

function versionFor(assetPath: string): string {
  const contents = fs.readFileSync(path.join(publicDir, assetPath));
  return crypto.createHash("md5").update(contents).digest("hex").slice(0, 8);
}

// Rewrites local <link>/<script> references to include a content-hash query
// param, so a redeploy that changes styles.css/*.js gets a new URL instead
// of being served from the browser's cache. Also substitutes the
// <!--SIDEBAR--> marker with the shared nav partial (src/web/nav.ts), so
// adding a tab doesn't require hand-editing every page's markup.
function renderHtml(fileName: string, activeSection: string): string {
  const html = fs.readFileSync(path.join(publicDir, fileName), "utf8");
  const withSidebar = html.replace(/[ \t]*<!--SIDEBAR-->/, renderSidebar(activeSection));
  return withSidebar.replace(
    /((?:href|src)=")(\/[\w-]+\.(?:css|js))(")/g,
    (_match, prefix, assetPath, suffix) => `${prefix}${assetPath}?v=${versionFor(assetPath.slice(1))}${suffix}`
  );
}

function sendHtml(res: express.Response, fileName: string, activeSection: string) {
  res.set("Cache-Control", "no-cache").type("html").send(renderHtml(fileName, activeSection));
}

export function createServer() {
  const app = express();
  // Required for secure session cookies to work behind a reverse proxy that
  // terminates TLS and forwards to this container over plain HTTP: without
  // it, Express treats every request as insecure and express-session
  // silently refuses to set the `secure` cookie, so login appears to succeed
  // but the next page load bounces back to /login. TRUST_PROXY_HOPS defaults
  // to 1 (a single reverse proxy in front).
  app.set("trust proxy", Number(process.env.TRUST_PROXY_HOPS ?? 1));
  app.use(express.json());
  app.use(createSessionMiddleware());

  // Login is registered before requireApiAuth is mounted on /api below, so
  // it's the one API route reachable without a session.
  app.use("/api", publicAuthRouter);
  app.use("/api", requireApiAuth);
  app.use("/api", protectedAuthRouter);
  app.use("/api/admin", requireAdminApiAuth, adminRouter);
  app.use("/api", inventoryRouter);
  app.use("/api", sellingRouter);

  app.get("/login", (_req, res) => sendHtml(res, "login.html", "login"));

  app.get("/", (_req, res) => res.redirect("/inventory"));
  app.get("/inventory", requirePageAuth, (_req, res) => sendHtml(res, "inventory.html", "inventory"));
  app.get("/inventory/new", requirePageAuth, (_req, res) => sendHtml(res, "inventory-form.html", "inventory"));
  app.get("/inventory/:seriesId/:issue/edit", requirePageAuth, (_req, res) =>
    sendHtml(res, "inventory-form.html", "inventory")
  );
  app.get("/sell", requirePageAuth, (_req, res) => sendHtml(res, "sell.html", "sell"));
  app.get("/listings", requirePageAuth, (_req, res) => sendHtml(res, "listings.html", "listings"));
  // /listings/new and /listings/pick-list before /listings/:id, which would otherwise match them.
  app.get("/listings/new", requirePageAuth, (_req, res) => sendHtml(res, "listing.html", "listings"));
  app.get("/listings/pick-list", requirePageAuth, (_req, res) => sendHtml(res, "pick-list.html", "pick-list"));
  app.get("/listings/:id", requirePageAuth, (_req, res) => sendHtml(res, "listing.html", "listings"));
  app.get("/settings", requirePageAuth, (_req, res) => sendHtml(res, "settings.html", "settings"));
  app.get("/admin", requirePageAuth, requireAdminPageAuth, (_req, res) => sendHtml(res, "admin.html", "settings"));

  app.use(
    express.static(publicDir, {
      setHeaders(res, filePath) {
        const noCache = filePath.endsWith(".html") || filePath.endsWith("manifest.json");
        res.setHeader("Cache-Control", noCache ? "no-cache" : "public, max-age=31536000, immutable");
      },
    })
  );

  // Last-resort handler for a database/unexpected error from any route.
  app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.error("[web] Unhandled error:", err);
    res.status(500).json({ error: "Something went wrong — check the server logs." });
  });
  return app;
}
