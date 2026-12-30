import fs from "node:fs"
import path from "node:path"
import { parseArgs } from "node:util"
import type { ExecArgs } from "@medusajs/framework/types"
import {
  DEFAULT_PRODUCT_IMAGE_OPTIONS,
  ProductImageError,
  buildUploadName,
  createProductImagePreview,
  processProductImage,
  type ProcessedProductImage,
} from "../utils/product-image/process"

interface CliOptions {
  product?: string
  dryRun: boolean
  out: string
  replace: boolean
  thumbnail: boolean
  size: number
  quality: number
  maxBytes: number
  alphaThreshold: number
  files: string[]
}

interface ProcessedFile {
  file: string
  uploadName: string
  image: ProcessedProductImage
}

const DEFAULT_OUT_DIR = "uploads/product-images"

function parseCliArgs(argv: string[]): CliOptions {
  let parsed
  try {
    parsed = parseArgs({
      args: argv,
      options: {
        product: { type: "string" },
        "dry-run": { type: "boolean", default: false },
        out: { type: "string" },
        replace: { type: "boolean", default: false },
        thumbnail: { type: "boolean", default: false },
        size: { type: "string" },
        quality: { type: "string" },
        "max-bytes": { type: "string" },
        "alpha-threshold": { type: "string" },
      },
      allowPositionals: true,
    })
  } catch (error) {
    throw new Error(
      `${error instanceof Error ? error.message : String(error)}\nUsage: npm run product-images -- --product <id|handle> <images...>\n       npm run product-images -- --dry-run [--out <dir>] <images...>`
    )
  }

  const values = parsed.values
  const numeric = (
    raw: string | undefined,
    flag: string,
    fallback: number
  ): number => {
    if (raw === undefined) return fallback
    const value = Number(raw)
    if (!Number.isFinite(value) || value <= 0 || !Number.isInteger(value)) {
      throw new Error(`${flag} must be a positive integer, got "${raw}"`)
    }
    return value
  }

  return {
    product: values.product,
    dryRun: Boolean(values["dry-run"]),
    out: path.resolve(process.cwd(), values.out ?? DEFAULT_OUT_DIR),
    replace: Boolean(values.replace),
    thumbnail: Boolean(values.thumbnail),
    size: numeric(values.size, "--size", DEFAULT_PRODUCT_IMAGE_OPTIONS.size),
    quality: numeric(
      values.quality,
      "--quality",
      DEFAULT_PRODUCT_IMAGE_OPTIONS.quality
    ),
    maxBytes: numeric(
      values["max-bytes"],
      "--max-bytes",
      DEFAULT_PRODUCT_IMAGE_OPTIONS.maxBytes
    ),
    alphaThreshold: numeric(
      values["alpha-threshold"],
      "--alpha-threshold",
      DEFAULT_PRODUCT_IMAGE_OPTIONS.alphaThreshold
    ),
    files: parsed.positionals,
  }
}

function assertInputFiles(files: string[]): string[] {
  if (files.length === 0) {
    throw new Error(
      "no image files given\nUsage: npm run product-images -- --product <id|handle> <images...>"
    )
  }
  return files.map((file) => {
    const resolved = path.resolve(process.cwd(), file)
    let stat: fs.Stats
    try {
      stat = fs.statSync(resolved)
    } catch {
      throw new Error(`image file not found: ${file}`)
    }
    if (!stat.isFile()) throw new Error(`not a file: ${file}`)
    return resolved
  })
}

async function processFiles(
  options: CliOptions,
  productRef: string
): Promise<ProcessedFile[]> {
  const files = assertInputFiles(options.files)
  const processed: ProcessedFile[] = []
  for (const file of files) {
    const input = fs.readFileSync(file)
    let image: ProcessedProductImage
    try {
      image = await processProductImage(input, {
        size: options.size,
        quality: options.quality,
        maxBytes: options.maxBytes,
        alphaThreshold: options.alphaThreshold,
      })
    } catch (error) {
      if (error instanceof ProductImageError) {
        throw new Error(`${path.basename(file)}: ${error.message}`)
      }
      throw error
    }
    const uploadName = buildUploadName(
      productRef,
      path.basename(file),
      image.sha256
    )
    processed.push({ file, uploadName, image })
    console.log(
      `${path.basename(file)}: ${image.sourceWidth}x${image.sourceHeight} -> ` +
        `${image.width}x${image.height} (${(image.width / image.height).toFixed(2)}:1), ` +
        `${image.bytes} bytes, q${image.quality}`
    )
  }
  return processed
}

async function writeDryRunOutputs(
  processed: ProcessedFile[],
  outDir: string
): Promise<void> {
  fs.mkdirSync(outDir, { recursive: true })
  for (const item of processed) {
    const stem = path.basename(item.uploadName, ".webp")
    const webpPath = path.join(outDir, `${stem}.webp`)
    const previewPath = path.join(outDir, `${stem}.preview.png`)
    fs.writeFileSync(webpPath, item.image.data)
    fs.writeFileSync(previewPath, await createProductImagePreview(item.image.data))
    console.log(`  wrote ${webpPath}`)
    console.log(`  wrote ${previewPath}`)
  }
}

/** Runs conversion-only previews without a Medusa container, database or S3. */
export async function runStandalone(argv: string[]): Promise<void> {
  const options = parseCliArgs(argv)
  if (!options.dryRun) {
    throw new Error(
      "standalone mode only supports --dry-run; run the upload through `npm run product-images -- --product <id|handle> ...`"
    )
  }
  const processed = await processFiles(options, options.product ?? "preview")
  await writeDryRunOutputs(processed, options.out)
  console.log(`Dry run complete: ${processed.length} image(s) in ${options.out}`)
}

function requireS3Env(): void {
  const required = [
    "S3_FILE_URL",
    "S3_ACCESS_KEY_ID",
    "S3_SECRET_ACCESS_KEY",
    "S3_BUCKET",
    "S3_ENDPOINT",
  ]
  const missing = required.filter((key) => !process.env[key])
  if (missing.length > 0) {
    throw new Error(
      `S3 storage is not configured; set ${missing.join(", ")} in the backend .env (or deployment env) before uploading images`
    )
  }
}

interface ProductImageRow {
  id?: string
  url: string
}

interface ProductRow {
  id: string
  handle?: string | null
  thumbnail?: string | null
  images?: ProductImageRow[] | null
}

async function runUpload(container: ExecArgs["container"], options: CliOptions) {
  if (!options.product) {
    throw new Error(
      "missing --product <id|handle>\nUsage: npm run product-images -- --product <id|handle> <images...>"
    )
  }
  if (options.dryRun) {
    const processed = await processFiles(options, options.product)
    await writeDryRunOutputs(processed, options.out)
    console.log(`Dry run complete: ${processed.length} image(s) in ${options.out}`)
    return
  }

  requireS3Env()

  const productRef = options.product
  const processed = await processFiles(options, productRef)

  const { ContainerRegistrationKeys, Modules } = await import(
    "@medusajs/framework/utils"
  )
  const { updateProductsWorkflow } = await import(
    "@medusajs/medusa/core-flows"
  )
  const query = container.resolve(ContainerRegistrationKeys.QUERY)
  const isId = /^prod_/.test(productRef)
  const { data } = await query.graph({
    entity: "product",
    fields: ["id", "handle", "thumbnail", "images.id", "images.url"],
    filters: isId ? { id: productRef } : { handle: productRef },
  })
  const product = (data?.[0] as ProductRow | undefined) ?? undefined
  if (!product) {
    throw new Error(`product not found: ${productRef}`)
  }

  const fileService = container.resolve(Modules.FILE)
  const uploaded: Array<{ key: string; url: string }> = []
  try {
    for (const item of processed) {
      const file = await fileService.createFiles({
        filename: item.uploadName,
        mimeType: "image/webp",
        content: item.image.data.toString("base64"),
      })
      uploaded.push({ key: file.id, url: file.url })
      console.log(`  uploaded ${item.uploadName} -> ${file.url}`)
    }

    const newImages = uploaded.map((file) => ({ url: file.url }))
    const existingImages = (product.images ?? []).map((image) => ({
      id: image.id,
      url: image.url,
    }))
    const images = options.replace
      ? newImages
      : [...existingImages, ...newImages]
    const currentThumbnail = product.thumbnail?.trim() || null
    const thumbnail =
      options.replace || options.thumbnail || !currentThumbnail
        ? uploaded[0].url
        : currentThumbnail

    await updateProductsWorkflow(container).run({
      input: {
        products: [
          {
            id: product.id,
            images,
            thumbnail,
          },
        ],
      },
    })

    console.log(`Updated product ${product.id} (${product.handle ?? "no handle"})`)
    console.log(`  images: ${images.length} (${newImages.length} new)`)
    console.log(`  thumbnail: ${thumbnail}`)
  } catch (error) {
    if (uploaded.length > 0) {
      try {
        await fileService.deleteFiles(uploaded.map((file) => file.key))
      } catch (cleanupError) {
        console.warn(
          `failed to clean up uploaded images: ${
            cleanupError instanceof Error
              ? cleanupError.message
              : String(cleanupError)
          }`
        )
      }
    }
    throw error
  }
}

export default async function uploadProductImages({
  container,
  args,
}: ExecArgs) {
  const options = parseCliArgs(args ?? [])
  await runUpload(container, options)
}

if (require.main === module) {
  runStandalone(process.argv.slice(2)).catch((error) => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  })
}
