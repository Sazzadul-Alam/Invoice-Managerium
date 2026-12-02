const { catchAsyncError } = require("./catchAsync.middleware");
const prisma = require("../lib/prisma");
const ErrorHandler = require("../helper/error.helper");

/** Blocks owners whose "active" subscription is past endDate. No subscription = free tier (allowed). */
exports.checkSubscription = catchAsyncError(async (req, res, next) => {
  if (req.user.role === "admin") return next();

  const subscription = await prisma.userSubscription.findFirst({
    where: { userId: req.user.id, status: "active" },
    orderBy: { createdAt: "desc" },
  });
  if (!subscription) return next();

  if (subscription.endDate && new Date() > subscription.endDate) {
    return next(new ErrorHandler("Your subscription has expired. Please renew your plan to continue.", 403));
  }
  req.subscription = subscription;
  next();
});
