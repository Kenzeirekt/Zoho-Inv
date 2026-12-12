import { randomUUID } from "node:crypto";
import { canAccessCategory } from "../auth.js";
import { round2 } from "../database.js";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "../errors.js";
import { MOVEMENT_TYPES } from "./stockMovementService.js";

function computePaymentSummary(totalAmount, payments) {
  const totalPaid = round2(payments.reduce((sum, entry) => sum + Number(entry.amount || 0), 0));
  const outstandingBalance = round2(Math.max(0, totalAmount - totalPaid));
  return { totalPaid, outstandingBalance };
}

export function createPurchasingService(repos, supplierService, stockMovementService) {
  function assertUserCanAccessInvoiceLines(user, lines) {
    if (user.role === "manager") return;
    for (const line of lines) {
      const item = repos.inventory.findById(line.inventoryItemId);
      if (item && !canAccessCategory(user, item.category)) {
        throw new ForbiddenError(`Access denied for item '${item.id}' in category '${item.category}'`);
      }
    }
  }

  function normalizeAndValidateLines(rawLines, user) {
    if (!Array.isArray(rawLines) || rawLines.length === 0) {
      throw new ValidationError("At least one purchase invoice line is required");
    }

    const normalized = [];
    for (const raw of rawLines) {
      const item = repos.inventory.findById(raw.inventoryItemId);
      if (!item) {
        throw new NotFoundError(`Inventory item not found: ${raw.inventoryItemId}`);
      }
      if (!canAccessCategory(user, item.category)) {
        throw new ForbiddenError(`Access denied for category '${item.category}'`);
      }

      const invoicedQuantity = round2(raw.invoicedQuantity);
      const unitPrice = round2(raw.unitPrice ?? 0);
      const discount = round2(raw.discount ?? 0);
      const taxAmount = round2(raw.taxAmount ?? 0);
      const expectedLineTotal = round2(invoicedQuantity * unitPrice - discount + taxAmount);
      if (expectedLineTotal < 0) {
        throw new ValidationError(`Line discount exceeds gross amount for item ${item.id}`);
      }

      if (raw.lineTotal !== undefined && raw.lineTotal !== null) {
        const providedTotal = round2(raw.lineTotal);
        if (Math.abs(providedTotal - expectedLineTotal) > 0.01) {
          throw new ValidationError(
            `Line total (${providedTotal}) does not match computed line total (${expectedLineTotal}) for item ${item.id}`
          );
        }
      }

      const receivedQuantity =
        raw.receivedQuantity !== undefined && raw.receivedQuantity !== null
          ? round2(raw.receivedQuantity)
          : null;

      let verificationStatus = raw.verificationStatus;
      if (!verificationStatus) {
        if (receivedQuantity === null) {
          verificationStatus = "pending";
        } else if (Math.abs(receivedQuantity - invoicedQuantity) <= 0.0001) {
          verificationStatus = "verified";
        } else {
          verificationStatus = "discrepancy";
        }
      }

      normalized.push({
        id: raw.id || `LINE-${randomUUID().slice(0, 8).toUpperCase()}`,
        inventoryItemId: item.id,
        item,
        description: String(raw.description || item.description).trim(),
        invoicedQuantity,
        unit: String(raw.unit || item.unit).trim(),
        unitPrice,
        discount,
        taxAmount,
        lineTotal: expectedLineTotal,
        receivedQuantity,
        verificationStatus,
        receiveIntoStock: Boolean(raw.receiveIntoStock)
      });
    }

    return normalized;
  }

  function computeHeaderTotalsAndStatus(payload, normalizedLines, payments) {
    const linesSubtotal = round2(normalizedLines.reduce((sum, line) => sum + line.lineTotal, 0));
    const subtotal = payload.subtotal !== undefined ? round2(payload.subtotal) : linesSubtotal;
    const discount = round2(payload.discount ?? 0);
    const taxAmount = round2(payload.taxAmount ?? 0);
    const otherCharges = round2(payload.otherCharges ?? 0);
    const totalAmount = round2(subtotal - discount + taxAmount + otherCharges);

    if (totalAmount < 0) {
      throw new ValidationError("Discount cannot exceed invoice charges (total amount cannot be negative)");
    }

    if (payload.totalAmount !== undefined && Math.abs(round2(payload.totalAmount) - totalAmount) > 0.01) {
      throw new ValidationError(
        `Invoice totalAmount (${round2(payload.totalAmount)}) does not match computed total (${totalAmount})`
      );
    }

    const { totalPaid, outstandingBalance } = computePaymentSummary(totalAmount, payments);
    if (totalPaid - totalAmount > 0.01) {
      throw new ValidationError(
        `Total payments (${totalPaid}) cannot exceed invoice totalAmount (${totalAmount})`
      );
    }

    let status = payload.status;
    if (!status) {
      if (totalAmount > 0 && Math.abs(totalPaid - totalAmount) <= 0.01) {
        status = "paid";
      } else if (totalPaid > 0) {
        status = "partially_paid";
      } else {
        status = "pending";
      }
    }

    if (status === "reconciled") {
      if (totalAmount > 0 && payments.length === 0) {
        throw new ValidationError("At least one payment entry is required to mark invoice as reconciled");
      }
      if (Math.abs(totalPaid - totalAmount) > 0.01) {
        throw new ValidationError(
          `Cannot mark invoice as reconciled until total paid (${totalPaid}) equals total invoice amount (${totalAmount})`
        );
      }
    }

    if (status === "paid" && totalAmount > 0 && Math.abs(totalPaid - totalAmount) > 0.01) {
      throw new ValidationError(
        `Cannot mark invoice as paid until total paid (${totalPaid}) equals total invoice amount (${totalAmount})`
      );
    }

    return {
      subtotal,
      discount,
      taxAmount,
      otherCharges,
      totalAmount,
      totalPaid,
      outstandingBalance,
      status
    };
  }

  function listInvoices({ supplierId = null, status = null, search = "" } = {}, user) {
    const invoices = repos.purchaseInvoices.list({ supplierId, status, search });
    if (user.role === "manager") {
      return invoices.map((inv) => {
        const lines = repos.purchaseInvoices.listLinesByInvoiceId(inv.id);
        const payments = repos.purchaseInvoices.listPaymentsByInvoiceId(inv.id);
        const { totalPaid, outstandingBalance } = computePaymentSummary(inv.totalAmount, payments);
        return { ...inv, lineCount: lines.length, totalPaid, outstandingBalance };
      });
    }

    return invoices
      .map((inv) => {
        const lines = repos.purchaseInvoices.listLinesByInvoiceId(inv.id);
        const allowed = lines.every((line) => {
          const item = repos.inventory.findById(line.inventoryItemId);
          return item && canAccessCategory(user, item.category);
        });
        if (!allowed) return null;
        const payments = repos.purchaseInvoices.listPaymentsByInvoiceId(inv.id);
        const { totalPaid, outstandingBalance } = computePaymentSummary(inv.totalAmount, payments);
        return { ...inv, lineCount: lines.length, totalPaid, outstandingBalance };
      })
      .filter(Boolean);
  }

  function getInvoiceDetail(invoiceId, user) {
    const invoice = repos.purchaseInvoices.findById(invoiceId);
    if (!invoice) {
      throw new NotFoundError("Purchase invoice not found");
    }

    const lines = repos.purchaseInvoices.listLinesByInvoiceId(invoice.id);
    assertUserCanAccessInvoiceLines(user, lines);

    const supplier = repos.suppliers.findById(invoice.supplierId);
    const payments = repos.purchaseInvoices.listPaymentsByInvoiceId(invoice.id);
    const { totalPaid, outstandingBalance } = computePaymentSummary(invoice.totalAmount, payments);

    return {
      invoice,
      supplier,
      lines,
      payments,
      totalPaid,
      outstandingBalance
    };
  }

  function createInvoice(payload, user) {
    return repos.transactionManager.runInTransaction(() => {
      const supplier = supplierService.resolveOrCreateSupplier({
        supplierId: payload.supplierId,
        supplierName: payload.supplier
      });

      const normalizedLines = normalizeAndValidateLines(payload.lines, user);
      const payments = payload.payments || [];
      const totals = computeHeaderTotalsAndStatus(payload, normalizedLines, payments);

      const invoiceId = `INV-${randomUUID().slice(0, 8).toUpperCase()}`;
      const invoice = repos.purchaseInvoices.create({
        id: invoiceId,
        invoiceNumber: payload.invoiceNumber,
        invoiceDate: payload.invoiceDate,
        supplierId: supplier.id,
        purchaseMethod: payload.purchaseMethod,
        subtotal: totals.subtotal,
        discount: totals.discount,
        taxAmount: totals.taxAmount,
        otherCharges: totals.otherCharges,
        totalAmount: totals.totalAmount,
        status: totals.status,
        notes: payload.notes || null,
        createdBy: user.id
      });

      const lines = repos.purchaseInvoices.insertLines(invoiceId, normalizedLines);
      const savedPayments = repos.purchaseInvoices.replacePayments(invoiceId, payments, user.id);

      // Optional stock intake when invoice lines carry receiveIntoStock flag
      for (const line of normalizedLines) {
        if (payload.receiveIntoStock || line.receiveIntoStock) {
          const qtyToReceive = line.receivedQuantity ?? line.invoicedQuantity;
          if (qtyToReceive > 0) {
            stockMovementService.recordMovement({
              inventoryItemId: line.inventoryItemId,
              movementType: MOVEMENT_TYPES.STOCK_IN,
              quantity: qtyToReceive,
              destinationLocation: line.item.location,
              reason: `Stock receipt from invoice ${payload.invoiceNumber}`,
              referenceType: "PURCHASE_INVOICE",
              referenceId: invoiceId,
              createdBy: user.id
            });
          }
        }
      }

      return {
        invoice,
        supplier,
        lines,
        payments: savedPayments,
        totalPaid: totals.totalPaid,
        outstandingBalance: totals.outstandingBalance
      };
    });
  }

  function updateInvoice(invoiceId, payload, user) {
    return repos.transactionManager.runInTransaction(() => {
      const existing = repos.purchaseInvoices.findById(invoiceId);
      if (!existing) {
        throw new NotFoundError("Purchase invoice not found");
      }

      const existingLines = repos.purchaseInvoices.listLinesByInvoiceId(invoiceId);
      assertUserCanAccessInvoiceLines(user, existingLines);

      const supplier =
        payload.supplierId || payload.supplier
          ? supplierService.resolveOrCreateSupplier({
              supplierId: payload.supplierId,
              supplierName: payload.supplier
            })
          : repos.suppliers.findById(existing.supplierId);

      const normalizedLines = payload.lines
        ? normalizeAndValidateLines(payload.lines, user)
        : existingLines.map((l) => ({
            ...l,
            item: repos.inventory.findById(l.inventoryItemId)
          }));

      const nextPayments =
        payload.payments !== undefined
          ? payload.payments
          : repos.purchaseInvoices.listPaymentsByInvoiceId(invoiceId);

      const totals = computeHeaderTotalsAndStatus(
        {
          subtotal: payload.subtotal,
          discount: payload.discount ?? existing.discount,
          taxAmount: payload.taxAmount ?? existing.taxAmount,
          otherCharges: payload.otherCharges ?? existing.otherCharges,
          totalAmount: payload.totalAmount,
          status: payload.status
        },
        normalizedLines,
        nextPayments
      );

      const updatedInvoice = repos.purchaseInvoices.update(invoiceId, {
        invoiceNumber: payload.invoiceNumber ?? existing.invoiceNumber,
        invoiceDate: payload.invoiceDate ?? existing.invoiceDate,
        supplierId: supplier.id,
        purchaseMethod: payload.purchaseMethod ?? existing.purchaseMethod,
        subtotal: totals.subtotal,
        discount: totals.discount,
        taxAmount: totals.taxAmount,
        otherCharges: totals.otherCharges,
        totalAmount: totals.totalAmount,
        status: totals.status,
        notes: payload.notes !== undefined ? payload.notes : existing.notes
      });

      const savedLines = payload.lines
        ? repos.purchaseInvoices.replaceLines(invoiceId, normalizedLines)
        : existingLines;

      const savedPayments =
        payload.payments !== undefined
          ? repos.purchaseInvoices.replacePayments(invoiceId, nextPayments, user.id)
          : repos.purchaseInvoices.listPaymentsByInvoiceId(invoiceId);

      return {
        invoice: updatedInvoice,
        supplier,
        lines: savedLines,
        payments: savedPayments,
        totalPaid: totals.totalPaid,
        outstandingBalance: totals.outstandingBalance
      };
    });
  }

  function addPaymentToInvoice(invoiceId, paymentPayload, user) {
    return repos.transactionManager.runInTransaction(() => {
      const invoice = repos.purchaseInvoices.findById(invoiceId);
      if (!invoice) {
        throw new NotFoundError("Purchase invoice not found");
      }

      const lines = repos.purchaseInvoices.listLinesByInvoiceId(invoiceId);
      assertUserCanAccessInvoiceLines(user, lines);

      const existingPayments = repos.purchaseInvoices.listPaymentsByInvoiceId(invoiceId);
      const existingPaid = round2(existingPayments.reduce((sum, p) => sum + Number(p.amount || 0), 0));
      const newAmount = round2(paymentPayload.amount);
      const nextPaid = round2(existingPaid + newAmount);

      if (nextPaid - invoice.totalAmount > 0.01) {
        throw new ValidationError(
          `Payment (${newAmount}) would exceed invoice balance. Total paid (${nextPaid}) > total (${invoice.totalAmount})`
        );
      }

      const payment = repos.purchaseInvoices.addPayment({
        invoiceId: invoice.id,
        paymentDate: paymentPayload.paymentDate,
        paymentMethod: paymentPayload.paymentMethod,
        paymentSource: paymentPayload.paymentSource,
        amount: newAmount,
        transactionReference: paymentPayload.transactionReference || null,
        createdBy: user.id
      });

      let nextStatus = invoice.status;
      if (invoice.status !== "reconciled") {
        if (Math.abs(nextPaid - invoice.totalAmount) <= 0.01) {
          nextStatus = "paid";
        } else if (nextPaid > 0) {
          nextStatus = "partially_paid";
        }
      }

      const updatedInvoice =
        nextStatus !== invoice.status
          ? repos.purchaseInvoices.update(invoice.id, { status: nextStatus })
          : invoice;

      const allPayments = repos.purchaseInvoices.listPaymentsByInvoiceId(invoice.id);
      const summary = computePaymentSummary(updatedInvoice.totalAmount, allPayments);

      return {
        invoice: updatedInvoice,
        payment,
        payments: allPayments,
        totalPaid: summary.totalPaid,
        outstandingBalance: summary.outstandingBalance
      };
    });
  }

  function reconcileSingleItem(itemId, payload, user, { isUpdate = false } = {}) {
    return repos.transactionManager.runInTransaction(() => {
      const item = repos.inventory.findById(itemId);
      if (!item) {
        throw new NotFoundError("Item not found");
      }
      if (!canAccessCategory(user, item.category)) {
        throw new ForbiddenError("Access denied for this item's category");
      }

      const existingInvoice = repos.purchaseInvoices.findLatestByItemId(item.id);
      if (!isUpdate && existingInvoice) {
        throw new ConflictError("An invoice already exists for this item. Use PUT to update reconciliation.");
      }
      if (isUpdate && !existingInvoice) {
        throw new NotFoundError("No existing invoice found for this item. Use POST to create one.");
      }

      const verifiedQty =
        payload.verifiedQuantity !== undefined && payload.verifiedQuantity !== null
          ? round2(payload.verifiedQuantity)
          : round2(item.quantity);

      let subtotal;
      let discount = round2(payload.discount ?? 0);
      let taxAmount = round2(payload.taxAmount ?? 0);
      let otherCharges = round2(payload.otherCharges ?? 0);
      const unitPrice =
        payload.unitPrice !== undefined && payload.unitPrice !== null
          ? round2(payload.unitPrice)
          : null;

      if (payload.subtotal !== undefined) {
        subtotal = round2(payload.subtotal);
      } else if (unitPrice !== null) {
        subtotal = round2(unitPrice * verifiedQty);
      } else if (payload.totalAmount !== undefined) {
        subtotal = round2(payload.totalAmount);
        discount = 0;
        taxAmount = 0;
        otherCharges = 0;
      } else {
        throw new ValidationError("Financial details required: provide subtotal, unitPrice, or totalAmount");
      }

      const computedTotal = round2(subtotal - discount + taxAmount + otherCharges);
      if (computedTotal < 0) {
        throw new ValidationError("Discount cannot exceed invoice charges (total amount cannot be negative)");
      }

      if (payload.totalAmount !== undefined && Math.abs(round2(payload.totalAmount) - computedTotal) > 0.01) {
        throw new ValidationError(
          `Invoice totalAmount (${round2(payload.totalAmount)}) does not match computed total (${computedTotal})`
        );
      }

      const { totalPaid, outstandingBalance } = computePaymentSummary(computedTotal, payload.payments);
      if (totalPaid - computedTotal > 0.01) {
        throw new ValidationError(
          `Total payments (${totalPaid}) cannot exceed invoice totalAmount (${computedTotal})`
        );
      }

      if (payload.status === "reconciled") {
        if (computedTotal > 0 && payload.payments.length === 0) {
          throw new ValidationError("At least one payment entry is required to mark reconciliation as reconciled");
        }
        if (Math.abs(totalPaid - computedTotal) > 0.01) {
          throw new ValidationError(
            `Cannot mark item as reconciled until total paid (${totalPaid}) equals total invoice amount (${computedTotal})`
          );
        }
      }

      const supplier = supplierService.resolveOrCreateSupplier({
        supplierId: payload.supplierId,
        supplierName: payload.supplier
      });

      const invoiceStatus =
        payload.status === "reconciled"
          ? "reconciled"
          : totalPaid > 0 && Math.abs(totalPaid - computedTotal) <= 0.01
            ? "paid"
            : totalPaid > 0
              ? "partially_paid"
              : "pending";

      const effectiveUnitPrice =
        unitPrice !== null
          ? unitPrice
          : verifiedQty > 0
            ? round2(subtotal / verifiedQty)
            : 0;

      const lineTotal = round2(Math.max(0, subtotal - discount + taxAmount));
      const lineVerificationStatus =
        payload.status === "reconciled"
          ? "verified"
          : Math.abs(verifiedQty - round2(item.quantity)) > 0.0001
            ? "discrepancy"
            : "pending";

      let invoiceId;
      if (!isUpdate) {
        invoiceId = `INV-${randomUUID().slice(0, 8).toUpperCase()}`;
        repos.purchaseInvoices.create({
          id: invoiceId,
          invoiceNumber: payload.invoiceNumber,
          invoiceDate: payload.invoiceDate,
          supplierId: supplier.id,
          purchaseMethod: payload.purchaseMethod,
          subtotal,
          discount,
          taxAmount,
          otherCharges,
          totalAmount: computedTotal,
          status: invoiceStatus,
          notes: payload.notes || null,
          createdBy: user.id
        });
        repos.purchaseInvoices.insertLines(invoiceId, [
          {
            inventoryItemId: item.id,
            description: item.description,
            invoicedQuantity: verifiedQty,
            unit: item.unit,
            unitPrice: effectiveUnitPrice,
            discount,
            taxAmount,
            lineTotal,
            receivedQuantity: verifiedQty,
            verificationStatus: lineVerificationStatus
          }
        ]);
      } else {
        invoiceId = existingInvoice.id;
        repos.purchaseInvoices.update(invoiceId, {
          invoiceNumber: payload.invoiceNumber,
          invoiceDate: payload.invoiceDate,
          supplierId: supplier.id,
          purchaseMethod: payload.purchaseMethod,
          subtotal,
          discount,
          taxAmount,
          otherCharges,
          totalAmount: computedTotal,
          status: invoiceStatus,
          notes: payload.notes || null
        });
        repos.purchaseInvoices.replaceLines(invoiceId, [
          {
            inventoryItemId: item.id,
            description: item.description,
            invoicedQuantity: verifiedQty,
            unit: item.unit,
            unitPrice: effectiveUnitPrice,
            discount,
            taxAmount,
            lineTotal,
            receivedQuantity: verifiedQty,
            verificationStatus: lineVerificationStatus
          }
        ]);
      }

      repos.purchaseInvoices.replacePayments(invoiceId, payload.payments, user.id);

      const qtyDelta = round2(verifiedQty - Number(item.quantity));
      if (Math.abs(qtyDelta) > 0.0001) {
        stockMovementService.recordMovement({
          inventoryItemId: item.id,
          movementType: qtyDelta > 0 ? MOVEMENT_TYPES.ADJUSTMENT_IN : MOVEMENT_TYPES.ADJUSTMENT_OUT,
          quantity: Math.abs(qtyDelta),
          reason: "reconciliation physical count adjustment",
          referenceType: "PURCHASE_INVOICE",
          referenceId: invoiceId,
          createdBy: user.id,
          nextStatus: payload.status
        });
      } else {
        repos.inventory.setQuantityAndStatus(item.id, {
          quantity: verifiedQty,
          status: payload.status
        });
      }

      return {
        itemId: item.id,
        invoiceId,
        supplierId: supplier.id,
        status: payload.status,
        subtotal,
        discount,
        taxAmount,
        otherCharges,
        totalAmount: computedTotal,
        totalPaid,
        outstandingBalance,
        verifiedQuantity: verifiedQty
      };
    });
  }

  return {
    listInvoices,
    getInvoiceDetail,
    createInvoice,
    updateInvoice,
    addPaymentToInvoice,
    reconcileSingleItem
  };
}
