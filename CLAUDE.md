# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

ComicTracker deliberately mirrors the architecture and look of the sibling TrackPad app (`~/Documents/TrackPad`). When adding something, check how TrackPad does it first and follow the same pattern.

## Commands

```bash
npm run dev        # tsx watch src/index.ts
npm run build      # tsc + copy schema.sql into dist/ + strip compiled tests
npm start          # node dist/index.js
npm run migrate    # apply src/db/schema.sql (idempotent)
npm run create-user -- <username> <password>   # first account ever created becomes admin
npm test           # tsx --test over src/**/*.test.ts
```

Requires a DB connection (`DATABASE_URL` as `mysql://…`, or `DB_HOST`/`DB_USER`/`DB_PASSWORD`/`DB_NAME`, the legacy Python app's variables) and `SESSION_SECRET`. `src/index.ts` exits if either is missing.

**Tests** never hit a real database. They mock `pool.query` (`t.mock.method(pool, "query", …)`), which with mysql2 resolves to `[rows]` for SELECTs and `[{ insertId, affectedRows }]` for writes. Transactional repo functions are tested by mocking `pool.getConnection` with a fake connection (see `mockConnection` in `src/db/inventory.repo.test.ts`). Route tests mount the router on an ephemeral Express server and hit it with `fetch`; validation branches mock the pool to throw, proving they return before touching the DB.

## Architecture

- **Database**: MySQL/MariaDB via `mysql2/promise` (`src/db/pool.ts`). Each connection's session runs in UTC, and TINYINT(1) is cast to boolean. `src/db/schema.sql` runs statement by statement on startup (`migrate()` splits on a `;` at end of line, so keep one statement per `;`-terminated block). Every statement must be idempotent because it runs against a live, populated database.
- **Inventory data model**: the original tables, unchanged. `series` (`title` unique, one `publisher`) and `books` (one row per physical copy: `series_fk`, `issue`, `box` char(1)). An inventory "entry" is the `(series_id, issue)` group, and its copy count is `COUNT(*)`. The API and pages address entries as `/inventory/:seriesId/:issue`.
  - The inventory is shared by every logged-in user, not per-user like TrackPad.
  - All business rules live in `src/db/inventory.repo.ts` and throw `InventoryError` (mapped to a 4xx with its message):
    - all copies of an issue share a box;
    - a series title belongs to one publisher (editing an entry may correct its own series' publisher or title casing);
    - an edit can't move onto an issue that already exists;
    - an emptied series is deleted.
  - Multi-step changes run in a transaction (`withTransaction`).
- **Auth** (`src/web/auth.ts`): same as TrackPad. Sessions use `express-session` with `express-mysql-session` and the `sessions` table from schema.sql. `POST /api/auth/login` is mounted before `requireApiAuth`. `requirePageAuth` redirects to `/login`. Admin guards sit on top of these. Admins manage users at `/admin` (generated passwords are shown once).
- **Web** (`src/web/server.ts`): clean-URL page routes call `sendHtml()`, which injects the sidebar (`<!--SIDEBAR-->` → `renderSidebar()` from `src/web/nav.ts`; add a tab with one entry in `NAV_ITEMS`) and content-hashes local CSS/JS URLs. The frontend is plain HTML/CSS/vanilla JS in `public/` with no build step. `common.js` provides `api()`, which bounces to `/login` on a 401. `styles.css` is TrackPad's stylesheet trimmed to the shared components (themes, sidebar, cards, tables, forms, settings), with inventory styles at the end.
