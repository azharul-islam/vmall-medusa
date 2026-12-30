import sharp from "sharp"
import {
  ProductImageError,
  buildUploadName,
  createProductImagePreview,
  processProductImage,
} from "../process"

const TRANSPARENT = { r: 0, g: 0, b: 0, alpha: 0 }
const SUBJECT = { r: 200, g: 30, b: 30, alpha: 1 }

async function transparentPng(
  width: number,
  height: number,
  subject?: { left: number; top: number; width: number; height: number }
): Promise<Buffer> {
  const base = sharp({
    create: { width, height, channels: 4, background: TRANSPARENT },
  })
  if (!subject) return base.png().toBuffer()
  const overlay = await sharp({
    create: {
      width: subject.width,
      height: subject.height,
      channels: 4,
      background: SUBJECT,
    },
  })
    .png()
    .toBuffer()
  return base
    .composite([
      { input: overlay, left: subject.left, top: subject.top },
    ])
    .png()
    .toBuffer()
}

async function circlePng(
  width: number,
  height: number,
  diameter: number
): Promise<Buffer> {
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">` +
    `<circle cx="${width / 2}" cy="${height / 2}" r="${diameter / 2}" fill="#c0392b"/></svg>`
  return sharp(Buffer.from(svg)).png().toBuffer()
}

async function noisePng(size: number): Promise<Buffer> {
  const raw = Buffer.allocUnsafe(size * size * 4)
  const radius = size / 2
  let state = 123456789
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      state = (state * 1103515245 + 12345) & 0x7fffffff
      const offset = (y * size + x) * 4
      raw[offset] = state & 0xff
      raw[offset + 1] = (state >> 8) & 0xff
      raw[offset + 2] = (state >> 16) & 0xff
      const dx = x - radius
      const dy = y - radius
      raw[offset + 3] = dx * dx + dy * dy <= radius * radius ? 255 : 0
    }
  }
  return sharp(raw, { raw: { width: size, height: size, channels: 4 } })
    .png()
    .toBuffer()
}

describe("processProductImage", () => {
  it("trims transparent margins tightly to the subject", async () => {
    const input = await transparentPng(600, 400, {
      left: 100,
      top: 60,
      width: 240,
      height: 180,
    })
    const result = await processProductImage(input)
    const meta = await sharp(result.data).metadata()

    expect(meta.format).toBe("webp")
    expect(result.width).toBe(240)
    expect(result.height).toBe(180)
    expect(meta.width).toBe(240)
    expect(meta.height).toBe(180)
    expect(result.sourceWidth).toBe(600)
    expect(result.sourceHeight).toBe(400)
    expect(result.quality).toBe(86)
    expect(result.bytes).toBe(result.data.length)
    expect(result.sha256).toHaveLength(64)
  })

  it("keeps wide and tall custom aspect ratios", async () => {
    const wide = await processProductImage(
      await transparentPng(800, 400, {
        left: 10,
        top: 10,
        width: 300,
        height: 100,
      })
    )
    expect([wide.width, wide.height]).toEqual([300, 100])

    const tall = await processProductImage(
      await transparentPng(400, 800, {
        left: 10,
        top: 10,
        width: 90,
        height: 270,
      })
    )
    expect([tall.width, tall.height]).toEqual([90, 270])
  })

  it("keeps transparency and preserves the subject shape", async () => {
    const input = await circlePng(400, 400, 200)
    const result = await processProductImage(input)
    const meta = await sharp(result.data).metadata()
    expect(meta.hasAlpha).toBe(true)
    expect(Math.abs(result.width - 200)).toBeLessThanOrEqual(2)
    expect(Math.abs(result.height - 200)).toBeLessThanOrEqual(2)

    const { data, info } = await sharp(result.data)
      .raw()
      .toBuffer({ resolveWithObject: true })
    expect(info.channels).toBe(4)
    // Corner is outside the circle, so alpha stays transparent.
    expect(data[3]).toBeLessThan(10)
    // Center is inside the circle, so it stays opaque.
    const center =
      (Math.floor(result.height / 2) * result.width +
        Math.floor(result.width / 2)) *
        4 +
      3
    expect(data[center]).toBeGreaterThan(245)
  })

  it("never upscales a small source", async () => {
    const input = await transparentPng(160, 100, {
      left: 20,
      top: 10,
      width: 120,
      height: 80,
    })
    const result = await processProductImage(input, { size: 2560 })
    expect([result.width, result.height]).toEqual([120, 80])
  })

  it("caps the longest side without changing the aspect ratio", async () => {
    const input = await transparentPng(1000, 600, {
      left: 0,
      top: 50,
      width: 1000,
      height: 500,
    })
    const result = await processProductImage(input, { size: 300 })
    expect(result.width).toBe(300)
    expect(Math.abs(result.height - 150)).toBeLessThanOrEqual(2)
  })

  it("rejects a JPEG without an alpha channel", async () => {
    const jpeg = await sharp({
      create: {
        width: 200,
        height: 150,
        channels: 3,
        background: SUBJECT,
      },
    })
      .jpeg()
      .toBuffer()
    await expect(processProductImage(jpeg)).rejects.toThrow(ProductImageError)
    await expect(processProductImage(jpeg)).rejects.toThrow(/alpha channel/)
  })

  it("rejects an alpha PNG that is actually fully opaque", async () => {
    const opaque = await sharp({
      create: {
        width: 200,
        height: 150,
        channels: 4,
        background: SUBJECT,
      },
    })
      .png()
      .toBuffer()
    await expect(processProductImage(opaque)).rejects.toThrow(
      /no transparent background/
    )
  })

  it("enforces upload, pixel and side limits", async () => {
    const input = await transparentPng(200, 150, {
      left: 10,
      top: 10,
      width: 100,
      height: 100,
    })
    await expect(
      processProductImage(input, { maxUploadBytes: 10 })
    ).rejects.toThrow(/upload limit/)
    await expect(
      processProductImage(input, { maxPixels: 1000 })
    ).rejects.toThrow(/pixel limit/)
    await expect(
      processProductImage(input, { maxSide: 100 })
    ).rejects.toThrow(/side/)
  })

  it("drops WebP quality down to the floor to fit the byte budget", async () => {
    const input = await noisePng(360)
    const generous = await processProductImage(input, {
      maxBytes: 10 * 1024 * 1024,
    })
    expect(generous.quality).toBe(86)

    const tight = await processProductImage(input, { maxBytes: 100 })
    expect(tight.quality).toBe(78)
    expect(tight.data.subarray(0, 4).toString("ascii")).toBe("RIFF")
    expect(tight.data.subarray(8, 12).toString("ascii")).toBe("WEBP")
  })
})

describe("createProductImagePreview", () => {
  it("renders a square PNG preview on the studio tile", async () => {
    const processed = await processProductImage(
      await transparentPng(400, 300, {
        left: 50,
        top: 50,
        width: 200,
        height: 150,
      })
    )
    const preview = await createProductImagePreview(processed.data, {
      size: 320,
    })
    const meta = await sharp(preview).metadata()
    expect(meta.format).toBe("png")
    expect(meta.width).toBe(320)
    expect(meta.height).toBe(320)
  })
})

describe("buildUploadName", () => {
  it("builds a sanitized content-addressed path", () => {
    expect(
      buildUploadName("prod_123", "Red Shoe!!.png", "abcdef1234567890")
    ).toBe("products/prod_123/red-shoe-abcdef12.webp")
  })

  it("sanitizes the product reference and trims long stems", () => {
    const name = buildUploadName(
      "../Bad Ref",
      `${"a".repeat(80)}.png`,
      "0123456789abcdef"
    )
    expect(name).toBe(`products/bad-ref/${"a".repeat(48)}-01234567.webp`)
  })
})
