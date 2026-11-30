import "./load-env";
import { openDb, dbPath } from "@/server/db";

const db = openDb();
const rows = db.prepare("SELECT version, applied_at FROM schema_migrations ORDER BY version").all();
console.log(`database ${dbPath()}`);
console.table(rows);
db.close();
