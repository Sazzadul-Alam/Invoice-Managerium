const slugify = require("slugify");
const prisma = require("../lib/prisma");
const shape = require("../lib/shape");
const { removeImage } = require("../lib/storage");
const { catchAsyncError } = require("../middlewares/catchAsync.middleware");
const ErrorHandler = require("../helper/error.helper");

const PLACEHOLDER = "27696f38-c9c2-4184-8fec-9ca0a227e8c9.png";
const INCLUDE = { attribute: true, brand: true, images: true, varients: true };
const num = (v) => (v === undefined || v === null || v === "" ? undefined : Number(v));
const opt = (v) => (v ? Number(v) : null);

/** Unique (shopId, slug): append a short suffix when two different names slugify the same. */
async function uniqueSlug(name, shopId, exceptId) {
  const base = slugify(name, { lower: true }) || "product";
  let slug = base;
  for (let i = 2; ; i++) {
    const hit = await prisma.product.findFirst({ where: { shopId, slug, NOT: exceptId ? { id: exceptId } : undefined } });
    if (!hit) return slug;
    slug = `${base}-${i}`;
  }
}

async function assertCanEdit(req, product) {
  if (req.user.role === "admin") return;
  const shop = product.shopId && (await prisma.shop.findUnique({ where: { id: product.shopId } }));
  if (!shop || shop.ownerId !== req.user.id) throw new ErrorHandler("You don't have permission to update this product", 403);
}

exports.createProduct = catchAsyncError(async (req, res, next) => {
  const { name, varientId, brandId, description, price, previousPrice, extraPrice, buyingPrice, location, stock, featured, shopId } = req.body;

  const existing = await prisma.product.findFirst({ where: { shopId, name: { equals: name.trim(), mode: "insensitive" } } });
  if (existing) {
    await prisma.product.update({ where: { id: existing.id }, data: { stock: existing.stock + (num(stock) || 0) } });
    return res.status(200).json({ succeeded: true, message: "Product already exists! Updated the stock." });
  }

  const shop = await prisma.shop.findUnique({ where: { id: shopId } });
  if (!shop) return next(new ErrorHandler("Shop not found", 404));
  if (req.user.role !== "admin" && shop.ownerId !== req.user.id) {
    return next(new ErrorHandler("You don't have permission to add products to this shop", 403));
  }

  const sub = await prisma.userSubscription.findFirst({ where: { userId: shop.ownerId, status: "active" }, include: { plan: true } });
  const isFree = !sub || sub.plan?.price === 0;
  if (!isFree) {
    const max = sub.plan?.maxProductsPerShop ?? 5;
    const count = await prisma.product.count({ where: { shopId, isDemo: false } });
    if (max !== -1 && count >= max) {
      return next(new ErrorHandler(`Product limit reached for this shop (${max} products max). Please upgrade your plan.`, 403));
    }
  } else {
    const recent = await prisma.product.count({ where: { shopId, isDemo: false, createdAt: { gte: new Date(Date.now() - 24 * 60 * 60 * 1000) } } });
    if (recent >= 10) {
      return next(new ErrorHandler("Daily limit reached (10 products max per 24 hours for free plan). Please upgrade your plan.", 403));
    }
  }

  const files = req.files?.length ? req.files.map((f) => f.filename) : [PLACEHOLDER];
  await prisma.product.create({
    data: {
      name: name.trim(),
      slug: await uniqueSlug(name.trim(), shopId),
      shopId,
      varientId: varientId || null,
      brandId: brandId || null,
      description: description || "",
      price: Number(price),
      previousPrice: opt(previousPrice),
      extraPrice: opt(extraPrice),
      buyingPrice: opt(buyingPrice),
      ...(location && { location }),
      stock: num(stock) || 0,
      featured: featured === true || featured === "true",
      images: { create: files.map((image) => ({ image })) },
    },
  });
  return res.status(201).json({ succeeded: true, message: "Product created successfully!" });
});

exports.updateProduct = catchAsyncError(async (req, res, next) => {
  const { name, varientId, brandId, description, price, previousPrice, extraPrice, buyingPrice, stock, featured, location, freeDelivery, status } = req.body;
  const product = await prisma.product.findUnique({ where: { id: req.params.id } });
  if (!product) return next(new ErrorHandler("Product not found!", 404));
  await assertCanEdit(req, product);

  const data = {};
  if (name) {
    data.name = name.trim();
    data.slug = await uniqueSlug(name.trim(), product.shopId, product.id);
  }
  if (varientId) data.varientId = varientId;
  if (brandId) data.brandId = brandId;
  if (description) data.description = description;
  if (price) data.price = Number(price);
  if (previousPrice) data.previousPrice = Number(previousPrice);
  if (extraPrice) data.extraPrice = Number(extraPrice);
  if (buyingPrice) data.buyingPrice = Number(buyingPrice);
  if (featured) data.featured = featured === "true" || featured === true;
  if (location) data.location = location;
  if (stock !== undefined && stock !== "") data.stock = Number(stock);
  if (freeDelivery) data.freeDelivery = freeDelivery === "true" || freeDelivery === true;
  if (status) data.status = status;
  if (req.files?.length) data.images = { create: req.files.map((f) => ({ image: f.filename })) };

  await prisma.product.update({ where: { id: product.id }, data });
  return res.status(200).json({ succeeded: true, message: "Product updated successfully!" });
});

exports.getAllProduct = catchAsyncError(async (req, res, next) => {
  const page = parseInt(req.query.page) || 1;
  const limit = req.query.limit ? parseInt(req.query.limit) : undefined;
  const { activeOnly, type, name, varient, location, demoOnly, shopId } = req.query;

  let where = {};
  if (demoOnly === "true") {
    where.isDemo = true;
  } else {
    if (!shopId) return next(new ErrorHandler("shopId is required", 400));
    where.shopId = shopId;
    where.isDemo = false;
  }
  if (activeOnly === "true") where.status = "active";
  if (location) where.location = location;
  if (varient) where.varientId = varient;
  if (name) where.name = { contains: name, mode: "insensitive" };

  let orderBy = { createdAt: "desc" };
  if (type === "featured") where.featured = true;
  else if (type === "new") orderBy = { createdAt: "desc" };
  else if (type === "top-rated") orderBy = { rating: "desc" };
  else if (type === "best-selling") orderBy = { sold: "desc" };
  if (type === "related" && name) {
    where = { status: "active", OR: [{ name: { contains: name, mode: "insensitive" } }, ...(varient ? [{ varientId: varient }] : [])] };
  }

  const [products, total] = await Promise.all([
    prisma.product.findMany({ where, orderBy, include: INCLUDE, ...(limit && { skip: (page - 1) * limit, take: limit }) }),
    prisma.product.count({ where }),
  ]);
  return res.status(200).json({ success: true, products: products.map(shape.product), total });
});

exports.getSingleProduct = catchAsyncError(async (req, res) => {
  const product = await prisma.product.findFirst({ where: { id: req.params.id, status: "active" }, include: INCLUDE });
  if (!product) return res.status(200).json({ success: false, message: "Product not found!" });
  return res.status(200).json({ success: true, product: shape.product(product) });
});

exports.activeInactiveProduct = catchAsyncError(async (req, res, next) => {
  const product = await prisma.product.findUnique({ where: { id: req.params.id } });
  if (!product) return next(new ErrorHandler("Product not found!", 404));
  await assertCanEdit(req, product);
  await prisma.product.update({ where: { id: product.id }, data: { status: req.body.status } });
  return res.status(200).json({ success: true, message: "Product status updated!" });
});

exports.deleteProduct = catchAsyncError(async (req, res, next) => {
  const product = await prisma.product.findUnique({ where: { id: req.params.id }, include: { images: true } });
  if (!product) return next(new ErrorHandler("Product not found!", 404));
  await assertCanEdit(req, product);
  await prisma.product.delete({ where: { id: product.id } }); // images/varients cascade
  await Promise.all(product.images.filter((i) => i.image !== PLACEHOLDER).map((i) => removeImage(i.image)));
  return res.status(200).json({ success: true, message: "Product deleted successfully!" });
});
