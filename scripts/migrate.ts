// Applies db/migrations/*.sql in order, once each. Run with `npm run db:migrate`.
import { pool } from "../src/lib/db";
import { migrate } from "../src/lib/migrate";

migrate(pool)
  .then((applied) => {
    for (const name of applied) console.log(`applied ${name}`);
    console.log("migrations up to date");
  })
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
