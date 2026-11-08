import "dotenv/config";
import { hasDatabaseConfig } from "./db/pool";
import { migrate } from "./db/migrate";
import { createServer } from "./web/server";

async function main() {
  if (!hasDatabaseConfig()) {
    console.error("Neither DATABASE_URL nor DB_HOST is set. Copy .env.example to .env and configure it.");
    process.exit(1);
  }
  if (!process.env.SESSION_SECRET) {
    console.error("SESSION_SECRET is not set. Copy .env.example to .env and configure it.");
    process.exit(1);
  }

  await migrate();

  const port = Number(process.env.PORT ?? 3000);
  const app = createServer();
  app.listen(port, () => {
    console.log(`[web] ComicTracker running at http://localhost:${port}`);
  });
}

main().catch((err) => {
  console.error("Fatal error starting ComicTracker:", err);
  process.exit(1);
});
