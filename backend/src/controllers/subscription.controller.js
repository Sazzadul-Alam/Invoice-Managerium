const prisma = require("../lib/prisma");
const shape = require("../lib/shape");
const { catchAsyncError } = require("../middlewares/catchAsync.middleware");
const mail = require("../helper/mail.helper");
const upgradeSubMailTemplate = require("../views/upgradeSubMailTemplate");
const ErrorHandler = require("../helper/error.helper");

const slugify = (t) => t.toLowerCase().trim().replace(/[^\w\s-]/g, "").replace(/[\s_]+/g, "-").replace(/-+/g, "-");

/** Subscription row -> API shape; `plan`/`user` relations become the populated planId/userId. */
function sub({ plan, user, billingCycle, ...rest }) {
  return shape.ser({
    ...rest,
    ...(plan && { planId: shape.plan(plan) }),
    ...(user && { userId: { ...user, image: shape.img(user.image) } }),
  });
}

exports.createPlan = catchAsyncError(async (req, res, next) => {
  const slug = slugify(req.body.name);
  if (await prisma.subscriptionPlan.findUnique({ where: { slug } })) {
    return next(new ErrorHandler("A plan with this name already exists!", 409));
  }
  const plan = await prisma.subscriptionPlan.create({ data: { ...shape.planInput(req.body), slug } });
  return res.status(201).json({ success: true, plan: shape.plan(plan), message: "Plan created successfully!" });
});

exports.listPlans = catchAsyncError(async (req, res) => {
  const plans = await prisma.subscriptionPlan.findMany({ where: { isActive: true }, orderBy: { sortOrder: "asc" } });
  return res.status(200).json({ success: true, plans: plans.map(shape.plan) });
});

/** Admin: every plan, inactive included, so a deactivated plan can be reactivated. */
exports.listAllPlans = catchAsyncError(async (req, res) => {
  const plans = await prisma.subscriptionPlan.findMany({ orderBy: { sortOrder: "asc" } });
  return res.status(200).json({ success: true, plans: plans.map(shape.plan) });
});

exports.getPlan = catchAsyncError(async (req, res, next) => {
  const plan = await prisma.subscriptionPlan.findUnique({ where: { id: req.params.id } });
  if (!plan) return next(new ErrorHandler("Plan not found!", 404));
  return res.status(200).json({ success: true, plan: shape.plan(plan) });
});

exports.updatePlan = catchAsyncError(async (req, res, next) => {
  const plan = await prisma.subscriptionPlan.findUnique({ where: { id: req.params.id } });
  if (!plan) return next(new ErrorHandler("Plan not found!", 404));
  const data = shape.planInput(req.body);
  if (data.name) data.slug = slugify(data.name);
  const updated = await prisma.subscriptionPlan.update({ where: { id: plan.id }, data });
  return res.status(200).json({ success: true, plan: shape.plan(updated), message: "Plan updated successfully!" });
});

exports.deletePlan = catchAsyncError(async (req, res, next) => {
  const plan = await prisma.subscriptionPlan.findUnique({ where: { id: req.params.id } });
  if (!plan) return next(new ErrorHandler("Plan not found!", 404));
  const active = await prisma.userSubscription.count({ where: { planId: plan.id, status: "active" } });
  if (active > 0) return next(new ErrorHandler(`Cannot delete: ${active} active subscribers on this plan.`, 400));
  await prisma.subscriptionPlan.delete({ where: { id: plan.id } }).catch(() => {
    throw new ErrorHandler("Plan is referenced by past subscriptions. Deactivate it instead.", 409);
  });
  return res.status(200).json({ success: true, message: "Plan deleted successfully!" });
});

exports.purchasePlan = catchAsyncError(async (req, res, next) => {
  const userId = req.user.id;
  const { planId, billingCycleId, paymentMethod, paymentReference } = req.body;

  const plan = await prisma.subscriptionPlan.findUnique({ where: { id: planId } });
  if (!plan) return next(new ErrorHandler("Plan not found!", 404));
  if (!plan.isActive) return next(new ErrorHandler("This plan is no longer available!", 400));

  // The mobile app doesn't send a billing cycle: default to the shortest active one.
  const cycle = billingCycleId
    ? await prisma.billingCycle.findFirst({ where: { id: billingCycleId, isActive: true } })
    : await prisma.billingCycle.findFirst({ where: { isActive: true }, orderBy: [{ durationInMonths: "asc" }, { sortOrder: "asc" }] });
  if (!cycle) return next(new ErrorHandler("Invalid or inactive billing cycle!", 400));

  const paymentAmount = Math.max(plan.price * cycle.durationInMonths - cycle.discountAmount, 0);
  if (await prisma.userSubscription.findFirst({ where: { userId, status: "pending" } })) {
    return next(new ErrorHandler("You already have a pending subscription request. Wait for admin approval.", 400));
  }
  const subscription = await prisma.userSubscription.create({
    data: { userId, planId, billingCycleId: cycle.id, status: "pending", paymentMethod, paymentReference, paymentAmount },
  });
  return res.status(201).json({
    success: true,
    subscription: sub(subscription),
    message: "Subscription request submitted! Admin will review and approve shortly.",
  });
});

exports.mySubscription = catchAsyncError(async (req, res) => {
  const s = await prisma.userSubscription.findFirst({
    where: { userId: req.user.id, status: { in: ["active", "pending"] } },
    include: { plan: true },
    orderBy: { createdAt: "desc" },
  });
  if (!s) return res.status(200).json({ success: true, subscription: null });
  if (s.status === "active" && s.endDate && s.endDate < new Date()) {
    await prisma.userSubscription.update({ where: { id: s.id }, data: { status: "expired" } });
    return res.status(200).json({ success: true, subscription: null });
  }
  return res.status(200).json({ success: true, subscription: sub(s) });
});

exports.listSubscriptions = catchAsyncError(async (req, res) => {
  const { status, page = 1, limit = 15 } = req.query;
  const where = status ? { status } : {};
  const [rows, total] = await Promise.all([
    prisma.userSubscription.findMany({
      where, orderBy: { createdAt: "desc" }, skip: (Number(page) - 1) * Number(limit), take: Number(limit),
      include: { user: { select: { id: true, name: true, email: true, phone: true, image: true } }, plan: { select: { id: true, name: true, price: true } } },
    }),
    prisma.userSubscription.count({ where }),
  ]);
  const shops = await prisma.shop.findMany({ where: { ownerId: { in: rows.map((r) => r.userId) } }, select: { ownerId: true, name: true } });
  const shopOf = {};
  shops.forEach((s) => (shopOf[s.ownerId] ??= s.name));
  const subscriptions = rows.map((r) => ({ ...sub({ ...r, plan: undefined }), planId: shape.ser(r.plan), shopName: shopOf[r.userId] ?? null }));
  return res.status(200).json({ success: true, subscriptions, total });
});

exports.handleSubscription = catchAsyncError(async (req, res, next) => {
  const s = await prisma.userSubscription.findUnique({ where: { id: req.params.id }, include: { user: { select: { id: true, name: true, email: true, image: true } }, plan: true, billingCycle: true } });
  if (!s) return next(new ErrorHandler("Subscription not found!", 404));
  if (s.status !== "pending") return next(new ErrorHandler(`Cannot modify a subscription with status "${s.status}".`, 400));

  const { action, rejectionReason } = req.body;
  if (action === "approve") {
    const now = new Date();
    const endDate = new Date(now);
    endDate.setMonth(endDate.getMonth() + (s.billingCycle?.durationInMonths ?? 1));

    const [, updated] = await prisma.$transaction([
      prisma.userSubscription.updateMany({ where: { userId: s.userId, status: "active" }, data: { status: "expired" } }),
      prisma.userSubscription.update({ where: { id: s.id }, data: { status: "active", startDate: now, endDate, approvedBy: req.user.id, approvedAt: now } }),
    ]);
    if (s.user?.email) {
      try {
        await mail({ email: s.user.email, subject: "Subscription Approved / Upgraded!", body: upgradeSubMailTemplate(s.user.name, s.plan.name) });
      } catch (err) {
        console.error("Failed to send subscription upgrade email:", err);
      }
    }
    return res.status(200).json({ success: true, message: "Subscription approved!", subscription: sub(updated) });
  }
  if (action === "reject") {
    const updated = await prisma.userSubscription.update({ where: { id: s.id }, data: { status: "cancelled", rejectionReason: rejectionReason || "Rejected by admin" } });
    return res.status(200).json({ success: true, message: "Subscription rejected.", subscription: sub(updated) });
  }
  return next(new ErrorHandler("action must be approve or reject", 400));
});

exports.subscriptionStats = catchAsyncError(async (req, res) => {
  const [pending, active, revenue] = await Promise.all([
    prisma.userSubscription.count({ where: { status: "pending" } }),
    prisma.userSubscription.count({ where: { status: "active" } }),
    prisma.userSubscription.aggregate({ where: { status: "active" }, _sum: { paymentAmount: true } }),
  ]);
  return res.status(200).json({ success: true, stats: { pending, active, revenue: revenue._sum.paymentAmount || 0 } });
});

exports.activeInactivePlan = catchAsyncError(async (req, res, next) => {
  const { isActive } = req.body;
  const r = await prisma.subscriptionPlan.updateMany({ where: { id: req.params.id }, data: { isActive, deactivatedAt: isActive ? null : new Date() } });
  if (!r.count) return next(new ErrorHandler("Plan not found!", 404));
  return res.status(200).json({ success: true, message: `Subscription plan marked as ${isActive ? "Active" : "Inactive"}!` });
});

exports.revokeSubscription = catchAsyncError(async (req, res, next) => {
  const s = await prisma.userSubscription.findUnique({ where: { id: req.params.id } });
  if (!s) return next(new ErrorHandler("Subscription not found!", 404));
  if (s.status !== "active") return next(new ErrorHandler("Can only revoke active subscriptions.", 400));
  const updated = await prisma.userSubscription.update({ where: { id: s.id }, data: { status: "cancelled", rejectionReason: req.body.reason || "Revoked by administrator" } });
  return res.status(200).json({ success: true, message: "Subscription has been revoked successfully.", subscription: sub(updated) });
});
