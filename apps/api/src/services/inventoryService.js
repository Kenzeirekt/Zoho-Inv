import { randomUUID } from "node:crypto";
import { canAccessCategory } from "../auth.js";
import { round2 } from "../database.js";
import { ForbiddenError, NotFoundError, ValidationError } from "../errors.js";
import { MOVEMENT_TYPES } from "./stockMovementService.js";

export function createInventoryService(repos, stockMovementService) {
  function listItems({ search = "", status = null, category = null }, user) {
    if (user.role === "category_user" && category && category !== user.assignedCategory) {
      throw new ForbiddenError(`Access denied for category '${category}'`);
    }

    const effectiveCategory =
      user.role === "category_user" ? user.assignedCategory : category;

    return repos.inventory.search({
      query: search,
      status: status && status !== "all" ? status : null,
      category: effectiveCategory || null
    });
  }

  function getItemDetail(itemId, user) {
    const item = repos.inventory.findById(itemId);
    if (!item) {
      throw new NotFoundError("Item not found");
    }
    if (!canAccessCategory(user, item.category)) {
      throw new ForbiddenError("Access denied for this item's category");
    }

    const invoices = repos.purchaseInvoices.listByItemId(item.id);
    const latestInvoice = invoices[0] || null;
    const itemLines = repos.purchaseInvoices.listLinesByItemId(item.id);

    let invoiceCompat = null;
    let payments = [];
    if (latestInvoice) {
      const latestInvoiceLines = repos.purchaseInvoices.listLinesByInvoiceId(latestInvoice.id);
      const matchingLine = latestInvoiceLines.find((l) => l.inventoryItemId === item.id) || latestInvoiceLines[0] || null;
      payments = repos.purchaseInvoices.listPaymentsByInvoiceId(latestInvoice.id);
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

    const movements = stockMovementService.listMovements(item.id);

    return {
      item,
      invoice: invoiceCompat,
      invoices,
      lines: itemLines,
      payments,
      movements
    };
  }

  function createItem(data, user) {
    if (!canAccessCategory(user, data.category)) {
      throw new ForbiddenError(
        `You may only add inventory items in your assigned category (${user.assignedCategory || "none"})`
      );
    }

    if (!repos.categories.exists(data.category)) {
      throw new ValidationError(`Unknown category: ${data.category}`);
    }

    const canonicalSubcategory = repos.categories.findCanonicalSubcategory(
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

    return repos.transactionManager.runInTransaction(() => {
      repos.inventory.create({
        id,
        description: data.description,
        category: data.category,
        subcategory: canonicalSubcategory,
        quantity: 0,
        unit: data.unit,
        location: data.location,
        packDimension,
        status: "pending",
        image: data.image || null,
        notes: data.notes || null,
        enteredAt: data.enteredAt,
        createdBy: user.id
      });

      const recorded = stockMovementService.recordMovement({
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
  }

  function updateItemMetadata(itemId, updates, user) {
    const existing = repos.inventory.findById(itemId);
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
    if (!repos.categories.exists(nextCategory)) {
      throw new ValidationError(`Unknown category: ${nextCategory}`);
    }

    const targetSub = updates.subcategory ?? existing.subcategory;
    const canonicalSub = repos.categories.findCanonicalSubcategory(nextCategory, targetSub);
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
      image: updates.image,
      notes: updates.notes
    });
  }

  function adjustItemStock(itemId, payload, user) {
    const item = repos.inventory.findById(itemId);
    if (!item) {
      throw new NotFoundError("Item not found");
    }
    if (!canAccessCategory(user, item.category)) {
      throw new ForbiddenError("Access denied for this item's category");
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
    adjustItemStock
  };
}
