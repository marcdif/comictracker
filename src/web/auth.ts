import session from "express-session";
import MySQLStoreFactory from "express-mysql-session";
import { Router, Request, Response, NextFunction } from "express";
import { pool } from "../db/pool";
import { getUserByUsername, getUserById, recordLogin } from "../db/users.repo";
import { verifyPassword } from "../auth/password";

declare module "express-session" {
  interface SessionData {
    userId: number;
  }
}

declare global {
  namespace Express {
    interface Request {
      userId?: number;
    }
  }
}

const SESSION_COOKIE_NAME = "comictracker.sid";

export function createSessionMiddleware() {
  if (!process.env.SESSION_SECRET) {
    throw new Error("SESSION_SECRET is not set.");
  }
  const MySQLStore = MySQLStoreFactory(session);
  return session({
    // The `sessions` table is created by schema.sql via migrate(), not by the store.
    store: new MySQLStore({ createDatabaseTable: false }, pool),
    name: SESSION_COOKIE_NAME,
    secret: process.env.SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      maxAge: 30 * 24 * 60 * 60 * 1000,
    },
  });
}

/** Guards /api routes: 401 JSON when not logged in, otherwise sets req.userId. */
export function requireApiAuth(req: Request, res: Response, next: NextFunction) {
  if (!req.session.userId) {
    res.status(401).json({ error: "Not logged in" });
    return;
  }
  req.userId = req.session.userId;
  next();
}

/** Guards page routes: redirects to /login when not logged in, otherwise sets req.userId. */
export function requirePageAuth(req: Request, res: Response, next: NextFunction) {
  if (!req.session.userId) {
    res.redirect("/login");
    return;
  }
  req.userId = req.session.userId;
  next();
}

/** Guards /api/admin routes: 403 JSON unless the logged-in user is an admin. Mounted after requireApiAuth. */
export async function requireAdminApiAuth(req: Request, res: Response, next: NextFunction) {
  const user = await getUserById(req.userId!);
  if (!user?.is_admin) {
    res.status(403).json({ error: "Admin access required" });
    return;
  }
  next();
}

/** Guards the /admin page: redirects non-admins to /inventory. Mounted after requirePageAuth. */
export async function requireAdminPageAuth(req: Request, res: Response, next: NextFunction) {
  const user = await getUserById(req.userId!);
  if (!user?.is_admin) {
    res.redirect("/inventory");
    return;
  }
  next();
}

// Mounted before requireApiAuth is applied to /api — the only unauthenticated API route.
export const publicAuthRouter = Router();

publicAuthRouter.post("/auth/login", async (req, res) => {
  const { username, password } = req.body ?? {};
  if (!username || !password) {
    res.status(400).json({ error: "username and password are required" });
    return;
  }

  const user = await getUserByUsername(String(username));
  const valid = user ? await verifyPassword(String(password), user.password_hash) : false;
  if (!user || !valid) {
    res.status(401).json({ error: "Invalid username or password" });
    return;
  }

  req.session.regenerate(async (err) => {
    if (err) {
      res.status(500).json({ error: "Login failed" });
      return;
    }
    req.session.userId = user.id;
    await recordLogin(user.id);
    res.json({ id: user.id, username: user.username });
  });
});

// Mounted after requireApiAuth — both routes require an existing session.
export const protectedAuthRouter = Router();

protectedAuthRouter.post("/auth/logout", (req, res) => {
  req.session.destroy((err) => {
    if (err) {
      res.status(500).json({ error: "Logout failed" });
      return;
    }
    res.clearCookie(SESSION_COOKIE_NAME);
    res.status(204).end();
  });
});

protectedAuthRouter.get("/auth/me", async (req, res) => {
  const user = await getUserById(req.userId!);
  if (!user) {
    res.status(401).json({ error: "Not logged in" });
    return;
  }
  res.json({ id: user.id, username: user.username, isAdmin: user.is_admin });
});
