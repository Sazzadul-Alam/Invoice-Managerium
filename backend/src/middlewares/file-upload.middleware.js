const multer = require("multer");
const { multerStorage } = require("../lib/storage");

// Files go straight to MinIO (see lib/storage.js); req.file(s).filename is the stored object name.
const make = (maxBytes, field, ext, msg) =>
  multer({
    storage: multerStorage,
    limits: { fileSize: maxBytes },
    fileFilter(req, file, cb) {
      if (file.fieldname === field && !file.originalname.match(ext)) return cb(new Error(msg));
      cb(null, true);
    },
  });

module.exports = {
  avatarUpload: make(5000000, "avatar", /\.(jpg|jpeg|png)$/i, "Unsupported image format!"),
  imageUpload: make(20000000, "image", /\.(jpg|jpeg|png|svg)$/i, "Unsupported image format!"),
  imagesUpload: make(20000000, "images", /\.(jpg|jpeg|png)$/i, "Unsupported image format!"),
};
