const prisma = require("../lib/prisma");
const shape = require("../lib/shape");
const { catchAsyncError } = require("../middlewares/catchAsync.middleware");
const ErrorHandler = require("../helper/error.helper");

const FIELDS = ["name", "durationInMonths", "discountAmount", "isActive", "sortOrder"];
const pick = (b) => Object.fromEntries(FIELDS.filter((k) => b[k] !== undefined).map((k) => [k, b[k]]));

exports.createBillingCycle = catchAsyncError(async (req, res, next) => {
  if (await prisma.billingCycle.findFirst({ where: { name: req.body.name } })) {
    return next(new ErrorHandler("A billing cycle with this name already exists!", 409));
  }
  const billingCycle = await prisma.billingCycle.create({ data: pick(req.body) });
  return res.status(201).json({ success: true, billingCycle: shape.ser(billingCycle), message: "Billing cycle created successfully!" });
});

exports.getAllBillingCycles = catchAsyncError(async (req, res) => {
  const where = req.query.activeOnly === "true" ? { isActive: true } : {};
  const billingCycles = await prisma.billingCycle.findMany({ where, orderBy: { sortOrder: "asc" } });
  return res.status(200).json({ success: true, billingCycles: shape.ser(billingCycles) });
});

exports.updateBillingCycle = catchAsyncError(async (req, res, next) => {
  const r = await prisma.billingCycle.updateMany({ where: { id: req.params.id }, data: pick(req.body) });
  if (!r.count) return next(new ErrorHandler("Billing cycle not found!", 404));
  return res.status(200).json({ success: true, message: "Billing cycle updated successfully!" });
});

exports.deleteBillingCycle = catchAsyncError(async (req, res, next) => {
  const c = await prisma.billingCycle.findUnique({ where: { id: req.params.id } });
  if (!c) return next(new ErrorHandler("Billing cycle not found!", 404));
  await prisma.billingCycle.delete({ where: { id: c.id } }).catch(() => {
    throw new ErrorHandler("Billing cycle is used by subscriptions. Deactivate it instead.", 409);
  });
  return res.status(200).json({ success: true, message: "Billing cycle deleted successfully!" });
});

exports.activeInactiveBillingCycle = catchAsyncError(async (req, res, next) => {
  const { isActive } = req.body;
  const r = await prisma.billingCycle.updateMany({ where: { id: req.params.id }, data: { isActive, deactivatedAt: isActive ? null : new Date() } });
  if (!r.count) return next(new ErrorHandler("Billing cycle not found!", 404));
  return res.status(200).json({ success: true, message: "Billing cycle status updated!" });
});
