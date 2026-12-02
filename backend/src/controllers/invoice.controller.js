const prisma = require("../lib/prisma");
const shape = require("../lib/shape");
const { catchAsyncError } = require("../middlewares/catchAsync.middleware");
const ErrorHandler = require("../helper/error.helper");

async function assertShopAccess(shopId, userId) {
  const shop = await prisma.shop.findUnique({ where: { id: shopId } });
  if (!shop) throw new ErrorHandler("Shop not found!", 404);
  if (shop.ownerId === userId) return shop;
  const member = await prisma.shopMember.findFirst({ where: { shopId, userId, status: "active" } });
  if (!member) throw new ErrorHandler("Access denied to this shop!", 403);
  return shop;
}

async function maxInvoicesPerMonth(ownerId) {
  const sub = await prisma.userSubscription.findFirst({ where: { userId: ownerId, status: "active" }, include: { plan: true } });
  return sub?.plan ? sub.plan.maxInvoicesPerMonth : 20;
}

async function generateInvoiceNumber() {
  const now = new Date();
  const prefix = `IN-${String(now.getMonth() + 1).padStart(2, "0")}${String(now.getFullYear()).slice(-2)}-`;
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  for (;;) {
    let s = "";
    for (let i = 0; i < 4; i++) s += chars.charAt(Math.floor(Math.random() * chars.length));
    if (!(await prisma.invoice.findUnique({ where: { invoiceNumber: prefix + s } }))) return prefix + s;
  }
}

// Same formula as the web/app screens: a delivery charge already paid is not due again; never below 0.
const totals = (items, discountType, discount, tax, deliveryCharge, advanceAmount, isDeliveryPaid) => {
  const subtotal = items.reduce((sum, i) => sum + i.unitPrice * i.quantity, 0);
  const discountAmount = discountType === "percentage" ? (subtotal * discount) / 100 : discount;
  const delivery = isDeliveryPaid ? 0 : Number(deliveryCharge || 0);
  const grandTotal = Math.max(0, subtotal - discountAmount + tax + delivery - Number(advanceAmount || 0));
  return { subtotal, discountAmount, grandTotal };
};

/** Adds createdBy: {_id,name,email} (the old populate) to one or many invoices. */
async function present(invoices) {
  const list = Array.isArray(invoices) ? invoices : [invoices];
  const ids = [...new Set(list.map((i) => i.createdBy))];
  const users = await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, email: true } });
  const byId = Object.fromEntries(users.map((u) => [u.id, u]));
  const out = list.map((i) => shape.ser({ ...i, createdBy: byId[i.createdBy] || i.createdBy }));
  return Array.isArray(invoices) ? out : out[0];
}

const itemRows = (items) => items.map((i) => ({ name: i.name, quantity: i.quantity, unitPrice: i.unitPrice, total: i.unitPrice * i.quantity }));

exports.createInvoice = catchAsyncError(async (req, res, next) => {
  const { shopId } = req.params;
  const userId = req.user.id;
  const shop = await assertShopAccess(shopId, userId);

  const limit = await maxInvoicesPerMonth(shop.ownerId);
  if (limit !== -1) {
    const start = new Date();
    start.setDate(1);
    start.setHours(0, 0, 0, 0);
    const count = await prisma.invoice.count({ where: { shopId, createdAt: { gte: start }, is_deleted: false } });
    if (count >= limit) return next(new ErrorHandler(`Monthly invoice limit reached (${limit}). Upgrade your plan.`, 403));
  }

  const {
    customerName, customerPhone, customerEmail, customerAddress, items,
    discountType = "flat", discount = 0, tax = 0, advanceAmount = 0, deliveryCharge = 0,
    isDeliveryPaid = false, notes = "", status = "issued", date,
  } = req.body;
  const { subtotal, discountAmount, grandTotal } = totals(items, discountType, discount, tax, deliveryCharge, advanceAmount, isDeliveryPaid);

  let customerId = null;
  if (customerPhone || customerName) {
    const where = customerPhone ? { shopId, phone: customerPhone } : { shopId, name: customerName };
    const fields = { ownerId: shop.ownerId, createdBy: userId, name: customerName || "", phone: customerPhone || "", email: customerEmail || "", address: customerAddress || "" };
    const existing = await prisma.customer.findFirst({ where });
    const customer = existing
      ? await prisma.customer.update({ where: { id: existing.id }, data: { ...fields, totalInvoices: { increment: 1 }, totalSpent: { increment: grandTotal } } })
      : await prisma.customer.create({ data: { shopId, ...fields, totalInvoices: 1, totalSpent: grandTotal } });
    customerId = customer.id;
  }

  const when = date ? new Date(date) : undefined;
  const invoice = await prisma.invoice.create({
    data: {
      shopId, ownerId: shop.ownerId, createdBy: userId, invoiceNumber: await generateInvoiceNumber(), customerId,
      customerName: customerName || "", customerPhone: customerPhone || "", customerEmail: customerEmail || "", customerAddress: customerAddress || "",
      items: { create: itemRows(items) },
      subtotal, discountType, discount, discountAmount, tax, advanceAmount, deliveryCharge, isDeliveryPaid, grandTotal, notes, status,
      ...(when && { createdAt: when, invoiceDate: when }),
    },
    include: { items: true },
  });
  return res.status(201).json({ success: true, invoice: shape.ser(invoice), message: "Invoice created successfully!" });
});

exports.listInvoices = catchAsyncError(async (req, res) => {
  const { shopId } = req.params;
  await assertShopAccess(shopId, req.user.id);
  const { page = 1, limit = 20, status, dateFrom, dateTo, search } = req.query;

  const where = { shopId, is_deleted: false };
  if (status) where.status = status;
  if (dateFrom || dateTo) {
    where.invoiceDate = {};
    if (dateFrom) where.invoiceDate.gte = new Date(new Date(dateFrom).setHours(0, 0, 0, 0));
    if (dateTo) where.invoiceDate.lte = new Date(new Date(dateTo).setHours(23, 59, 59, 999));
  }
  if (search) {
    const c = { contains: search, mode: "insensitive" };
    where.OR = [{ customerName: c }, { invoiceNumber: c }, { customerPhone: c }];
  }
  const [invoices, total] = await Promise.all([
    prisma.invoice.findMany({ where, orderBy: { createdAt: "desc" }, skip: (Number(page) - 1) * Number(limit), take: Number(limit), include: { items: true } }),
    prisma.invoice.count({ where }),
  ]);
  return res.status(200).json({ success: true, invoices: await present(invoices), total, page: Number(page) });
});

exports.getInvoice = catchAsyncError(async (req, res, next) => {
  const { shopId, invoiceId } = req.params;
  await assertShopAccess(shopId, req.user.id);
  const invoice = await prisma.invoice.findFirst({ where: { id: invoiceId, shopId, is_deleted: false }, include: { items: true } });
  if (!invoice) return next(new ErrorHandler("Invoice not found!", 404));
  return res.status(200).json({ success: true, invoice: await present(invoice) });
});

exports.updateInvoice = catchAsyncError(async (req, res, next) => {
  const { shopId, invoiceId } = req.params;
  await assertShopAccess(shopId, req.user.id);
  const inv = await prisma.invoice.findFirst({ where: { id: invoiceId, shopId, is_deleted: false }, include: { items: true } });
  if (!inv) return next(new ErrorHandler("Invoice not found!", 404));

  const b = req.body;
  const pick = (k) => (b[k] !== undefined ? b[k] : inv[k]);
  const items = b.items ? itemRows(b.items) : inv.items;
  const { subtotal, discountAmount, grandTotal } = totals(
    items.map((i) => ({ unitPrice: i.unitPrice, quantity: i.quantity })),
    pick("discountType"), pick("discount"), pick("tax") || 0, pick("deliveryCharge"), pick("advanceAmount"), pick("isDeliveryPaid")
  );
  const data = { subtotal, discountAmount, grandTotal };
  ["customerName", "customerPhone", "customerEmail", "customerAddress", "notes", "status", "discountType", "discount", "tax", "advanceAmount", "deliveryCharge", "isDeliveryPaid"].forEach((k) => b[k] !== undefined && (data[k] = b[k]));
  if (b.date !== undefined) {
    data.createdAt = new Date(b.date);
    data.invoiceDate = new Date(b.date);
  }
  if (b.items) data.items = { deleteMany: {}, create: items };

  const updated = await prisma.invoice.update({ where: { id: inv.id }, data, include: { items: true } });
  return res.status(200).json({ success: true, invoice: await present(updated), message: "Invoice updated successfully!" });
});

exports.updateInvoiceStatus = catchAsyncError(async (req, res, next) => {
  const { shopId, invoiceId } = req.params;
  await assertShopAccess(shopId, req.user.id);
  const inv = await prisma.invoice.findFirst({ where: { id: invoiceId, shopId, is_deleted: false } });
  if (!inv) return next(new ErrorHandler("Invoice not found!", 404));
  const { status } = req.body;
  if (!["draft", "issued", "paid", "void", "printed"].includes(status)) return next(new ErrorHandler("Invalid status!", 400));
  const updated = await prisma.invoice.update({ where: { id: inv.id }, data: { status }, include: { items: true } });
  return res.status(200).json({ success: true, invoice: await present(updated), message: `Invoice marked as ${status}.` });
});

exports.deleteInvoice = catchAsyncError(async (req, res, next) => {
  const { shopId, invoiceId } = req.params;
  const shop = await assertShopAccess(shopId, req.user.id);
  if (shop.ownerId !== req.user.id) return next(new ErrorHandler("Only the shop owner can delete invoices!", 403));
  const r = await prisma.invoice.updateMany({ where: { id: invoiceId, shopId }, data: { is_deleted: true } });
  if (!r.count) return next(new ErrorHandler("Invoice not found!", 404));
  return res.status(200).json({ success: true, message: "Invoice deleted!" });
});

exports.invoiceStats = catchAsyncError(async (req, res) => {
  const { shopId } = req.params;
  await assertShopAccess(shopId, req.user.id);
  const base = { shopId, is_deleted: false };
  const [total, paid, issued, draft, revenue] = await Promise.all([
    prisma.invoice.count({ where: base }),
    prisma.invoice.count({ where: { ...base, status: "paid" } }),
    prisma.invoice.count({ where: { ...base, status: "issued" } }),
    prisma.invoice.count({ where: { ...base, status: "draft" } }),
    prisma.invoice.aggregate({ where: { ...base, status: "paid" }, _sum: { grandTotal: true } }),
  ]);
  return res.status(200).json({ success: true, stats: { total, paid, issued, draft, revenue: revenue._sum.grandTotal || 0 } });
});
