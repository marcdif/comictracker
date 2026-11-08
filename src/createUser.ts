import "dotenv/config";
import { pool } from "./db/pool";
import { migrate } from "./db/migrate";
import { countUsers, createUser, getUserByUsername } from "./db/users.repo";
import { hashPassword } from "./auth/password";

async function main() {
  const [username, password] = process.argv.slice(2);
  if (!username || !password) {
    console.error("Usage: npm run create-user -- <username> <password>");
    process.exit(1);
  }
  if (password.length < 8) {
    console.error("Password must be at least 8 characters.");
    process.exit(1);
  }

  await migrate();

  if (await getUserByUsername(username)) {
    console.error(`A user named "${username}" already exists.`);
    process.exit(1);
  }

  // The very first account is made an admin so there's always at least one
  // user who can reach the Admin page.
  const wasFirstUser = (await countUsers()) === 0;
  const user = await createUser(username, await hashPassword(password), wasFirstUser);

  console.log(`Created user "${username}" (id ${user.id})${wasFirstUser ? ", made an admin" : ""}.`);
}

main()
  .then(() => pool.end())
  .catch((err) => {
    console.error("Failed to create user:", err);
    process.exit(1);
  });
