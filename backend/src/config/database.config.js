const prisma = require("../lib/prisma");
const logger = require("./logger.config");
const { ensureBucket } = require("../lib/storage");

/** Connects PostgreSQL (Prisma) and makes sure the MinIO bucket exists. Exits if either is unreachable. */
const dbConnection = async () => {
  try {
    await prisma.$connect();
    logger.info("✅ PostgreSQL connected");
    console.log("✅ PostgreSQL connected");
    await ensureBucket();
    console.log("✅ MinIO bucket ready");
  } catch (error) {
    console.log(`❌ Startup failed: ${error}`);
    logger.error(`❌ Startup failed: ${error}`);
    process.exit(1);
  }
};

module.exports = dbConnection;
