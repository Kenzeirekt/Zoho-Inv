import { AsyncLocalStorage } from "node:async_hooks";
import { createRequire } from "node:module";
import { createCatalystRepositories } from "./catalyst/createCatalystRepositories.js";
import { assertRepositoryContract } from "./contract.js";
import { createSqliteRepositories } from "./sqlite/createSqliteRepositories.js";

const require = createRequire(import.meta.url);
const requestStorage = new AsyncLocalStorage();

let cachedSqliteRepositories = null;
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

export async function createRepositories(adapter = process.env.REPOSITORY_ADAPTER || "sqlite") {
  if (adapter === "sqlite") {
    if (!cachedSqliteRepositories) {
      const { getSqliteDb } = await import("../database.js");
      cachedSqliteRepositories = createSqliteRepositories(getSqliteDb());
      assertRepositoryContract(cachedSqliteRepositories, "sqlite");
    }
    return cachedSqliteRepositories;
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
          return active[namespace][prop](...args);
        };
      }
    }
  );
}

/**
 * Storage-agnostic lazy repository proxy.
 * Lazily resolves the configured adapter (`sqlite` or `catalyst`) without
 * triggering SQLite file initialization at import time.
 */
export const repositories = Object.freeze(
  Object.fromEntries(NAMESPACES.map((ns) => [ns, buildNamespaceProxy(ns)]))
);
