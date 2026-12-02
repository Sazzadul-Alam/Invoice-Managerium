const jwt = require("jsonwebtoken");
const prisma = require("../lib/prisma");
const ErrorHandler = require("../helper/error.helper");

const authCheck = async (req, res, next) => {
  try {
    const h = req.headers.authorization;
    const token = h && h.startsWith("Bearer ") ? h.split(" ")[1] : "";
    if (!token) return next(new ErrorHandler("Unauthenticated!", 401));

    const { email } = jwt.verify(token, process.env.JWT_SECRET_KEY);
    const user = await prisma.user.findUnique({ where: { email } });
    if (!user) return next(new ErrorHandler("User not found", 404));
    if (user.status === "inactive") return next(new ErrorHandler("Your account is blocked!", 403));

    req.user = { ...user, _id: user.id }; // controllers use req.user._id
    next();
  } catch (error) {
    return next(new ErrorHandler("Unauthenticated!", 401));
  }
};

const roleCheck = (...roles) => (req, res, next) => {
  if (!roles.includes(req?.user?.role)) {
    return next(new ErrorHandler(`Forbidden! You don't have permission.`, 403));
  }
  next();
};

module.exports = { authCheck, roleCheck };
