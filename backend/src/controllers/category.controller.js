const slugify = require("slugify");
const prisma = require("../lib/prisma");
const shape = require("../lib/shape");
const { removeImage } = require("../lib/storage");
const { catchAsyncError } = require("../middlewares/catchAsync.middleware");
const ErrorHandler = require("../helper/error.helper");
const { nestCategories } = require("../utils");

const active = (extra = {}) => prisma.category.findMany({ where: { status: "active", ...extra } });

exports.createCategory = catchAsyncError(async (req, res, next) => {
  const { name, parentId } = req.body;
  if (await prisma.category.findFirst({ where: { name, parentId: parentId || null } })) {
    return next(new ErrorHandler("Category already exist!", 400));
  }
  if (!req.file) return next(new ErrorHandler("Category image not found!", 400));
  await prisma.category.create({ data: { name, slug: slugify(name, { lower: true }), image: req.file.filename, parentId: parentId || null } });
  return res.status(201).json({ success: true, message: "One category created successfully!" });
});

exports.updateCategory = catchAsyncError(async (req, res, next) => {
  const cat = await prisma.category.findUnique({ where: { id: req.params.id } });
  if (!cat) return next(new ErrorHandler("Product category not found!", 404));
  const { name, parentId } = req.body;
  const data = {};
  if (name) {
    data.name = name;
    data.slug = slugify(name, { lower: true });
  }
  if (parentId) data.parentId = parentId;
  if (req.file) {
    await removeImage(cat.image);
    data.image = req.file.filename;
  }
  await prisma.category.update({ where: { id: cat.id }, data });
  return res.status(200).json({ success: true, message: "Product category updated successfully!" });
});

exports.getFlatAllCategory = catchAsyncError(async (req, res) =>
  res.status(200).json({ success: true, categories: (await active()).map(shape.category) })
);

exports.getAllCategory = catchAsyncError(async (req, res) => {
  const categories = (await active()).map(shape.category);
  return res.status(200).json({ success: true, categories: nestCategories(categories) });
});

exports.getAllParentCategory = catchAsyncError(async (req, res) =>
  res.status(200).json({ success: true, categories: (await active({ parentId: null })).map(shape.category) })
);

exports.getAllChildCategory = catchAsyncError(async (req, res) =>
  res.status(200).json({ success: true, categories: (await active({ parentId: req.params.id })).map(shape.category) })
);

exports.getSingleCategory = catchAsyncError(async (req, res, next) => {
  const cat = await prisma.category.findFirst({ where: { id: req.params.id, status: "active" } });
  if (!cat) return next(new ErrorHandler("Category not found!", 404));
  return res.status(200).json({ success: true, category: shape.category(cat) });
});

// Category discounts were part of the unused storefront feature and are not migrated.
exports.getAllCategoryDiscount = catchAsyncError(async (req, res) =>
  res.status(200).json({ success: true, discountCategories: [] })
);

exports.deleteCategory = catchAsyncError(async (req, res, next) => {
  const cat = await prisma.category.findUnique({ where: { id: req.params.id } });
  if (!cat) return next(new ErrorHandler("Category not found!", 404));
  await removeImage(cat.image);
  await prisma.$transaction([
    prisma.category.updateMany({ where: { parentId: cat.id }, data: { parentId: null } }),
    prisma.category.delete({ where: { id: cat.id } }),
  ]);
  return res.status(200).json({ success: true, message: "Category deleted successfully!" });
});

exports.activeInactiveCategory = catchAsyncError(async (req, res, next) => {
  const r = await prisma.category.updateMany({ where: { id: req.params.id }, data: { status: req.body.status } });
  if (!r.count) return next(new ErrorHandler("Category not found!", 404));
  return res.status(200).json({ success: true, message: "Category status updated!" });
});
