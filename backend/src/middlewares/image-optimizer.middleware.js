// Optimisation now happens while streaming to MinIO (see lib/storage.js).
const optimizeImages = (req, res, next) => next();

module.exports = { optimizeImages };
