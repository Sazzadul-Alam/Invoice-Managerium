const prisma = require("../lib/prisma");
const shape = require("../lib/shape");
const { catchAsyncError } = require("../middlewares/catchAsync.middleware");
const ErrorHandler = require("../helper/error.helper");

function slugify(text) {
  return text.toLowerCase().trim().replace(/[^\w\s-]/g, "").replace(/[\s_]+/g, "-").replace(/-+/g, "-").concat("-", Date.now().toString(36));
}

async function getUserLimits(userId) {
  const sub = await prisma.userSubscription.findFirst({ where: { userId, status: "active" }, include: { plan: true } });
  if (!sub?.plan) return { maxShops: 1, maxModeratorsPerShop: 0, maxProductsPerShop: 10 };
  return { maxShops: sub.plan.maxShops, maxModeratorsPerShop: sub.plan.maxModeratorsPerShop, maxProductsPerShop: sub.plan.maxProductsPerShop };
}

/** API address/socialLinks/receiptConfig objects -> flat columns (only keys that were sent). */
function shopColumns(b) {
  const d = {};
  const a = b.address || {};
  if (a.address_line1 !== undefined) d.addressLine1 = a.address_line1;
  if (a.address_line2 !== undefined) d.addressLine2 = a.address_line2;
  if (a.city !== undefined) d.city = a.city;
  if (a.state !== undefined) d.state = a.state;
  if (a.postal_code !== undefined) d.postalCode = a.postal_code;
  if (a.country !== undefined) d.country = a.country;
  const s = b.socialLinks || {};
  if (s.facebook !== undefined) d.facebook = s.facebook;
  if (s.instagram !== undefined) d.instagram = s.instagram;
  const r = b.receiptConfig || {};
  ["headerText", "footerText", "showLogo", "accentColor"].forEach((k) => r[k] !== undefined && (d[k] = r[k]));
  return d;
}

exports.createShop = catchAsyncError(async (req, res, next) => {
  const userId = req.user.id;
  const { name, contactNumber } = req.body;
  const limits = await getUserLimits(userId);
  if ((await prisma.shop.count({ where: { ownerId: userId } })) >= limits.maxShops) {
    return next(new ErrorHandler(`You've reached your shop limit (${limits.maxShops}). Upgrade your plan to add more.`, 403));
  }
  const shop = await prisma.$transaction(async (tx) => {
    const s = await tx.shop.create({ data: { ownerId: userId, name, slug: slugify(name), contactNumber: contactNumber || "", ...shopColumns(req.body) } });
    await tx.shopMember.create({ data: { shopId: s.id, userId, role: "owner", invitedBy: userId } });
    return s;
  });
  return res.status(201).json({ success: true, shop: shape.shop(shop), message: "Shop created successfully!" });
});

exports.myShops = catchAsyncError(async (req, res) => {
  const userId = req.user.id;
  const ownedShops = await prisma.shop.findMany({ where: { ownerId: userId } });
  const memberShops = await prisma.shop.findMany({ where: { members: { some: { userId, role: "moderator", status: "active" } } } });
  return res.status(200).json({ success: true, ownedShops: ownedShops.map(shape.shop), memberShops: memberShops.map(shape.shop) });
});

exports.getShop = catchAsyncError(async (req, res, next) => {
  const shop = await prisma.shop.findUnique({ where: { id: req.params.id } });
  if (!shop) return next(new ErrorHandler("Shop not found!", 404));
  if (shop.ownerId !== req.user.id) {
    const member = await prisma.shopMember.findFirst({ where: { shopId: shop.id, userId: req.user.id, status: "active" } });
    if (!member) return next(new ErrorHandler("You don't have access to this shop!", 403));
  }
  return res.status(200).json({ success: true, shop: shape.shop(shop) });
});

exports.updateShop = catchAsyncError(async (req, res, next) => {
  const shop = await prisma.shop.findUnique({ where: { id: req.params.id } });
  if (!shop) return next(new ErrorHandler("Shop not found!", 404));
  if (shop.ownerId !== req.user.id) return next(new ErrorHandler("Only the shop owner can update!", 403));

  const data = shopColumns(req.body);
  if (req.body.name) {
    data.name = req.body.name;
    data.slug = slugify(req.body.name);
  }
  if (req.body.contactNumber !== undefined) data.contactNumber = req.body.contactNumber;
  const updated = await prisma.shop.update({ where: { id: shop.id }, data });
  return res.status(200).json({ success: true, shop: shape.shop(updated), message: "Shop updated successfully!" });
});

exports.deleteShop = catchAsyncError(async (req, res, next) => {
  const shop = await prisma.shop.findUnique({ where: { id: req.params.id } });
  if (!shop) return next(new ErrorHandler("Shop not found!", 404));
  if (shop.ownerId !== req.user.id) return next(new ErrorHandler("Only the shop owner can delete!", 403));
  await prisma.$transaction([
    prisma.invoice.deleteMany({ where: { shopId: shop.id } }),
    prisma.customer.deleteMany({ where: { shopId: shop.id } }),
    prisma.product.deleteMany({ where: { shopId: shop.id } }),
    prisma.shopMember.deleteMany({ where: { shopId: shop.id } }),
    prisma.shop.delete({ where: { id: shop.id } }),
  ]);
  return res.status(200).json({ success: true, message: "Shop deleted successfully!" });
});

exports.addMember = catchAsyncError(async (req, res, next) => {
  const shop = await prisma.shop.findUnique({ where: { id: req.params.id } });
  if (!shop) return next(new ErrorHandler("Shop not found!", 404));
  if (shop.ownerId !== req.user.id) return next(new ErrorHandler("Only the shop owner can add members!", 403));

  const limits = await getUserLimits(req.user.id);
  const mods = await prisma.shopMember.count({ where: { shopId: shop.id, role: "moderator", status: "active" } });
  if (mods >= limits.maxModeratorsPerShop) {
    return next(new ErrorHandler(`Moderator limit reached (${limits.maxModeratorsPerShop}). Upgrade to add more.`, 403));
  }
  const { userId, permissions = {} } = req.body;
  if (await prisma.shopMember.findUnique({ where: { shopId_userId: { shopId: shop.id, userId } } })) {
    return next(new ErrorHandler("User is already a member of this shop!", 409));
  }
  const m = await prisma.shopMember.create({
    data: { shopId: shop.id, userId, role: "moderator", invitedBy: req.user.id, ...pickPerms(permissions) },
  });
  return res.status(201).json({ success: true, member: shape.member(m), message: "Moderator added successfully!" });
});

function pickPerms(p) {
  const d = {};
  ["canCreateProduct", "canCreateInvoice", "canViewReports", "canManageOrders"].forEach((k) => p[k] !== undefined && (d[k] = !!p[k]));
  return d;
}

exports.removeMember = catchAsyncError(async (req, res, next) => {
  const shop = await prisma.shop.findUnique({ where: { id: req.params.id } });
  if (!shop) return next(new ErrorHandler("Shop not found!", 404));
  if (shop.ownerId !== req.user.id) return next(new ErrorHandler("Only the shop owner can remove members!", 403));
  const m = await prisma.shopMember.findFirst({ where: { shopId: shop.id, userId: req.params.userId, role: "moderator" } });
  if (!m) return next(new ErrorHandler("Member not found!", 404));
  await prisma.shopMember.delete({ where: { id: m.id } });
  return res.status(200).json({ success: true, message: "Member removed successfully!" });
});

exports.listMembers = catchAsyncError(async (req, res, next) => {
  const shop = await prisma.shop.findUnique({ where: { id: req.params.id } });
  if (!shop) return next(new ErrorHandler("Shop not found!", 404));
  const rows = await prisma.shopMember.findMany({
    where: { shopId: shop.id },
    include: { user: { select: { id: true, name: true, email: true, phone: true, image: true } } },
  });
  const members = rows.map(({ user, ...m }) => ({ ...shape.member(m), userId: shape.ser({ ...user, image: shape.img(user.image) }) }));
  return res.status(200).json({ success: true, members });
});
