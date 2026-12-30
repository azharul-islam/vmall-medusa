import { createHash } from "node:crypto"
import path from "node:path"
import sharp from "sharp"

/**
 * Product image processing policy, ported from the Washingtonia catalogue
 * imaging module: validate limits, EXIF-transpose, flatten/convert to sRGB,
 * strip metadata, never upscale, and step WebP quality down towards a byte
 * budget.
 *
 * Product sources must already be transparent cutouts. This module trims to
 * the subject's alpha bounding box and keeps the subject's natural aspect
 * ratio; the app supplies padding wherever the image is displayed.
 */

export class ProductImageError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "ProductImageError"
  }
}

export const DEFAULT_PRODUCT_IMAGE_OPTIONS = {
  /** Maximum edge of the trimmed output in pixels. Never upscales. */
  size: 2560,
  quality: 86,
  qualityFloor: 78,
  maxBytes: 2 * 1024 * 1024,
  /** Alpha values at or below this (0-255) count as transparent for trimming. */
  alphaThreshold: 8,
  maxUploadBytes: 50 * 1024 * 1024,
  maxPixels: 80_000_000,
  maxSide: 12_000,
} as const

/** Alpha at or above this across the whole image means there is no cutout. */
const OPAQUE_ALPHA_FLOOR = 250
const WEBP_EFFORT = 6
const QUALITY_STEP = 3

export const STUDIO_TILE_COLOR = "#f4f4f2"

export interface ProcessProductImageOptions {
  size?: number
  quality?: number
  qualityFloor?: number
  maxBytes?: number
  alphaThreshold?: number
  maxUploadBytes?: number
  maxPixels?: number
  maxSide?: number
}

export interface ProcessedProductImage {
  data: Buffer
  /** Trimmed output dimensions (subject aspect ratio preserved). */
  width: number
  height: number
  /** Oriented source dimensions before trimming/scaling. */
  sourceWidth: number
  sourceHeight: number
  quality: number
  bytes: number
  sha256: string
}

export interface PreviewOptions {
  /** Square preview edge in pixels (default 640). */
  size?: number
  /** Padding around the cutout as a fraction of the shortest side. */
  paddingFraction?: number
  backgroundColor?: string
}

function resolvedValue(
  value: number | undefined,
  fallback: number,
  name: string,
  { min = 0, integer = true } = {}
): number {
  if (value === undefined) return fallback
  if (!Number.isFinite(value) || value < min || (integer && !Number.isInteger(value))) {
    throw new ProductImageError(`invalid ${name}: ${value}`)
  }
  return value
}

export async function processProductImage(
  input: Buffer,
  options: ProcessProductImageOptions = {}
): Promise<ProcessedProductImage> {
  const size = resolvedValue(
    options.size,
    DEFAULT_PRODUCT_IMAGE_OPTIONS.size,
    "size",
    { min: 1 }
  )
  const quality = resolvedValue(
    options.quality,
    DEFAULT_PRODUCT_IMAGE_OPTIONS.quality,
    "quality",
    { min: 1 }
  )
  const qualityFloor = Math.min(
    quality,
    resolvedValue(
      options.qualityFloor,
      DEFAULT_PRODUCT_IMAGE_OPTIONS.qualityFloor,
      "qualityFloor",
      { min: 1 }
    )
  )
  const maxBytes = resolvedValue(
    options.maxBytes,
    DEFAULT_PRODUCT_IMAGE_OPTIONS.maxBytes,
    "maxBytes",
    { min: 1 }
  )
  const alphaThreshold = resolvedValue(
    options.alphaThreshold,
    DEFAULT_PRODUCT_IMAGE_OPTIONS.alphaThreshold,
    "alphaThreshold",
    { min: 0, integer: true }
  )
  if (alphaThreshold > 255) {
    throw new ProductImageError(`invalid alphaThreshold: ${alphaThreshold}`)
  }
  const maxUploadBytes = resolvedValue(
    options.maxUploadBytes,
    DEFAULT_PRODUCT_IMAGE_OPTIONS.maxUploadBytes,
    "maxUploadBytes",
    { min: 1 }
  )
  const maxPixels = resolvedValue(
    options.maxPixels,
    DEFAULT_PRODUCT_IMAGE_OPTIONS.maxPixels,
    "maxPixels",
    { min: 1 }
  )
  const maxSide = resolvedValue(
    options.maxSide,
    DEFAULT_PRODUCT_IMAGE_OPTIONS.maxSide,
    "maxSide",
    { min: 1 }
  )

  if (!Buffer.isBuffer(input) || input.length === 0) {
    throw new ProductImageError("the image is empty")
  }
  if (input.length > maxUploadBytes) {
    throw new ProductImageError(
      `image is ${input.length} bytes, above the ${maxUploadBytes}-byte upload limit`
    )
  }

  let probe: sharp.Metadata
  try {
    probe = await sharp(input, { failOn: "error", limitInputPixels: false }).metadata()
  } catch (error) {
    throw new ProductImageError(`cannot read image: ${errorMessage(error)}`)
  }
  const probeWidth = probe.width ?? 0
  const probeHeight = probe.height ?? 0
  if (probeWidth < 1 || probeHeight < 1) {
    throw new ProductImageError("image has no pixels")
  }
  if (probeWidth * probeHeight > maxPixels) {
    throw new ProductImageError(
      `image is ${probeWidth}x${probeHeight} (${probeWidth * probeHeight} pixels), above the ${maxPixels}-pixel limit`
    )
  }
  if (Math.max(probeWidth, probeHeight) > maxSide) {
    throw new ProductImageError(
      `image side ${Math.max(probeWidth, probeHeight)} px is above the ${maxSide}-px limit`
    )
  }
  if (!probe.hasAlpha) {
    throw new ProductImageError(
      "source image has no alpha channel; remove the background first and upload a transparent PNG or WebP"
    )
  }

  // EXIF transpose first, then cap the longest side without upscaling.
  let raw: { data: Buffer; info: sharp.OutputInfo }
  try {
    raw = await sharp(input, { failOn: "error", limitInputPixels: false })
      .rotate()
      .toColourspace("srgb")
      .resize({
        width: size,
        height: size,
        fit: "inside",
        withoutEnlargement: true,
      })
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true })
  } catch (error) {
    throw new ProductImageError(`cannot decode image: ${errorMessage(error)}`)
  }

  const { data, info } = raw
  if (info.channels !== 4) {
    throw new ProductImageError(
      `expected an RGBA buffer after alpha handling, got ${info.channels} channels`
    )
  }

  const bbox = alphaBounds(data, info.width, info.height, alphaThreshold)
  if (!bbox.visible) {
    throw new ProductImageError("no visible subject found in the image's alpha channel")
  }
  if (!bbox.transparent) {
    throw new ProductImageError(
      "source image has no transparent background; remove the background first and upload a transparent PNG or WebP"
    )
  }

  const cropped = cropRgba(data, info.width, bbox)
  const croppedBase = sharp(cropped, {
    raw: { width: bbox.width, height: bbox.height, channels: 4 },
  })

  let best: { data: Buffer; quality: number } | null = null
  let current = quality
  while (true) {
    const encoded = await croppedBase
      .clone()
      .webp({
        quality: current,
        effort: WEBP_EFFORT,
        alphaQuality: 100,
        smartSubsample: true,
      })
      .toBuffer()
    best = { data: encoded, quality: current }
    if (encoded.length <= maxBytes || current <= qualityFloor) break
    current = Math.max(qualityFloor, current - QUALITY_STEP)
  }

  const result = best!
  const orientedSource = sourceDimensions(probe)
  return {
    data: result.data,
    width: bbox.width,
    height: bbox.height,
    sourceWidth: orientedSource.width,
    sourceHeight: orientedSource.height,
    quality: result.quality,
    bytes: result.data.length,
    sha256: createHash("sha256").update(result.data).digest("hex"),
  }
}

/**
 * Renders the trimmed cutout on a light studio tile with the app's padded
 * contain framing so an operator/agent can inspect the cutout and padding.
 */
export async function createProductImagePreview(
  data: Buffer,
  options: PreviewOptions = {}
): Promise<Buffer> {
  const size = Math.max(64, Math.min(Math.round(options.size ?? 640), 4096))
  const paddingFraction = Math.min(
    Math.max(options.paddingFraction ?? 0.1, 0),
    0.45
  )
  const backgroundColor = options.backgroundColor ?? STUDIO_TILE_COLOR
  const inner = Math.max(1, Math.round(size * (1 - 2 * paddingFraction)))
  const resized = await sharp(data)
    .resize(inner, inner, { fit: "inside" })
    .png()
    .toBuffer()
  return sharp({
    create: {
      width: size,
      height: size,
      channels: 4,
      background: backgroundColor,
    },
  })
    .composite([{ input: resized, gravity: "center" }])
    .png()
    .toBuffer()
}

/** Content-addressed upload key under the product's folder. */
export function buildUploadName(
  productRef: string,
  originalFilename: string,
  sha256: string
): string {
  const ref = pathSegment(productRef) || "product"
  const original = path.basename(originalFilename)
  const stem = pathSegment(path.basename(original, path.extname(original))) || "image"
  const hash = sha256.slice(0, 8)
  return `products/${ref}/${stem.slice(0, 48)}-${hash}.webp`
}

function pathSegment(value: string): string {
  return (
    value
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "") || ""
  )
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function sourceDimensions(probe: sharp.Metadata): {
  width: number
  height: number
} {
  const width = probe.width ?? 0
  const height = probe.height ?? 0
  const orientation = probe.orientation ?? 1
  // EXIF orientations 5-8 rotate the image 90 degrees.
  return orientation >= 5
    ? { width: height, height: width }
    : { width, height }
}

interface AlphaBounds {
  left: number
  top: number
  width: number
  height: number
  visible: boolean
  transparent: boolean
}

function alphaBounds(
  data: Buffer,
  width: number,
  height: number,
  threshold: number
): AlphaBounds {
  let left = width
  let top = height
  let right = -1
  let bottom = -1
  let minAlpha = 255
  for (let y = 0; y < height; y++) {
    let offset = (y * width) * 4 + 3
    for (let x = 0; x < width; x++, offset += 4) {
      const alpha = data[offset]
      if (alpha < minAlpha) minAlpha = alpha
      if (alpha > threshold) {
        if (x < left) left = x
        if (x > right) right = x
        if (y < top) top = y
        if (y > bottom) bottom = y
      }
    }
  }
  const visible = right >= left && bottom >= top
  return {
    left,
    top,
    width: visible ? right - left + 1 : 0,
    height: visible ? bottom - top + 1 : 0,
    visible,
    transparent: minAlpha < OPAQUE_ALPHA_FLOOR,
  }
}

function cropRgba(
  data: Buffer,
  width: number,
  bounds: AlphaBounds
): Buffer {
  const cropped = Buffer.allocUnsafe(bounds.width * bounds.height * 4)
  const rowBytes = bounds.width * 4
  for (let row = 0; row < bounds.height; row++) {
    const sourceStart = ((bounds.top + row) * width + bounds.left) * 4
    data.copy(
      cropped,
      row * rowBytes,
      sourceStart,
      sourceStart + rowBytes
    )
  }
  return cropped
}
