import { NotFoundError, ValidationError } from "../errors.js";

export function createSupplierService(repos) {
  async function listSuppliers({ search = "", activeOnly = false } = {}) {
    return repos.suppliers.list({ search, activeOnly });
  }

  async function getSupplierById(id) {
    const supplier = await repos.suppliers.findById(id);
    if (!supplier) {
      throw new NotFoundError("Supplier not found");
    }
    return supplier;
  }

  async function createSupplier(payload) {
    const name = String(payload?.name || "").trim();
    if (!name) {
      throw new ValidationError("Supplier name is required");
    }
    return repos.transactionManager.runInTransaction(() =>
      repos.suppliers.create({
        name,
        contactPerson: payload.contactPerson ?? null,
        phone: payload.phone ?? null,
        email: payload.email ?? null,
        address: payload.address ?? null,
        taxId: payload.taxId ?? null,
        notes: payload.notes ?? null,
        isActive: payload.isActive !== undefined ? Boolean(payload.isActive) : true
      })
    );
  }

  async function updateSupplier(id, payload) {
    if (payload.name !== undefined && !String(payload.name).trim()) {
      throw new ValidationError("Supplier name cannot be empty");
    }
    return repos.transactionManager.runInTransaction(async () => {
      const existing = await repos.suppliers.findById(id);
      if (!existing) {
        throw new NotFoundError("Supplier not found");
      }
      return repos.suppliers.update(id, payload);
    });
  }

  async function resolveOrCreateSupplier({ supplierId = null, supplierName = null } = {}) {
    if (supplierId) {
      const existing = await repos.suppliers.findById(supplierId);
      if (!existing) {
        throw new NotFoundError(`Supplier not found: ${supplierId}`);
      }
      return existing;
    }

    const cleanName = String(supplierName || "").trim();
    if (!cleanName) {
      throw new ValidationError("Either supplierId or supplier name is required");
    }

    const existingByName = await repos.suppliers.findByName(cleanName);
    if (existingByName) {
      return existingByName;
    }

    return repos.suppliers.create({ name: cleanName, isActive: true });
  }

  return {
    listSuppliers,
    getSupplierById,
    createSupplier,
    updateSupplier,
    resolveOrCreateSupplier
  };
}
