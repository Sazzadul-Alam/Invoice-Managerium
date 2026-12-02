const prisma = require("../lib/prisma");
const shape = require("../lib/shape");
const { catchAsyncError } = require("../middlewares/catchAsync.middleware");
const ErrorHandler = require("../helper/error.helper");

const out = (b) => shape.ser({ ...b, image: shape.img(b.image) });

exports.createBrand = catchAsyncError(async (req, res, next) => {
  if (await prisma.brand.findFirst({ where: { name: req.body.name } })) return next(new ErrorHandler("Brand already exist!", 400));
  await prisma.brand.create({ data: { name: req.body.name } });
  return res.status(201).json({ success: true, message: "One brand created successfully!" });
});

exports.updateBrand = catchAsyncError(async (req, res, next) => {
  const r = await prisma.brand.updateMany({ where: { id: req.params.id }, data: req.body.name ? { name: req.body.name } : {} });
  if (!r.count) return next(new ErrorHandler("Product brand not found!", 404));
  return res.status(200).json({ success: true, message: "Product brand updated successfully!" });
});

exports.getAllBrand = catchAsyncError(async (req, res) => {
  const page = Number(req.query.page) || 1;
  const limit = Number(req.query.limit) || 10;
  const where = { status: "active" };
  const [brands, total] = await Promise.all([prisma.brand.findMany({ where, skip: (page - 1) * limit, take: limit }), prisma.brand.count({ where })]);
  return res.status(200).json({ success: true, brands: brands.map(out), total });
});

exports.getSingleBrand = catchAsyncError(async (req, res, next) => {
  const brand = await prisma.brand.findFirst({ where: { id: req.params.id, status: "active" } });
  if (!brand) return next(new ErrorHandler("Brand not found!", 404));
  return res.status(200).json({ success: true, brand: out(brand) });
});

exports.deleteBrand = catchAsyncError(async (req, res, next) => {
  const brand = await prisma.brand.findUnique({ where: { id: req.params.id } });
  if (!brand) return next(new ErrorHandler("Brand not found!", 404));
  await prisma.$transaction([
    prisma.product.updateMany({ where: { brandId: brand.id }, data: { brandId: null } }),
    prisma.brand.delete({ where: { id: brand.id } }),
  ]);
  return res.status(200).json({ success: true, message: "Brand deleted successfully!" });
});

exports.activeInactiveBrand = catchAsyncError(async (req, res, next) => {
  const r = await prisma.brand.updateMany({ where: { id: req.params.id }, data: { status: req.body.status } });
  if (!r.count) return next(new ErrorHandler("Brand not found!", 404));
  return res.status(200).json({ success: true, message: "Brand status updated!" });
});
