export const REPOSITORY_CONTRACT = Object.freeze({
  transactionManager: ["runInTransaction"],
  health: ["ping"],
  users: [
    "count",
    "countByRole",
    "findById",
    "findByIdentifier",
    "listAll",
    "create",
    "update",
    "purgeExpiredSessions",
    "createSession",
    "findSessionWithUser",
    "deleteSession",
    "deleteSessionsByUserId"
  ],
  categories: [
    "exists",
    "listSubcategoriesMap",
    "findCanonicalSubcategory",
    "addSubcategory"
  ],
  suppliers: ["list", "findById", "findByName", "create", "update"],
  inventory: ["search", "findById", "create", "updateDetails", "setQuantityAndStatus"],
  stockMovements: ["create", "findById", "listByItemId"],
  purchaseInvoices: [
    "list",
    "findById",
    "findByInvoiceNumber",
    "listByItemId",
    "findLatestByItemId",
    "create",
    "update",
    "listLinesByInvoiceId",
    "listLinesByItemId",
    "insertLines",
    "replaceLines",
    "listPaymentsByInvoiceId",
    "addPayment",
    "replacePayments"
  ],
  idempotency: ["acquire", "complete", "fail"],
  operationJournal: [
    "begin",
    "markCompleted",
    "markCompensated",
    "markCompensationFailed",
    "findById",
    "listByStatus"
  ],
  auditLogs: ["record", "list"]
});

export function assertRepositoryContract(repos, adapterName = "unknown") {
  if (!repos || typeof repos !== "object") {
    throw new Error(`Repository adapter '${adapterName}' must return an object`);
  }

  for (const [namespace, methods] of Object.entries(REPOSITORY_CONTRACT)) {
    const target = repos[namespace];
    if (!target || typeof target !== "object") {
      throw new Error(`Repository adapter '${adapterName}' is missing namespace '${namespace}'`);
    }
    for (const method of methods) {
      if (typeof target[method] !== "function") {
        throw new Error(
          `Repository adapter '${adapterName}' is missing method '${namespace}.${method}()'`
        );
      }
    }
  }
  return true;
}
