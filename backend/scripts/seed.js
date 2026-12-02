// Idempotent: Free plan + default billing cycles + admin user (ADMIN_EMAIL / ADMIN_PASSWORD env).
require("dotenv").config();
const bcrypt = require("bcryptjs");
const prisma = require("../src/lib/prisma");

(async () => {
  await prisma.subscriptionPlan.upsert({
    where: { slug: "free" },
    update: {},
    create: { name: "Free", slug: "free", description: "Get started with basic invoicing.", price: 0, maxShops: 1, maxModeratorsPerShop: 0, maxProductsPerShop: 10, maxInvoicesPerMonth: 20, sortOrder: 0 },
  });
  if (!(await prisma.billingCycle.count())) {
    await prisma.billingCycle.createMany({ data: [{ name: "Monthly", durationInMonths: 1, sortOrder: 1 }, { name: "Yearly", durationInMonths: 12, discountAmount: 0, sortOrder: 2 }] });
  }
  const { ADMIN_EMAIL: email, ADMIN_PASSWORD: pw } = process.env;
  if (email && pw) {
    const password = await bcrypt.hash(pw, 10);
    await prisma.user.upsert({
      where: { email },
      update: { role: "admin", password },
      create: { name: "Super Admin", email, password, phone: "00000000000", role: "admin", isVerified: true },
    });
    console.log("admin ready:", email);
  }
  console.log("seed done");
  await prisma.$disconnect();
})().catch((e) => { console.error(e); process.exit(1); });
