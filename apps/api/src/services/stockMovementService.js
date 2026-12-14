import { randomUUID } from "node:crypto";
import { NotFoundError, ValidationError } from "../errors.js";
import { round2 } from "../utils/math.js";

export const MOVEMENT_TYPES = Object.freeze({
  STOCK_IN: "STOCK_IN",
  STOCK_OUT: "STOCK_OUT",
  ADJUSTMENT_IN: "ADJUSTMENT_IN",
  ADJUSTMENT_OUT: "ADJUSTMENT_OUT",
  TRANSFER_IN: "TRANSFER_IN",
  TRANSFER_OUT: "TRANSFER_OUT",
  RETURN_IN: "RETURN_IN",
  WASTAGE: "WASTAGE"
});

export const INBOUND_MOVEMENT_TYPES = new Set([
  MOVEMENT_TYPES.STOCK_IN,
  MOVEMENT_TYPES.ADJUSTMENT_IN,
  MOVEMENT_TYPES.TRANSFER_IN,
  MOVEMENT_TYPES.RETURN_IN
]);

export const OUTBOUND_MOVEMENT_TYPES = new Set([
  MOVEMENT_TYPES.STOCK_OUT,
  MOVEMENT_TYPES.ADJUSTMENT_OUT,
  MOVEMENT_TYPES.TRANSFER_OUT,
  MOVEMENT_TYPES.WASTAGE
]);

const REVERSE_MOVEMENT_TYPE_MAP = Object.freeze({
  [MOVEMENT_TYPES.STOCK_IN]: MOVEMENT_TYPES.ADJUSTMENT_OUT,
  [MOVEMENT_TYPES.ADJUSTMENT_IN]: MOVEMENT_TYPES.ADJUSTMENT_OUT,
  [MOVEMENT_TYPES.TRANSFER_IN]: MOVEMENT_TYPES.TRANSFER_OUT,
  [MOVEMENT_TYPES.RETURN_IN]: MOVEMENT_TYPES.ADJUSTMENT_OUT,
  [MOVEMENT_TYPES.STOCK_OUT]: MOVEMENT_TYPES.ADJUSTMENT_IN,
  [MOVEMENT_TYPES.ADJUSTMENT_OUT]: MOVEMENT_TYPES.ADJUSTMENT_IN,
  [MOVEMENT_TYPES.TRANSFER_OUT]: MOVEMENT_TYPES.TRANSFER_IN,
  [MOVEMENT_TYPES.WASTAGE]: MOVEMENT_TYPES.ADJUSTMENT_IN
});

export function createStockMovementService(repos) {
  async function recordMovement({
    inventoryItemId,
    movementType,
    quantity,
    sourceLocation = null,
    destinationLocation = null,
    reason,
    referenceType = "MANUAL",
    referenceId = null,
    createdBy,
    nextStatus = undefined,
    reconciledAt = null
  }) {
    if (!INBOUND_MOVEMENT_TYPES.has(movementType) && !OUTBOUND_MOVEMENT_TYPES.has(movementType)) {
      throw new ValidationError(`Unsupported movementType: ${movementType}`);
    }

    const numericQty = round2(quantity);
    if (!Number.isFinite(numericQty) || numericQty <= 0) {
      throw new ValidationError("Movement quantity must be greater than zero");
    }

    const cleanReason = String(reason || "").trim();
    if (cleanReason.length < 2) {
      throw new ValidationError("Movement reason must be at least 2 characters");
    }

    if (!createdBy) {
      throw new ValidationError("createdBy is required for stock movements");
    }

    return repos.transactionManager.runInTransaction(async () => {
      const item = await repos.inventory.findById(inventoryItemId);
      if (!item) {
        throw new NotFoundError("Inventory item not found");
      }

      const quantityBefore = round2(item.quantity);
      const isInbound = INBOUND_MOVEMENT_TYPES.has(movementType);
      const signedDelta = isInbound ? numericQty : -numericQty;
      const quantityAfter = round2(quantityBefore + signedDelta);

      if (quantityAfter < 0) {
        throw new ValidationError("Stock movement cannot reduce quantity below zero");
      }

      const resolvedSource = isInbound
        ? (sourceLocation || null)
        : (sourceLocation || item.location);
      const resolvedDest = isInbound
        ? (destinationLocation || item.location)
        : (destinationLocation || null);

      const movement = await repos.stockMovements.create({
        inventoryItemId: item.id,
        movementType,
        quantity: numericQty,
        quantityBefore,
        quantityAfter,
        sourceLocation: resolvedSource,
        destinationLocation: resolvedDest,
        reason: cleanReason,
        referenceType,
        referenceId,
        createdBy
      });

      const updatedItem = await repos.inventory.setQuantityAndStatus(item.id, {
        quantity: quantityAfter,
        status: nextStatus,
        reconciledAt,
        expectedQuantity: quantityBefore,
        expectedVersion: item.version
      });

      return { item: updatedItem, movement };
    });
  }

  async function adjustStock({
    inventoryItemId,
    quantityDelta = undefined,
    newQuantity = undefined,
    movementType = undefined,
    sourceLocation = null,
    destinationLocation = null,
    reason,
    referenceType = "MANUAL",
    referenceId = null,
    createdBy
  }) {
    return repos.transactionManager.runInTransaction(async () => {
      const item = await repos.inventory.findById(inventoryItemId);
      if (!item) {
        throw new NotFoundError("Inventory item not found");
      }

      const currentQty = round2(item.quantity);
      let delta;
      if (quantityDelta !== undefined && quantityDelta !== null) {
        delta = round2(quantityDelta);
      } else if (newQuantity !== undefined && newQuantity !== null) {
        delta = round2(Number(newQuantity) - currentQty);
      } else {
        throw new ValidationError("Either quantityDelta, newQuantity, or movementType with quantity is required");
      }

      if (!Number.isFinite(delta) || delta === 0) {
        throw new ValidationError("Adjustment quantity change must be non-zero");
      }

      let resolvedType = movementType;
      if (!resolvedType) {
        resolvedType = delta > 0 ? MOVEMENT_TYPES.ADJUSTMENT_IN : MOVEMENT_TYPES.ADJUSTMENT_OUT;
      } else {
        if (delta > 0 && !INBOUND_MOVEMENT_TYPES.has(resolvedType)) {
          throw new ValidationError(`Movement type ${resolvedType} requires a negative or outbound quantity change`);
        }
        if (delta < 0 && !OUTBOUND_MOVEMENT_TYPES.has(resolvedType)) {
          throw new ValidationError(`Movement type ${resolvedType} requires a positive or inbound quantity change`);
        }
      }

      return recordMovement({
        inventoryItemId: item.id,
        movementType: resolvedType,
        quantity: Math.abs(delta),
        sourceLocation,
        destinationLocation,
        reason,
        referenceType,
        referenceId,
        createdBy
      });
    });
  }

  async function transferStock({
    sourceItemId,
    destinationLocation = null,
    destinationItemId = null,
    quantity,
    reason,
    referenceId = null,
    createdBy,
    assertDestinationAccess = null
  }) {
    const numericQty = round2(quantity);
    if (!Number.isFinite(numericQty) || numericQty <= 0) {
      throw new ValidationError("Transfer quantity must be greater than zero");
    }

    const cleanReason = String(reason || "").trim();
    if (cleanReason.length < 2) {
      throw new ValidationError("Transfer reason must be at least 2 characters");
    }

    if (!createdBy) {
      throw new ValidationError("createdBy is required for stock transfers");
    }

    return repos.transactionManager.runInTransaction(async () => {
      const sourceItem = await repos.inventory.findById(sourceItemId);
      if (!sourceItem) {
        throw new NotFoundError("Source inventory item not found");
      }

      let destItem = null;
      if (destinationItemId) {
        if (destinationItemId === sourceItem.id) {
          throw new ValidationError("Destination item must be different from source item");
        }
        destItem = await repos.inventory.findById(destinationItemId);
        if (!destItem) {
          throw new NotFoundError(`Destination inventory item not found: ${destinationItemId}`);
        }
        if (assertDestinationAccess) {
          await assertDestinationAccess(destItem);
        }
        if (destItem.category !== sourceItem.category) {
          throw new ValidationError("Stock transfer destination item must belong to the same category");
        }
        if (destItem.unit !== sourceItem.unit) {
          throw new ValidationError(`Stock transfer unit mismatch (${sourceItem.unit} vs ${destItem.unit})`);
        }
      }

      const resolvedDestLocation = String(destinationLocation || destItem?.location || "").trim();
      if (!resolvedDestLocation) {
        throw new ValidationError("destinationLocation is required for stock transfer");
      }

      if (!destItem && resolvedDestLocation.toLowerCase() === String(sourceItem.location || "").trim().toLowerCase()) {
        throw new ValidationError("Destination location must differ from source location");
      }

      if (!destItem) {
        const candidates = await repos.inventory.search({ category: sourceItem.category });
        destItem =
          candidates.find(
            (c) =>
              c.id !== sourceItem.id &&
              String(c.location || "").trim().toLowerCase() === resolvedDestLocation.toLowerCase() &&
              String(c.description || "").trim().toLowerCase() === String(sourceItem.description || "").trim().toLowerCase() &&
              c.subcategory === sourceItem.subcategory &&
              c.unit === sourceItem.unit &&
              (c.packDimension || null) === (sourceItem.packDimension || null)
          ) || null;
      }

      if (!destItem) {
        const destId = `ITM-${randomUUID().slice(0, 8).toUpperCase()}`;
        destItem = await repos.inventory.create({
          id: destId,
          description: sourceItem.description,
          category: sourceItem.category,
          subcategory: sourceItem.subcategory,
          quantity: 0,
          unit: sourceItem.unit,
          location: resolvedDestLocation,
          packDimension: sourceItem.packDimension || null,
          status: sourceItem.status,
          image: sourceItem.image || null,
          notes: sourceItem.notes || null,
          enteredAt: new Date().toISOString().slice(0, 10),
          createdBy
        });
      }

      const transferId = referenceId || `TRF-${randomUUID().slice(0, 8).toUpperCase()}`;

      const outbound = await recordMovement({
        inventoryItemId: sourceItem.id,
        movementType: MOVEMENT_TYPES.TRANSFER_OUT,
        quantity: numericQty,
        sourceLocation: sourceItem.location,
        destinationLocation: resolvedDestLocation,
        reason: cleanReason,
        referenceType: "STOCK_TRANSFER",
        referenceId: transferId,
        createdBy
      });

      const inbound = await recordMovement({
        inventoryItemId: destItem.id,
        movementType: MOVEMENT_TYPES.TRANSFER_IN,
        quantity: numericQty,
        sourceLocation: sourceItem.location,
        destinationLocation: resolvedDestLocation,
        reason: cleanReason,
        referenceType: "STOCK_TRANSFER",
        referenceId: transferId,
        createdBy
      });

      return {
        transferId,
        sourceItem: outbound.item,
        destinationItem: inbound.item,
        outboundMovement: outbound.movement,
        inboundMovement: inbound.movement
      };
    });
  }

  async function reverseMovement(movementId, { reason = null, createdBy } = {}) {
    return repos.transactionManager.runInTransaction(async () => {
      const original = await repos.stockMovements.findById(movementId);
      if (!original) {
        throw new NotFoundError("Stock movement not found");
      }

      const inverseType = REVERSE_MOVEMENT_TYPE_MAP[original.movementType];
      if (!inverseType) {
        throw new ValidationError(`Cannot reverse movement type ${original.movementType}`);
      }

      return recordMovement({
        inventoryItemId: original.inventoryItemId,
        movementType: inverseType,
        quantity: original.quantity,
        sourceLocation: original.destinationLocation,
        destinationLocation: original.sourceLocation,
        reason: String(reason || "").trim() || `Reversal of ${original.movementType} (${original.id})`,
        referenceType: "MOVEMENT_REVERSAL",
        referenceId: original.id,
        createdBy
      });
    });
  }

  async function getMovementById(movementId) {
    return repos.stockMovements.findById(movementId);
  }

  async function listMovements(inventoryItemId) {
    return repos.stockMovements.listByItemId(inventoryItemId);
  }

  return {
    recordMovement,
    adjustStock,
    transferStock,
    reverseMovement,
    getMovementById,
    listMovements
  };
}
