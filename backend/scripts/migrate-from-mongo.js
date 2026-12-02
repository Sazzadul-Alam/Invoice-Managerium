// One-off: copies MongoDB Atlas -> PostgreSQL. Keeps the 24-char ObjectId hex as the row id, so ids
// already stored in clients stay valid. Safe to re-run (skipDuplicates). Orphan rows are skipped + counted.
// Usage: MONGODB_URL=... DATABASE_URL=... node scripts/migrate-from-mongo.js
require("dotenv").config();
const { MongoClient } = require("mongodb");
const prisma = require("../src/lib/prisma");

const s = (v) => (v == null ? null : String(v));
const d = (v) => (v ? new Date(v) : null);
const str = (v, def = "") => (v == null ? def : String(v));
const n = (v, def = 0) => (typeof v === "number" && isFinite(v) ? v : def);
let clamped = 0;
const int = (v, def = 0) => {
  const r = Math.round(n(v, def));
  if (Math.abs(r) <= 2147483647) return r;
  clamped++;
  return Math.sign(r) * 2147483647; // INT4 limit; only junk test values exceed it
};
const ts = (x) => ({ createdAt: d(x.createdAt) || new Date(), updatedAt: d(x.updatedAt) || d(x.createdAt) || new Date() });

(async () => {
  const mongo = await MongoClient.connect(process.env.MONGODB_URL);
  const db = mongo.db();
  const all = (c) => db.collection(c).find({}).toArray();
  const ids = {}; // collection -> Set of ids, to drop orphans
  const report = [];

  async function load(name, coll, model, map, fk = {}) {
    const docs = await all(coll);
    let rows = docs.map(map);
    const before = rows.length;
    for (const [col, set] of Object.entries(fk)) rows = rows.filter((r) => r[col] == null || ids[set].has(r[col]));
    ids[name] = new Set(rows.map((r) => r.id)); // only kept rows, so children of dropped orphans are dropped too
    const { count } = await prisma[model].createMany({ data: rows, skipDuplicates: true });
    report.push(`${name}: mongo=${before} inserted=${count} orphans=${before - rows.length}`);
  }

  await load("users", "users", "user", (x) => ({
    id: s(x._id), name: str(x.name), email: str(x.email), password: str(x.password), phone: s(x.phone), image: str(x.image),
    status: str(x.status, "active"), role: str(x.role, "owner"), provider: str(x.provider, "credentials"), isVerified: !!x.isVerified,
    bio: s(x.bio), businessName: s(x.businessName), contactNumber: s(x.contactNumber),
    addressLine1: s(x.address?.address_line1), addressLine2: s(x.address?.address_line2), city: s(x.address?.city), state: s(x.address?.state), postalCode: s(x.address?.postal_code), country: s(x.address?.country),
    facebook: s(x.socialLinks?.facebook), instagram: s(x.socialLinks?.instagram), twitter: s(x.socialLinks?.twitter), linkedin: s(x.socialLinks?.linkedin),
    refreshToken: s(x.refreshToken), emailVerifyToken: s(x.emailVerifyToken), emailVerifyExpire: d(x.emailVerifyExpire),
    resetPasswordToken: s(x.resetPasswordToken), resetPasswordExpire: d(x.resetPasswordExpire), ...ts(x),
  }));

  const seenSlug = new Set();
  await load("shops", "shops", "shop", (x) => {
    let slug = str(x.slug, String(x._id));
    if (seenSlug.has(slug)) slug += "-" + String(x._id).slice(-4);
    seenSlug.add(slug);
    return {
      id: s(x._id), ownerId: s(x.ownerId), name: str(x.name), slug, logo: str(x.logo), contactNumber: s(x.contactNumber),
      addressLine1: s(x.address?.address_line1), addressLine2: s(x.address?.address_line2), city: s(x.address?.city), state: s(x.address?.state), postalCode: s(x.address?.postal_code), country: s(x.address?.country),
      facebook: s(x.socialLinks?.facebook), instagram: s(x.socialLinks?.instagram),
      headerText: s(x.receiptConfig?.headerText), footerText: str(x.receiptConfig?.footerText, "Thank you for your purchase!"),
      showLogo: x.receiptConfig?.showLogo !== false, accentColor: str(x.receiptConfig?.accentColor, "#005C72"), status: str(x.status, "active"), ...ts(x),
    };
  }, { ownerId: "users" });

  await load("shopMembers", "shop_members", "shopMember", (x) => ({
    id: s(x._id), shopId: s(x.shopId), userId: s(x.userId), role: str(x.role, "moderator"),
    canCreateProduct: x.permissions?.canCreateProduct !== false, canCreateInvoice: x.permissions?.canCreateInvoice !== false,
    canViewReports: !!x.permissions?.canViewReports, canManageOrders: x.permissions?.canManageOrders !== false,
    invitedBy: s(x.invitedBy), status: str(x.status, "active"), ...ts(x),
  }), { shopId: "shops", userId: "users" });

  await load("plans", "subscription_plans", "subscriptionPlan", (x) => ({
    id: s(x._id), name: str(x.name), slug: str(x.slug), description: str(x.description), price: n(x.price),
    maxShops: n(x.maxShops, 1), maxModeratorsPerShop: n(x.maxModeratorsPerShop), maxProductsPerShop: n(x.maxProductsPerShop, 10), maxInvoicesPerMonth: n(x.maxInvoicesPerMonth, 20),
    featReceiptCustom: !!x.features?.receiptCustomization, featExportPdf: !!x.features?.exportPdf, featAnalytics: !!x.features?.analytics,
    isActive: x.isActive !== false, sortOrder: n(x.sortOrder), deactivatedAt: d(x.deactivatedAt), ...ts(x),
  }));

  await load("cycles", "billing_cycles", "billingCycle", (x) => ({
    id: s(x._id), name: str(x.name), durationInMonths: n(x.durationInMonths, 1), discountAmount: n(x.discountAmount),
    isActive: x.isActive !== false, sortOrder: n(x.sortOrder), deactivatedAt: d(x.deactivatedAt), ...ts(x),
  }));

  await load("subscriptions", "user_subscriptions", "userSubscription", (x) => ({
    id: s(x._id), userId: s(x.userId), planId: s(x.planId), billingCycleId: s(x.billingCycleId), status: str(x.status, "pending"),
    paymentMethod: str(x.paymentMethod), paymentReference: str(x.paymentReference), paymentAmount: n(x.paymentAmount),
    startDate: d(x.startDate), endDate: d(x.endDate), approvedBy: s(x.approvedBy), approvedAt: d(x.approvedAt), rejectionReason: str(x.rejectionReason), ...ts(x),
  }), { userId: "users", planId: "plans", billingCycleId: "cycles" });

  await load("brands", "brands", "brand", (x) => ({ id: s(x._id), name: str(x.name), image: str(x.image), status: str(x.status, "active"), ...ts(x) }));
  await load("attributes", "varientattributes", "varientAttribute", (x) => ({ id: s(x._id), name: str(x.name), value: str(x.value), ...ts(x) }));

  // categories reference themselves: insert without parent, then set parents.
  const cats = await all("categories");
  ids.categories = new Set(cats.map((x) => String(x._id)));
  const slugs = new Set();
  const cr = await prisma.category.createMany({
    skipDuplicates: true,
    data: cats.map((x) => {
      let slug = str(x.slug, String(x._id));
      if (slugs.has(slug)) slug += "-" + String(x._id).slice(-4);
      slugs.add(slug);
      return { id: s(x._id), name: str(x.name), slug, image: str(x.image), status: str(x.status, "active"), ...ts(x) };
    }),
  });
  for (const x of cats) if (x.parentId && ids.categories.has(String(x.parentId))) await prisma.category.update({ where: { id: String(x._id) }, data: { parentId: String(x.parentId) } });
  report.push(`categories: mongo=${cats.length} inserted=${cr.count}`);

  // product slug is unique per shop
  const pslug = new Set();
  await load("products", "products", "product", (x) => {
    const base = str(x.slug, String(x._id));
    let slug = base;
    for (let i = 2; pslug.has(`${x.shopId}|${slug}`); i++) slug = `${base}-${i}`;
    pslug.add(`${x.shopId}|${slug}`);
    return {
      id: s(x._id), name: str(x.name), shopId: s(x.shopId), slug, varientId: s(x.varientId), brandId: s(x.brandId), description: str(x.description),
      price: n(x.price), previousPrice: x.previousPrice ?? null, extraPrice: x.extraPrice ?? null, buyingPrice: x.buyingPrice ?? null,
      stock: int(x.stock), sold: int(x.sold), rating: n(x.rating), location: str(x.location, "All over BD"),
      featured: !!x.featured, freeDelivery: !!x.freeDelivery, isDemo: !!x.isDemo, status: str(x.status, "active"), ...ts(x),
    };
  }, { shopId: "shops", varientId: "attributes", brandId: "brands" });

  await load("productImages", "productimages", "productImage", (x) => ({ id: s(x._id), productId: s(x.productId), image: str(x.image), ...ts(x) }), { productId: "products" });
  await load("varients", "varients", "varient", (x) => ({ id: s(x._id), productId: s(x.productId), sku: str(x.sku), price: n(x.price), stock: int(x.stock), image: str(x.image), ...ts(x) }), { productId: "products" });

  await load("customers", "customers", "customer", (x) => ({
    id: s(x._id), shopId: s(x.shopId), ownerId: s(x.ownerId), createdBy: s(x.createdBy), name: str(x.name), phone: str(x.phone), email: str(x.email), address: str(x.address),
    totalInvoices: int(x.totalInvoices), totalSpent: n(x.totalSpent), ...ts(x),
  }), { shopId: "shops", ownerId: "users", createdBy: "users" });

  // invoices + embedded items
  const invs = await all("invoices");
  const okInv = invs.filter((x) => ids.shops.has(String(x.shopId)) && ids.users.has(String(x.ownerId)) && ids.users.has(String(x.createdBy)));
  const ir = await prisma.invoice.createMany({
    skipDuplicates: true,
    data: okInv.map((x) => ({
      id: s(x._id), shopId: s(x.shopId), ownerId: s(x.ownerId), createdBy: s(x.createdBy), invoiceNumber: str(x.invoiceNumber, String(x._id)),
      invoiceDate: d(x.invoiceDate) || d(x.createdAt) || new Date(), customerId: ids.customers.has(String(x.customerId)) ? s(x.customerId) : null,
      customerName: str(x.customerName), customerPhone: str(x.customerPhone), customerEmail: str(x.customerEmail), customerAddress: str(x.customerAddress),
      subtotal: n(x.subtotal), tax: n(x.tax), discountType: str(x.discountType, "flat"), discount: n(x.discount), discountAmount: n(x.discountAmount),
      advanceAmount: n(x.advanceAmount), deliveryCharge: n(x.deliveryCharge), isDeliveryPaid: !!x.isDeliveryPaid, grandTotal: n(x.grandTotal),
      notes: s(x.notes), status: str(x.status, "issued"), is_deleted: !!x.is_deleted, ...ts(x),
    })),
  });
  // items have generated ids (skipDuplicates cannot dedupe): only fill invoices that have none yet
  const hasItems = new Set((await prisma.invoiceItem.findMany({ distinct: ["invoiceId"], select: { invoiceId: true } })).map((r) => r.invoiceId));
  const items = okInv.filter((x) => !hasItems.has(String(x._id))).flatMap((x) => (x.items || []).map((i) => ({ invoiceId: s(x._id), name: str(i.name), quantity: int(i.quantity, 1), unitPrice: n(i.unitPrice), total: n(i.total) })));
  const itr = await prisma.invoiceItem.createMany({ data: items, skipDuplicates: true });
  report.push(`invoices: mongo=${invs.length} inserted=${ir.count} orphans=${invs.length - okInv.length}; items inserted=${itr.count}/${items.length}`);

  await load("settings", "settings", "setting", (x) => ({ id: s(x._id), shutdown: str(x.shutdown, "up"), ...ts(x) }));

  report.push(`int values capped at INT4 max: ${clamped}`);
  console.log(report.join("\n"));
  await mongo.close();
  await prisma.$disconnect();
})().catch((e) => { console.error(e); process.exit(1); });
