const cron = require("node-cron");
const prisma = require("../lib/prisma");

// Safety-net sweep; GET /subscription/my also expires subscriptions in real time.
const initializeCronJobs = () => {
  cron.schedule("0 0 * * *", async () => {
    try {
      const r = await prisma.userSubscription.updateMany({ where: { status: "active", endDate: { lt: new Date() } }, data: { status: "expired" } });
      console.log(`[CRON] Subscription cleanup: ${r.count} marked expired.`);
    } catch (error) {
      console.error("[CRON] Subscription check failed:", error);
    }
  });
  console.log("🕒 Cron jobs initialized (daily subscription expiry).");
};

module.exports = { initializeCronJobs };
