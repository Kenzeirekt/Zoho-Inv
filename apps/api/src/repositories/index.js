import { AsyncLocalStorage } from "node:async_hooks";
import { createRequire } from "node:module";
import { createCatalystRepositories } from "./catalyst/createCatalystRepositories.js";
import { assertRepositoryContract } from "./contract.js";
import { createPostgresRepositories } from "./postgres/createPostgresRepositories.js";
import { createSqliteRepositories } from "./sqlite/createSqliteRepositories.js";

const require = createRequire(import.meta.url);
const requestStorage = new AsyncLocalStorage();

let cachedSqliteRepositories = null;
let cachedPostgresRepositories = null;
let cachedPostgresPool = null;
let cachedCatalystSdk = undefined;

export function runWithRequestContext(req, fn) {
  return requestStorage.run({ req, catalystApp: null }, fn);
}

export function getCurrentRequest() {
  return requestStorage.getStore()?.req || null;
}

export function getRequestCatalystApp() {
  const store = requestStorage.getStore();
  if (!store?.req) return null;
  if (store.catalystApp) return store.catalystApp;

  if (cachedCatalystSdk === undefined) {
    try {
      cachedCatalystSdk = require("zcatalyst-sdk-node");
    } catch (_) {
      cachedCatalystSdk = null;
    }
  }
  if (!cachedCatalystSdk) return null;

  store.catalystApp = cachedCatalystSdk.initialize(store.req);
  return store.catalystApp;
}

async function getPostgresRepositories() {
  if (!cachedPostgresRepositories) {
    const connectionString = (process.env.DATABASE_URL || process.env.SUPABASE_DB_URL || "").trim();
    if (!connectionString) {
      throw new Error("PostgreSQL is selected but DATABASE_URL (or SUPABASE_DB_URL) is not configured");
    }
    const { Pool } = await import("pg");
    const sslMode = (process.env.PGSSLMODE || "require").toLowerCase();
    cachedPostgresPool = new Pool({
      connectionString,
      ssl: sslMode === "disable" ? false : { rejectUnauthorized: false },
      max: Math.max(1, Math.min(20, Number(process.env.PG_POOL_MAX || 5))),
      idleTimeoutMillis: Math.max(1000, Number(process.env.PG_IDLE_TIMEOUT_MS || 30000)),
      connectionTimeoutMillis: Math.max(1000, Number(process.env.PG_CONNECTION_TIMEOUT_MS || 10000)),
      application_name: "stockwise-api"
    });
    cachedPostgresPool.on("error", (error) => {
      console.error("Unexpected idle PostgreSQL client error:", error);
    });
    cachedPostgresRepositories = createPostgresRepositories(cachedPostgresPool);
    assertRepositoryContract(cachedPostgresRepositories, "postgres");
  }
  return cachedPostgresRepositories;
}

export async function shutdownRepositories() {
  if (cachedPostgresPool) {
    const pool = cachedPostgresPool;
    cachedPostgresPool = null;
    cachedPostgresRepositories = null;
    await pool.end();
  }
}

export async function createRepositories(adapter = process.env.REPOSITORY_ADAPTER || "sqlite") {
  if (adapter === "sqlite") {
    if (!cachedSqliteRepositories) {
      const { getSqliteDb } = await import("../database.js");
      cachedSqliteRepositories = createSqliteRepositories(getSqliteDb());
      assertRepositoryContract(cachedSqliteRepositories, "sqlite");
    }
    return cachedSqliteRepositories;
  }

  if (adapter === "postgres" || adapter === "postgresql" || adapter === "supabase") {
    return getPostgresRepositories();
  }

  if (adapter === "catalyst" || adapter === "catalyst-datastore") {
    const catalystRepos = createCatalystRepositories({
      getCatalystApp: getRequestCatalystApp
    });
    assertRepositoryContract(catalystRepos, "catalyst");
    return catalystRepos;
  }

  throw new Error(`Unsupported repository adapter: ${adapter}`);
}

const NAMESPACES = [
  "transactionManager",
  "health",
  "users",
  "categories",
  "suppliers",
  "inventory",
  "packageTypes",
  "stockMovements",
  "purchaseInvoices",
  "idempotency",
  "operationJournal",
  "auditLogs"
];

function buildNamespaceProxy(namespace) {
  return new Proxy(
    {},
    {
      get(_target, prop) {
        return async (...args) => {
          const active = await createRepositories();
          const method = active[namespace]?.[prop];
          if (typeof method !== "function") {
            throw new Error(`Repository method not implemented: ${namespace}.${String(prop)}`);
          }
          return method.apply(active[namespace], args);
        };
      }
    }
  );
}

/**
 * Storage-agnostic lazy repository proxy. Selects SQLite, PostgreSQL, or
 * Catalyst from REPOSITORY_ADAPTER without initializing a database at import.
 */
export const repositories = Object.freeze(
  Object.fromEntries(NAMESPACES.map((ns) => [ns, buildNamespaceProxy(ns)]))
);
