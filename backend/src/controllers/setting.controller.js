const prisma = require("../lib/prisma");
const { catchAsyncError } = require("../middlewares/catchAsync.middleware");

exports.toggleShutdown = catchAsyncError(async (req, res) => {
  const { shutdown } = req.body;
  const existing = await prisma.setting.findFirst();
  if (existing) await prisma.setting.update({ where: { id: existing.id }, data: { shutdown } });
  else await prisma.setting.create({ data: { shutdown } });
  return res.status(existing ? 200 : 201).json({ success: true, message: shutdown === "up" ? "Site is up!" : "Site is down!" });
});
