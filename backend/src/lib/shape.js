// Turns Prisma rows into the JSON the web + mobile clients already expect (Mongo-era shapes):
// every object also gets `_id`, nested address/socialLinks/features objects are rebuilt, and
// image filenames become public URLs.
const UPLOAD_URL = (process.env.UPLOAD_PUBLIC_URL || "https://api.memobook.shop/uploads").replace(/\/$/, "");

const img = (name) => (!name || /^https?:\/\//.test(name) ? name : `${UPLOAD_URL}/image/${name}`);

/** Recursively add `_id` next to `id`. Dates are left alone. */
function ser(x) {
  if (Array.isArray(x)) return x.map(ser);
  if (x && typeof x === "object" && !(x instanceof Date)) {
    const o = {};
    for (const k of Object.keys(x)) o[k] = ser(x[k]);
    if (typeof x.id === "string") o._id = x.id;
    return o;
  }
  return x;
}

const addr = (r) => ({
  address_line1: r.addressLine1 ?? "",
  address_line2: r.addressLine2 ?? "",
  city: r.city ?? "",
  state: r.state ?? "",
  postal_code: r.postalCode ?? "",
  country: r.country ?? "",
});

const SECRET = ["password", "refreshToken", "emailVerifyToken", "emailVerifyExpire", "resetPasswordToken", "resetPasswordExpire"];

function user(u) {
  if (!u) return u;
  const o = { ...u };
  SECRET.forEach((k) => delete o[k]);
  const out = {
    ...o,
    image: img(u.image),
    address: addr(u),
    socialLinks: { facebook: u.facebook ?? "", instagram: u.instagram ?? "", twitter: u.twitter ?? "", linkedin: u.linkedin ?? "" },
  };
  ["addressLine1", "addressLine2", "city", "state", "postalCode", "country", "facebook", "instagram", "twitter", "linkedin"].forEach((k) => delete out[k]);
  return ser(out);
}

function shop(s) {
  if (!s) return s;
  const { addressLine1, addressLine2, city, state, postalCode, country, facebook, instagram, headerText, footerText, showLogo, accentColor, ...rest } = s;
  return ser({
    ...rest,
    logo: img(s.logo),
    address: addr(s),
    socialLinks: { facebook: facebook ?? "", instagram: instagram ?? "" },
    receiptConfig: { headerText: headerText ?? "", footerText, showLogo, accentColor },
  });
}

function plan(p) {
  if (!p) return p;
  const { featReceiptCustom, featExportPdf, featAnalytics, ...rest } = p;
  return ser({ ...rest, features: { receiptCustomization: featReceiptCustom, exportPdf: featExportPdf, analytics: featAnalytics } });
}

/** Maps API `features` input back to columns. */
function planInput(b) {
  const d = {};
  ["name", "description", "price", "maxShops", "maxModeratorsPerShop", "maxProductsPerShop", "maxInvoicesPerMonth", "sortOrder", "isActive"].forEach((k) => {
    if (b[k] !== undefined) d[k] = b[k];
  });
  const f = b.features || {};
  if (f.receiptCustomization !== undefined) d.featReceiptCustom = !!f.receiptCustomization;
  if (f.exportPdf !== undefined) d.featExportPdf = !!f.exportPdf;
  if (f.analytics !== undefined) d.featAnalytics = !!f.analytics;
  return d;
}

function product(p) {
  if (!p) return p;
  const { attribute, brand, images, varients, ...rest } = p;
  return ser({
    ...rest,
    varient: attribute ? [attribute] : [],
    brand: brand ? [{ ...brand, image: img(brand.image) }] : [],
    images: (images || []).map((i) => ({ ...i, image: img(i.image) })),
    varients: (varients || []).map((v) => ({ ...v, image: img(v.image) })),
    productDiscounts: [],
    tierDiscounts: [],
    discount: {},
  });
}

const category = (c) => ser({ ...c, image: img(c.image) });
const member = (m) => {
  const { canCreateProduct, canCreateInvoice, canViewReports, canManageOrders, ...rest } = m;
  return ser({ ...rest, permissions: { canCreateProduct, canCreateInvoice, canViewReports, canManageOrders } });
};

module.exports = { ser, img, user, shop, plan, planInput, product, category, member };
