import { loadEnv, defineConfig } from '@medusajs/framework/utils'

loadEnv(process.env.NODE_ENV || 'development', process.cwd())

// `medusa build` loads the config without runtime secrets; only enforce them at runtime.
const isBuild = process.argv.includes("build") || process.env.npm_lifecycle_event === "build"
if (!isBuild) {
  if (!process.env.JWT_SECRET) {
    throw new Error("JWT_SECRET environment variable is required but not set")
  }
  if (!process.env.COOKIE_SECRET) {
    throw new Error("COOKIE_SECRET environment variable is required but not set")
  }
}

module.exports = defineConfig({
  projectConfig: {
    databaseUrl: process.env.DATABASE_URL,
    redisUrl: process.env.REDIS_URL,
    http: {
      storeCors: process.env.STORE_CORS!,
      adminCors: process.env.ADMIN_CORS!,
      authCors: process.env.AUTH_CORS!,
      jwtSecret: process.env.JWT_SECRET!,
      cookieSecret: process.env.COOKIE_SECRET!,
      authMethodsPerActor: {
        user: ["emailpass"],
        vendor: ["emailpass"],
        customer: ["emailpass"],
      },
    }
  },
  modules: [
    {
      resolve: "./src/modules/marketplace",
    },
    {
      resolve: "@medusajs/medusa/file",
      options: {
        providers: [
          {
            resolve: "@medusajs/file-s3",
            id: "s3",
            options: {
              file_url: process.env.S3_FILE_URL,
              access_key_id: process.env.S3_ACCESS_KEY_ID,
              secret_access_key: process.env.S3_SECRET_ACCESS_KEY,
              region: "auto", // Required for Cloudflare R2
              bucket: process.env.S3_BUCKET,
              endpoint: process.env.S3_ENDPOINT,
            },
          },
        ],
      },
    },
  ],
  plugins: [
    {
      resolve: "@medusajs/loyalty-plugin",
      options: {},
    },
  ]
})
