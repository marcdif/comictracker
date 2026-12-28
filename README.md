ComicTracker
===

<img width="2168" height="1306" alt="image" src="https://github.com/user-attachments/assets/29a224b4-e946-4f32-87e5-703cba5c5035" />


A web app for cataloging a comic book collection, backed by a MySQL/MariaDB database. Node + Express + TypeScript
on the server, plain HTML/CSS/JS in the browser. It uses the same architecture and look as TrackPad.

Features
---
- **Login.** Sessions are stored in the database. There's no self-service signup: accounts are created from the
  command line or by an admin.
- **Inventory tab.** Lists every issue (publisher, series, issue #, box, copies) with collection totals, search, and
  publisher/box filters. You can:
  - **Add** copies of an issue. Series and publisher autocomplete, and "Add & add another" keeps the
    series/publisher/box filled in for fast bulk entry.
  - **Remove** copies one at a time with the − button, or **delete** an issue entirely.
  - **Edit** an issue: change its box or number of copies, move it to another series or issue number, or fix a
    series' publisher.
- **Sell tab.** For selling the collection off. Sort each issue into a tier (Key, Run, or Bulk), record a low/high
  value estimate per copy and a note, and see the copies and estimated value of each tier. Select issues (filter by
  tier, publisher, box, or "only unlisted") to set their tier in bulk or add them to a listing.
- **Listings tab.** Each listing is one thing for sale: a single issue, a lot/run, or a bulk box, with its channel
  (eBay, Whatnot, …), asking price, and status (draft, listed, withdrawn). Totals show what's listed, sold, paid in
  fees and shipping, and netted. The **Pick list** tab shows every copy in a draft or listed listing grouped by box, and
  prints as a checklist. **Mark sold** records the price, fees, shipping, and date, and removes the sold copies from
  the inventory; the listing keeps a record of what was in it.
- **Settings.** Color theme, account and logout, plus an Admin page for managing users.

The inventory rules from the original Python version still apply:
- Every copy of an issue lives in a single box.
- A series title belongs to exactly one publisher.
- A series is deleted automatically once its last issue is removed.

Selling adds its own rules: a copy can be in only one draft or listed listing at a time, removing copies from the
Inventory takes unlisted copies first, and a sold listing can't be deleted (it's the record of the sale).

Setup
---
1. `npm install`
2. Copy `.env.example` to `.env`, then set the database connection (`DATABASE_URL`, or the same
   `DB_HOST`/`DB_USER`/`DB_PASSWORD` variables the Python version used) and a `SESSION_SECRET`.
3. `npm run create-user -- <username> <password>`. The first account created becomes an admin.
4. `npm run dev` for development (auto-reload), or `npm run build && npm start`. The app listens on `PORT`
   (default 3000).

Each startup runs the idempotent `src/db/schema.sql`. It leaves the existing `series`/`books` tables alone (it creates
them only on a fresh database) and adds `users`, `sessions`, and the selling tables (`issue_sale_info`, `listings`,
`listing_items`).

`npm run seed-sale-info` pre-fills the Sell tab from the collection review: the key issues with value estimates, the
series to sell as run lots, and notes on catalog entries worth double-checking. It only fills in issues that don't
have a tier yet, so it's safe to re-run. Add `-- --dry-run` to see what it would do.

Commands
---
```bash
npm run dev          # dev server with auto-reload
npm run build        # compile TypeScript to dist/
npm start            # run the built output
npm run migrate      # apply src/db/schema.sql
npm run create-user -- <username> <password>
npm run seed-sale-info   # one-time pre-fill of the Sell tab (-- --dry-run to preview)
npm test             # unit tests (no database needed — pool is mocked)
```

Docker
---
```bash
docker build -t comictracker .
docker run --env-file .env -p 3000:3000 comictracker
```
The database is not bundled. Point the container at your existing MySQL/MariaDB server.
