// MinIO (S3-compatible) image storage. DB keeps the bare filename (same as before the migration);
// shape.js turns it into a public URL. Bucket policy allows anonymous GET on image/* only.
const Minio = require("minio");
const crypto = require("crypto");
const path = require("path");
const sharp = require("sharp");

const BUCKET = process.env.MINIO_BUCKET || "memobook-uploads";
const client = new Minio.Client({
  endPoint: process.env.MINIO_ENDPOINT || "localhost",
  port: Number(process.env.MINIO_PORT || 9000),
  useSSL: process.env.MINIO_USE_SSL === "true",
  accessKey: process.env.MINIO_ACCESS_KEY || "minioadmin",
  secretKey: process.env.MINIO_SECRET_KEY || "minioadmin",
});

async function ensureBucket() {
  if (!(await client.bucketExists(BUCKET))) await client.makeBucket(BUCKET);
  await client.setBucketPolicy(
    BUCKET,
    JSON.stringify({
      Version: "2012-10-17",
      Statement: [
        { Effect: "Allow", Principal: { AWS: ["*"] }, Action: ["s3:GetObject"], Resource: [`arn:aws:s3:::${BUCKET}/image/*`] },
      ],
    })
  );
}

const keyOf = (name) => `image/${name}`;

// Same optimisation the old image-optimizer middleware did (max 1920px, quality 80); falls back to the raw bytes.
async function optimize(buffer, mimetype) {
  try {
    let p = sharp(buffer).resize({ width: 1920, height: 1920, fit: "inside", withoutEnlargement: true });
    if (mimetype === "image/jpeg") p = p.jpeg({ quality: 80, mozjpeg: true });
    else if (mimetype === "image/png") p = p.png({ quality: 80, compressionLevel: 8 });
    else if (mimetype === "image/webp") p = p.webp({ quality: 80 });
    else return buffer;
    return await p.toBuffer();
  } catch {
    return buffer;
  }
}

async function putImage(buffer, originalname, mimetype) {
  buffer = await optimize(buffer, mimetype);
  const name = crypto.randomUUID() + path.extname(originalname || "").toLowerCase();
  await client.putObject(BUCKET, keyOf(name), buffer, buffer.length, { "Content-Type": mimetype || "application/octet-stream" });
  return name;
}

// Never throws: a missing object must not break a delete/update request.
async function removeImage(name) {
  if (!name || name.startsWith("http")) return;
  try {
    await client.removeObject(BUCKET, keyOf(name));
  } catch (e) {
    console.warn("[storage] remove failed:", name, e.message);
  }
}

// multer storage engine: streams straight to MinIO and sets file.filename (like diskStorage did).
const multerStorage = {
  _handleFile(req, file, cb) {
    const chunks = [];
    file.stream.on("data", (c) => chunks.push(c));
    file.stream.on("error", cb);
    file.stream.on("end", async () => {
      try {
        const buf = Buffer.concat(chunks);
        const filename = await putImage(buf, file.originalname, file.mimetype);
        cb(null, { filename, size: buf.length });
      } catch (e) {
        cb(e);
      }
    });
  },
  _removeFile(req, file, cb) {
    removeImage(file.filename).then(() => cb(null));
  },
};

module.exports = { ensureBucket, putImage, removeImage, multerStorage, BUCKET };
