import { randomUUID } from "node:crypto";
import { canAccessCategory, isBusinessWideRole } from "../auth.js";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "../errors.js";
import { round2 } from "../utils/math.js";
import { MOVEMENT_TYPES } from "./stockMovementService.js";

export function createInventoryService(repos, stockMovementService, mediaStorage = null) {
  async function decorateItemMedia(item) {
    if (!item || !mediaStorage || !item.image) return item;
    const resolved = await mediaStorage.resolveItemImageUrl(item.image);
    return resolved === item.image ? item : { ...item, image: resolved };
  }

  async function listItems({ search = "", status = null, category = null }, user) {
    if (user.role === "category_user" && category && category !== user.assignedCategory) {
      throw new ForbiddenError(`Access denied for category '${category}'`);
    }

    const effectiveCategory =
      user.role === "category_user" ? user.assignedCategory : category;

    const items = await repos.inventory.search({
      query: search,
      status: status && status !== "all" ? status : null,
      category: effectiveCategory || null
    });

    if (!mediaStorage) return items;
    return Promise.all(items.map(decorateItemMedia));
  }

  async function getItemDetail(itemId, user) {
    const rawItem = await repos.inventory.findById(itemId);
    if (!rawItem) {
      throw new NotFoundError("Item not found");
    }
    if (!canAccessCategory(user, rawItem.category)) {
      throw new ForbiddenError("Access denied for this item's category");
    }
    const item = await decorateItemMedia(rawItem);

    const rawInvoices = await repos.purchaseInvoices.listByItemId(item.id);
    const fullAccess = isBusinessWideRole(user);
    const linesByInvoiceId = new Map();
    let invoices = rawInvoices;

    if (!fullAccess) {
      const itemCache = new Map();
      const filteredInvoices = [];
      for (const inv of rawInvoices) {
        const invLines = await repos.purchaseInvoices.listLinesByInvoiceId(inv.id);
        linesByInvoiceId.set(inv.id, invLines);
        if (!Array.isArray(invLines) || invLines.length === 0) continue;
        let allAllowed = true;
        for (const line of invLines) {
          let lineItem = itemCache.get(line.inventoryItemId);
          if (lineItem === undefined) {
            lineItem = await repos.inventory.findById(line.inventoryItemId);
            itemCache.set(line.inventoryItemId, lineItem || null);
          }
          if (!lineItem || !canAccessCategory(user, lineItem.category)) {
            allAllowed = false;
            break;
          }
        }
        if (allAllowed) {
          filteredInvoices.push(inv);
        }
      }
      invoices = filteredInvoices;
    }

    const latestInvoice = invoices[0] || null;
    const rawItemLines = await repos.purchaseInvoices.listLinesByItemId(item.id);
    const allowedInvoiceIds = new Set(invoices.map((inv) => inv.id));
    const itemLines = fullAccess
      ? rawItemLines
      : rawItemLines.filter((line) => allowedInvoiceIds.has(line.invoiceId));

    let invoiceCompat = null;
    let payments = [];
    if (latestInvoice) {
      const latestInvoiceLines =
        linesByInvoiceId.get(latestInvoice.id) ||
        (await repos.purchaseInvoices.listLinesByInvoiceId(latestInvoice.id));
      const matchingLine =
        latestInvoiceLines.find((l) => l.inventoryItemId === item.id) || latestInvoiceLines[0] || null;
      payments = await repos.purchaseInvoices.listPaymentsByInvoiceId(latestInvoice.id);
      invoiceCompat = {
        ...latestInvoice,
        itemId: item.id,
        unitPrice: matchingLine ? matchingLine.unitPrice : null,
        verifiedQuantity: matchingLine
          ? (matchingLine.receivedQuantity ?? matchingLine.invoicedQuantity)
          : null,
        lines: latestInvoiceLines
      };
    }

    const movements = await stockMovementService.listMovements(item.id);

    return {
      item,
      invoice: invoiceCompat,
      invoices,
      lines: itemLines,
      payments,
      movements
    };
  }

  async function createItem(data, user) {
    if (!canAccessCategory(user, data.category)) {
      throw new ForbiddenError(
        `You may only add inventory items in your assigned category (${user.assignedCategory || "none"})`
      );
    }

    if (!(await repos.categories.exists(data.category))) {
      throw new ValidationError(`Unknown category: ${data.category}`);
    }

    const canonicalSubcategory = await repos.categories.findCanonicalSubcategory(
      data.category,
      data.subcategory
    );
    if (!canonicalSubcategory) {
      throw new ValidationError(
        `Subcategory '${data.subcategory}' does not belong to category '${data.category}'`
      );
    }

    const id = `ITM-${randomUUID().slice(0, 8).toUpperCase()}`;
    const packDimension = data.packDimension || data.pack || null;
    const availablePackageTypes = await repos.packageTypes.list({ activeOnly: true });
    const packageType = data.packageTypeId ? await repos.packageTypes.findActiveById(data.packageTypeId) : availablePackageTypes.find((entry) => entry.name.toLowerCase() === "loose") || availablePackageTypes[0];
    if (!packageType) throw new ValidationError("No active package type is configured");
    const numberOfUnits = Number(data.numberOfUnits ?? 1);
    if (!Number.isInteger(numberOfUnits) || numberOfUnits <= 0) throw new ValidationError("Number of Units must be a positive whole number");
    const storedImage = mediaStorage
      ? await mediaStorage.persistItemImage(data.image || null, id)
      : (data.image || null);

    const createdItem = await repos.transactionManager.runInTransaction(async () => {
      await repos.inventory.create({
        id,
        description: data.description,
        category: data.category,
        subcategory: canonicalSubcategory,
        quantity: 0,
        unit: data.unit,
        location: data.location,
        packDimension,
        numberOfUnits,
        packageTypeId: packageType.id,
        packageTypeName: packageType.name,
        status: "pending",
        image: storedImage,
        notes: data.notes || null,
        enteredAt: data.enteredAt,
        createdBy: user.id
      });

      const recorded = await stockMovementService.recordMovement({
        inventoryItemId: id,
        movementType: MOVEMENT_TYPES.STOCK_IN,
        quantity: round2(data.quantity),
        destinationLocation: data.location,
        reason: "initial intake",
        referenceType: "INVENTORY_INTAKE",
        referenceId: id,
        createdBy: user.id
      });

      return recorded.item;
    });

    return decorateItemMedia(createdItem);
  }

  async function updateItemMetadata(itemId, updates, user) {
    let nextImage = updates.image;
    const existingPreCheck = await repos.inventory.findById(itemId);
    if (!existingPreCheck) {
      throw new NotFoundError("Item not found");
    }
    if (!canAccessCategory(user, existingPreCheck.category)) {
      throw new ForbiddenError("Access denied for this item's category");
    }
    const updated = await repos.transactionManager.runInTransaction(async () => {
      const existing = await repos.inventory.findById(itemId);
      if (!existing) {
        throw new NotFoundError("Item not found");
      }
      if (!canAccessCategory(user, existing.category)) {
        throw new ForbiddenError("Access denied for this item's category");
      }
      const nextCategory = updates.category ?? existing.category;
      if (!canAccessCategory(user, nextCategory)) {
        throw new ForbiddenError(`Access denied for category '${nextCategory}'`);
      }
      if (existing.status === "finalized" || existing.status === "reconciled") {
        throw new ConflictError(
          "This intake has been finalized and its original item details cannot be edited. Record a separate stock adjustment with a reason if a quantity correction is needed."
        );
      }
      if (updates.image !== undefined && mediaStorage) {
        nextImage = await mediaStorage.persistItemImage(updates.image, itemId);
      }
      if (!(await repos.categories.exists(nextCategory))) {
        throw new ValidationError(`Unknown category: ${nextCategory}`);
      }

      const targetSub = updates.subcategory ?? existing.subcategory;
      const canonicalSub = await repos.categories.findCanonicalSubcategory(nextCategory, targetSub);
      if (!canonicalSub) {
        throw new ValidationError(
          `Subcategory '${targetSub}' does not belong to category '${nextCategory}'`
        );
      }

      return repos.inventory.updateDetails(itemId, {
        description: updates.description,
        category: nextCategory,
        subcategory: canonicalSub,
        unit: updates.unit,
        location: updates.location,
        packDimension: updates.packDimension !== undefined ? updates.packDimension : updates.pack,
        image: nextImage,
        notes: updates.notes,
        expectedVersion: existing.version
      });
    });

    return decorateItemMedia(updated);
  }

  async function transferItemStock(itemId, payload, user) {
    const item = await repos.inventory.findById(itemId);
    if (!item) {
      throw new NotFoundError("Item not found");
    }
    if (!canAccessCategory(user, item.category)) {
      throw new ForbiddenError("Access denied for this item's category");
    }

    return stockMovementService.transferStock({
      sourceItemId: item.id,
      destinationLocation: payload.destinationLocation || null,
      destinationItemId: payload.destinationItemId || null,
      quantity: payload.quantity,
      reason: payload.reason,
      referenceId: payload.referenceId || null,
      createdBy: user.id,
      assertDestinationAccess: (destItem) => {
        if (!canAccessCategory(user, destItem.category)) {
          throw new ForbiddenError("Access denied: destination item is outside your authorized category");
        }
      }
    });
  }

  async function adjustItemStock(itemId, payload, user) {
    const item = await repos.inventory.findById(itemId);
    if (!item) {
      throw new NotFoundError("Item not found");
    }
    if (!canAccessCategory(user, item.category)) {
      throw new ForbiddenError("Access denied for this item's category");
    }

    if (payload.movementType === MOVEMENT_TYPES.TRANSFER_IN) {
      throw new ValidationError(
        "Standalone TRANSFER_IN adjustments are not allowed; use POST /api/items/:id/transfer so both source and destination are updated atomically"
      );
    }

    if (payload.movementType === MOVEMENT_TYPES.TRANSFER_OUT) {
      const transferQty =
        payload.quantity !== undefined
          ? payload.quantity
          : payload.quantityDelta !== undefined
            ? Math.abs(payload.quantityDelta)
            : payload.newQuantity !== undefined
              ? round2(Number(item.quantity) - Number(payload.newQuantity))
              : null;

      const transfer = await stockMovementService.transferStock({
        sourceItemId: item.id,
        destinationLocation: payload.destinationLocation || null,
        destinationItemId: payload.destinationItemId || null,
        quantity: transferQty,
        reason: payload.reason,
        referenceId: payload.referenceId || null,
        createdBy: user.id,
        assertDestinationAccess: (destItem) => {
          if (!canAccessCategory(user, destItem.category)) {
            throw new ForbiddenError("Access denied: destination item is outside your authorized category");
          }
        }
      });
      return {
        item: transfer.sourceItem,
        movement: transfer.outboundMovement,
        transfer
      };
    }

    if (payload.movementType && payload.quantity !== undefined) {
      return stockMovementService.recordMovement({
        inventoryItemId: item.id,
        movementType: payload.movementType,
        quantity: payload.quantity,
        sourceLocation: payload.sourceLocation || null,
        destinationLocation: payload.destinationLocation || null,
        reason: payload.reason,
        referenceType: payload.referenceType || "MANUAL",
        referenceId: payload.referenceId || null,
        createdBy: user.id
      });
    }

    return stockMovementService.adjustStock({
      inventoryItemId: item.id,
      quantityDelta: payload.quantityDelta,
      newQuantity: payload.newQuantity,
      movementType: payload.movementType,
      sourceLocation: payload.sourceLocation || null,
      destinationLocation: payload.destinationLocation || null,
      reason: payload.reason,
      referenceType: payload.referenceType || "MANUAL",
      referenceId: payload.referenceId || null,
      createdBy: user.id
    });
  }

  return {
    listItems,
    getItemDetail,
    createItem,
    updateItemMetadata,
    transferItemStock,
    adjustItemStock
  };
}
