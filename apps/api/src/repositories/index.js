import { db } from "../database.js";
import { createSqliteRepositories } from "./sqlite/createSqliteRepositories.js";

/**
 * Repository registry abstraction boundary.
 * SQLite is the active development adapter; a future Zoho Catalyst adapter
 * can implement the same repository contracts without modifying domain services.
 */
export function createRepositories(adapter = "sqlite") {
  if (adapter === "sqlite") {
    return createSqliteRepositories(db);
  }
  throw new Error(`Unsupported repository adapter: ${adapter}`);
}

export const repositories = createRepositories(process.env.REPOSITORY_ADAPTER || "sqlite");
