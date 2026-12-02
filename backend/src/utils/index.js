const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const prisma = require("../lib/prisma");
const ErrorHandler = require("../helper/error.helper");

const sha256 = (v) => crypto.createHash("sha256").update(String(v)).digest("hex");
const sign = (email, expiresIn) => jwt.sign({ email }, process.env.JWT_SECRET_KEY, { expiresIn });
const createJWT = (email) => sign(email, process.env.JWT_TOKEN_EXPIRE);
const refreshJWT = (email) => sign(email, process.env.REFRESH_JWT_TOKEN_EXPIRE);

async function getEmailVerificationToken(user) {
  const token = crypto.randomBytes(20).toString("hex");
  await prisma.user.update({
    where: { id: user.id },
    data: { emailVerifyToken: sha256(token), emailVerifyExpire: new Date(Date.now() + process.env.VARIFICATION_EMAIL_EXPIRE * 60 * 1000) },
  });
  return token;
}

/** Web sends the refresh token as a cookie, the mobile app (x-client: mobile) in the JSON body. */
async function generateNewAccessToken(req, res, next) {
  const refreshToken = req.cookies?.[process.env.REFRESH_COOKIE_NAME] || req.body?.refresh_token;
  if (!refreshToken) return next(new ErrorHandler("Refresh token missing!", 403));
  const user = await prisma.user.findFirst({ where: { refreshToken } });
  if (!user) return next(new ErrorHandler("Invalid refresh token!", 403));
  try {
    const { email } = jwt.verify(refreshToken, process.env.JWT_SECRET_KEY);
    return { access_token: createJWT(email), user };
  } catch (error) {
    return next(new ErrorHandler("Invalid refresh token!", 403));
  }
}

async function getResetPasswordToken(user) {
  const otp = Math.floor(1000 + Math.random() * 9000).toString();
  await prisma.user.update({
    where: { id: user.id },
    data: { resetPasswordToken: sha256(otp), resetPasswordExpire: new Date(Date.now() + 1000 * 60 * (process.env.RESET_PASSWORD_EXPIRE || 10)) },
  });
  return otp;
}

function nestCategories(categories) {
  const byId = new Map(categories.map((c) => [String(c.id), { ...c, subcategories: [] }]));
  const roots = [];
  for (const c of byId.values()) {
    const parent = c.parentId && byId.get(String(c.parentId));
    if (parent) parent.subcategories.push(c);
    else if (!c.parentId) roots.push(c);
  }
  return roots;
}

module.exports = { getEmailVerificationToken, refreshJWT, createJWT, generateNewAccessToken, getResetPasswordToken, nestCategories };
