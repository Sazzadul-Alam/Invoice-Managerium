const prisma = require("../lib/prisma");
const shape = require("../lib/shape");
const { removeImage } = require("../lib/storage");
const { catchAsyncError } = require("../middlewares/catchAsync.middleware");
const ErrorHandler = require("../helper/error.helper");

const out = (i) => shape.ser({ ...i, image: shape.img(i.image) });

exports.createProductImage = catchAsyncError(async (req, res, next) => {
  if (!req.file) return next(new ErrorHandler("Image not found!", 400));
  const product = await prisma.product.findUnique({ where: { id: req.body.productId } });
  if (!product) {
    await removeImage(req.file.filename);
    return next(new ErrorHandler("Product not found!", 404));
  }
  await prisma.productImage.create({ data: { productId: product.id, image: req.file.filename } });
  return res.status(201).json({ success: true, message: "Product image uploaded successfully!" });
});

exports.updateProductImage = catchAsyncError(async (req, res, next) => {
  if (!req.file) return next(new ErrorHandler("Product image not found!", 400));
  const existing = await prisma.productImage.findUnique({ where: { id: req.params.id } });
  if (!existing) return next(new ErrorHandler("Product image not found!", 400));
  await removeImage(existing.image);
  await prisma.productImage.update({ where: { id: existing.id }, data: { image: req.file.filename } });
  return res.status(200).json({ success: true, message: "Product image updated successfully!" });
});

exports.getAllProductImages = catchAsyncError(async (req, res) => {
  const page = Number(req.query.page) || 1;
  const limit = Number(req.query.limit) || 10;
  const [images, total] = await Promise.all([
    prisma.productImage.findMany({ skip: (page - 1) * limit, take: limit, include: { product: true } }),
    prisma.productImage.count(),
  ]);
  return res.status(200).json({ success: true, images: images.map(out), total });
});

exports.getSingleProductImage = catchAsyncError(async (req, res, next) => {
  const image = await prisma.productImage.findUnique({ where: { id: req.params.id } });
  if (!image) return next(new ErrorHandler("Product image not found!", 404));
  return res.status(200).json({ success: true, image: out(image) });
});

exports.deleteProductImage = catchAsyncError(async (req, res, next) => {
  const image = await prisma.productImage.findUnique({ where: { id: req.params.id } });
  if (!image) return next(new ErrorHandler("Product image not found!", 404));
  if ((await prisma.productImage.count({ where: { productId: image.productId } })) < 2) {
    return next(new ErrorHandler("Product image must be at least one!", 404));
  }
  await removeImage(image.image);
  await prisma.productImage.delete({ where: { id: image.id } });
  return res.status(200).json({ success: true, message: "Product image deleted successfully!" });
});
