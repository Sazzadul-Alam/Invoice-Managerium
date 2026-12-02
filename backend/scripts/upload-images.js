// Uploads every file in a folder to MinIO under image/ (keeps filenames, so DB values stay valid).
// Usage (inside the api container): node scripts/upload-images.js /tmp/images
require("dotenv").config();
const fs = require("fs");
const path = require("path");
const mime = require("mime-types");
const { BUCKET } = require("../src/lib/storage");
const Minio = require("minio");

const dir = process.argv[2];
if (!dir) throw new Error("usage: node scripts/upload-images.js <folder>");
const c = new Minio.Client({
  endPoint: process.env.MINIO_ENDPOINT || "localhost", port: Number(process.env.MINIO_PORT || 9000),
  useSSL: process.env.MINIO_USE_SSL === "true", accessKey: process.env.MINIO_ACCESS_KEY, secretKey: process.env.MINIO_SECRET_KEY,
});
(async () => {
  const files = fs.readdirSync(dir).filter((f) => fs.statSync(path.join(dir, f)).isFile());
  let ok = 0;
  for (const f of files) {
    await c.fPutObject(BUCKET, `image/${f}`, path.join(dir, f), { "Content-Type": mime.lookup(f) || "application/octet-stream" });
    ok++;
  }
  console.log(`uploaded ${ok}/${files.length}`);
})().catch((e) => { console.error(e); process.exit(1); });
