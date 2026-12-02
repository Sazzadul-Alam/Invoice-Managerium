const bcrypt = require("bcryptjs");
const crypto = require("crypto");
const { OAuth2Client } = require("google-auth-library");
const googleClient = new OAuth2Client(process.env.GOOGLE_CLIENT_ID);

const prisma = require("../lib/prisma");
const shape = require("../lib/shape");
const { removeImage } = require("../lib/storage");
const { catchAsyncError } = require("../middlewares/catchAsync.middleware");
const ErrorHandler = require("../helper/error.helper");
const { refreshJWT, createJWT, generateNewAccessToken, getResetPasswordToken, getEmailVerificationToken } = require("../utils");
const { verifyMailTemplate } = require("../views/verifyMailTemplate");
const mail = require("../helper/mail.helper");

const isMobile = (req) => req.headers["x-client"] === "mobile";
const cookieOpts = () => ({
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "Lax",
});

/** Creates + stores a refresh token, sets the web cookie, and sends the standard auth response. */
async function sendAuth(req, res, user, status, message) {
  const refreshToken = refreshJWT(user.email);
  await prisma.user.update({ where: { id: user.id }, data: { refreshToken } });
  res.cookie(process.env.REFRESH_COOKIE_NAME, refreshToken, {
    ...cookieOpts(),
    maxAge: 1000 * 60 * 60 * 24 * Number(process.env.REFRESH_COOKIE_EXPIRES || 7),
  });
  const body = { success: true, user: shape.user(user), access_token: createJWT(user.email), message };
  if (isMobile(req)) body.refresh_token = refreshToken; // mobile has no cookie jar
  return res.status(status).json(body);
}

exports.registerUser = catchAsyncError(async (req, res, next) => {
  const { name, email, password, phone } = req.body;
  if (await prisma.user.findUnique({ where: { email } })) {
    return next(new ErrorHandler("User already exist!", 409));
  }
  const user = await prisma.user.create({ data: { name, email, password: await bcrypt.hash(password, 10), phone } });

  try {
    const token = await getEmailVerificationToken(user);
    await mail({
      email,
      subject: `[${process.env.APP_NAME}] Verify your email`,
      body: verifyMailTemplate(`${process.env.CLIENT_URL}/user/verify/${token}`),
    });
  } catch (error) {
    // Mail failed but the account exists: continue with auto-login.
  }
  const fresh = await prisma.user.findUnique({ where: { id: user.id } });
  return sendAuth(req, res, fresh, 201, `Account created! A verification email was sent to ${email}.`);
});

exports.verifyEmail = catchAsyncError(async (req, res, next) => {
  const hash = crypto.createHash("sha256").update(req.params.token).digest("hex");
  const user = await prisma.user.findFirst({ where: { emailVerifyToken: hash, emailVerifyExpire: { gt: new Date() } } });
  if (!user) return next(new ErrorHandler("Email verify token is invalid or has been expired!", 400));
  await prisma.user.update({ where: { id: user.id }, data: { emailVerifyToken: null, emailVerifyExpire: null, isVerified: true } });
  return res.status(200).json({ success: true, message: "Email verified successfully!!" });
});

exports.loginUser = catchAsyncError(async (req, res, next) => {
  const { email, password } = req.body;
  const user = await prisma.user.findUnique({ where: { email } });
  if (!user) return next(new ErrorHandler("User not found!", 404));
  if (!(await bcrypt.compare(password, user.password))) return next(new ErrorHandler("Invalid credential!", 404));
  return sendAuth(req, res, user, 200, "Login successfull!");
});

exports.adminLogin = catchAsyncError(async (req, res, next) => {
  const { email, password } = req.body;
  const user = await prisma.user.findUnique({ where: { email } });
  if (!user) return next(new ErrorHandler("User not found!", 404));
  if (user.role !== "admin") return next(new ErrorHandler("Unauthorized!", 403));
  if (!(await bcrypt.compare(password, user.password))) return next(new ErrorHandler("Invalid credential!", 401));
  return sendAuth(req, res, user, 200, "Login successfull!");
});

exports.loggedInUser = catchAsyncError(async (req, res) =>
  res.status(200).json({ success: true, user: shape.user(req.user) })
);

exports.refreshAccessToken = catchAsyncError(async (req, res, next) => {
  const r = await generateNewAccessToken(req, res, next);
  if (!r) return; // generateNewAccessToken already called next(err)
  const body = { success: true, access_token: r.access_token, user: shape.user(r.user) };
  if (isMobile(req)) body.refresh_token = r.user.refreshToken;
  return res.status(200).json(body);
});

exports.logoutUser = catchAsyncError(async (req, res) => {
  await prisma.user.update({ where: { id: req.user.id }, data: { refreshToken: null } });
  res.clearCookie(process.env.REFRESH_COOKIE_NAME, cookieOpts());
  return res.status(200).json({ success: true, message: "Logged out!" });
});

exports.updateProfile = catchAsyncError(async (req, res) => {
  const { name, phone, bio, businessName, contactNumber, address, socialLinks } = req.body;
  const user = req.user;
  const data = {};
  if (name) data.name = name;
  if (phone) data.phone = phone;
  if (bio !== undefined) data.bio = bio;
  if (businessName !== undefined) data.businessName = businessName;
  if (contactNumber !== undefined) data.contactNumber = contactNumber;
  if (address) {
    if (address.address_line1 !== undefined) data.addressLine1 = address.address_line1;
    if (address.address_line2 !== undefined) data.addressLine2 = address.address_line2;
    ["city", "state", "country"].forEach((k) => address[k] !== undefined && (data[k] = address[k]));
    if (address.postal_code !== undefined) data.postalCode = address.postal_code;
  }
  if (socialLinks) ["facebook", "instagram", "twitter", "linkedin"].forEach((k) => socialLinks[k] !== undefined && (data[k] = socialLinks[k]));
  if (req.file && user.provider === "credentials") {
    await removeImage(user.image);
    data.image = req.file.filename;
  }
  const updated = await prisma.user.update({ where: { id: user.id }, data });
  return res.status(200).json({
    success: true,
    user: shape.user(updated),
    message:
      req.file && user.provider !== "credentials"
        ? "Not Credential user! Not allowed to update profile picture!"
        : "Profile updated successfully!",
  });
});

exports.updateAvatar = catchAsyncError(async (req, res, next) => {
  const user = req.user;
  if (user.provider !== "credentials") {
    return next(new ErrorHandler("Not Credential user! Not allowed to update profile picture!", 400));
  }
  if (!req.file) return res.status(400).json({ success: false, message: "Avatar not found!" });
  await removeImage(user.image);
  const updated = await prisma.user.update({ where: { id: user.id }, data: { image: req.file.filename } });
  return res.status(200).json({ success: true, user: shape.user(updated), message: "Avatar updated successfully!" });
});

exports.updatePassword = catchAsyncError(async (req, res, next) => {
  const { oldPassword, newPassword, confirmPassword } = req.body;
  const user = req.user;
  if (user.provider !== "credentials") {
    return next(new ErrorHandler("Not credential user! Not allowed to update password!", 400));
  }
  if (!(await bcrypt.compare(oldPassword, user.password))) return next(new ErrorHandler("Old password is invalid!", 400));
  if (newPassword !== confirmPassword) return next(new ErrorHandler("Password does not match!", 400));
  await prisma.user.update({ where: { id: user.id }, data: { password: await bcrypt.hash(newPassword, 10) } });
  return res.status(200).json({ success: true, message: "Password updated successfully!" });
});

exports.forgotPassword = catchAsyncError(async (req, res, next) => {
  const user = await prisma.user.findUnique({ where: { email: req.body.email } });
  if (!user) return next(new ErrorHandler("User not found!", 404));
  if (user.provider !== "credentials") {
    return next(new ErrorHandler("Not credential user! Not allowed to reset password!", 400));
  }
  const otp = await getResetPasswordToken(user);
  try {
    await mail({
      email: user.email,
      subject: `[${process.env.APP_NAME}] Reset Your Password`,
      body: `Your OTP for password reset is: ${otp}. It is valid for 10 minutes.`,
    });
    return res.status(200).json({ message: `An email sent to ${user.email}!` });
  } catch (error) {
    await prisma.user.update({ where: { id: user.id }, data: { resetPasswordToken: null, resetPasswordExpire: null } });
    return next(new ErrorHandler(error.message, 500));
  }
});

const findByOtp = (otp) =>
  prisma.user.findFirst({
    where: { resetPasswordToken: crypto.createHash("sha256").update(String(otp)).digest("hex"), resetPasswordExpire: { gt: new Date() } },
  });

exports.verifyOtp = catchAsyncError(async (req, res, next) => {
  if (!req.body.otp) return next(new ErrorHandler("OTP is required", 400));
  if (!(await findByOtp(req.body.otp))) return next(new ErrorHandler("OTP is invalid or has expired!", 400));
  return res.status(200).json({ success: true, message: "OTP verified successfully" });
});

exports.resetPassword = catchAsyncError(async (req, res, next) => {
  const { otp, newPassword, confirmPassword } = req.body;
  if (!otp) return next(new ErrorHandler("OTP is required", 400));
  if (newPassword !== confirmPassword) return next(new ErrorHandler("Password does not match", 400));
  const user = await findByOtp(otp);
  if (!user) return next(new ErrorHandler("Reset password token is invalid or has been expired!", 400));
  await prisma.user.update({
    where: { id: user.id },
    data: { password: await bcrypt.hash(newPassword, 10), resetPasswordToken: null, resetPasswordExpire: null },
  });
  return res.status(200).json({ success: true, message: "Password reset successfully!!" });
});

exports.allUsers = catchAsyncError(async (req, res) => {
  const page = Number(req.query.page) || 1;
  const limit = Number(req.query.limit) || 15;
  const [users, total] = await Promise.all([
    prisma.user.findMany({ skip: (page - 1) * limit, take: limit, orderBy: { createdAt: "desc" } }),
    prisma.user.count(),
  ]);
  return res.status(200).json({ success: true, users: users.map(shape.user), total });
});

exports.singleUser = catchAsyncError(async (req, res, next) => {
  const user = await prisma.user.findUnique({ where: { id: req.params.id } });
  if (!user) return next(new ErrorHandler("User not found!", 404));
  return res.status(200).json({ success: true, users: shape.user(user) });
});

exports.deleteUser = catchAsyncError(async (req, res, next) => {
  const user = await prisma.user.findUnique({ where: { id: req.params.id } });
  if (!user) return next(new ErrorHandler("User not found!", 404));
  await removeImage(user.image);
  await prisma.user.delete({ where: { id: user.id } }).catch(() => {
    throw new ErrorHandler("User has shops/subscriptions and cannot be deleted. Block the user instead.", 409);
  });
  return res.status(200).json({ success: true, message: "User deleted successfully!" });
});

exports.blockUnblockUser = catchAsyncError(async (req, res, next) => {
  const { status } = req.body;
  const user = await prisma.user.findUnique({ where: { id: req.params.id } });
  if (!user) return next(new ErrorHandler("User not found! ", 401));
  await prisma.user.update({ where: { id: user.id }, data: { status } });
  return res.status(200).json({ success: true, message: status === "active" ? "User is unblocked!" : "User is blocked!" });
});

exports.googleAuth = catchAsyncError(async (req, res, next) => {
  const { credential } = req.body;
  if (!credential) return next(new ErrorHandler("No Google credential provided", 400));
  let payload;
  try {
    payload = (await googleClient.verifyIdToken({ idToken: credential, audience: process.env.GOOGLE_CLIENT_ID })).getPayload();
  } catch (err) {
    return next(new ErrorHandler("Invalid Google token", 401));
  }
  if (!payload?.email) return next(new ErrorHandler("Google account has no email", 400));

  let user = await prisma.user.findUnique({ where: { email: payload.email } });
  if (!user) {
    user = await prisma.user.create({
      data: {
        name: payload.name,
        email: payload.email,
        image: payload.picture || "",
        isVerified: true,
        provider: "google",
        password: crypto.randomBytes(32).toString("hex"),
      },
    });
  } else if (payload.picture && user.image !== payload.picture) {
    user = await prisma.user.update({ where: { id: user.id }, data: { image: payload.picture } });
  }
  return sendAuth(req, res, user, 200, "Google login successful");
});
