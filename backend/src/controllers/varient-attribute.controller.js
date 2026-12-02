const prisma = require("../lib/prisma");
const shape = require("../lib/shape");
const { catchAsyncError } = require("../middlewares/catchAsync.middleware");
const ErrorHandler = require("../helper/error.helper");

exports.createVarientAttribute = catchAsyncError(async (req, res, next) => {
  const { name, value } = req.body;
  if (await prisma.varientAttribute.findFirst({ where: { name, value } })) {
    return next(new ErrorHandler("Varient attribute already exists!", 200));
  }
  await prisma.varientAttribute.create({ data: { name, value } });
  return res.status(201).json({ success: true, message: "Varient attribute created successfully!" });
});

exports.getAllVarientAttributes = catchAsyncError(async (req, res) =>
  res.status(200).json({ success: true, attributes: shape.ser(await prisma.varientAttribute.findMany()) })
);

exports.deleteVarientAttributes = catchAsyncError(async (req, res, next) => {
  const attr = await prisma.varientAttribute.findUnique({ where: { id: req.params.id } });
  if (!attr) return next(new ErrorHandler("Varient attribute not found!", 404));
  await prisma.$transaction([
    prisma.product.updateMany({ where: { varientId: attr.id }, data: { varientId: null } }),
    prisma.varientAttribute.delete({ where: { id: attr.id } }),
  ]);
  return res.status(200).json({ success: true, message: "Varient attribute deleted successfully!" });
});
