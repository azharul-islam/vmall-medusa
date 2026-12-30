import { buildDropoff, normalizePhone } from "../dropoff"

function baseOrder(overrides: any = {}) {
  const { shipping_address: shippingOverrides, ...rest } = overrides
  return {
    email: " buyer@example.com ",
    shipping_address: {
      first_name: " Ada ",
      last_name: " Lovelace ",
      phone: " +974 5555 5555 ",
      country_code: " QA ",
      address_1: " 1 Main St ",
      address_2: " Apt 2 ",
      city: " Doha ",
      province: " Al Rayyan ",
      metadata: {
        notes: " Call on arrival ",
        latitude: "25.28",
        longitude: 51.53,
      },
      ...shippingOverrides,
    },
    ...rest,
  }
}

describe("normalizePhone", () => {
  it("normalizes a local 8-digit QA number to +974", () => {
    expect(normalizePhone("5555 1234", "qa")).toBe("+97455551234")
    expect(normalizePhone("(5555) 1234", "qa")).toBe("+97455551234")
  })

  it("normalizes 00-prefixed numbers, strips formatting and keeps + numbers", () => {
    expect(normalizePhone("00974 5555 1234", "qa")).toBe("+97455551234")
    expect(normalizePhone("+974 (5555) 1234", "qa")).toBe("+97455551234")
    expect(normalizePhone(" +974-5555.1234 ", "qa")).toBe("+97455551234")
    expect(normalizePhone("+1 415 555 2671", "us")).toBe("+14155552671")
  })

  it("rejects bare non-QA numbers, short numbers and malformed values", () => {
    expect(normalizePhone("33123456", "fr")).toBeNull()
    expect(normalizePhone("33123456", "")).toBeNull()
    expect(normalizePhone("+974 333333", "qa")).toBeNull()
    expect(normalizePhone("5555123", "qa")).toBeNull()
    expect(normalizePhone("+0123456789", "us")).toBeNull()
    expect(normalizePhone("+1234567", "us")).toBeNull()
    expect(normalizePhone("abc", "qa")).toBeNull()
    expect(normalizePhone("", "qa")).toBeNull()
    expect(normalizePhone(null, "qa")).toBeNull()
  })
})

describe("buildDropoff", () => {
  it("maps shipping address fields, metadata notes and coords", () => {
    const { dropoff, missing } = buildDropoff(baseOrder())
    expect(missing).toEqual([])
    expect(dropoff).toEqual({
      name: "Ada Lovelace",
      phone: "+97455555555",
      address: "1 Main St, Apt 2",
      area: "Doha",
      notes: "Call on arrival",
      lat: 25.28,
      lng: 51.53,
    })
  })

  it("normalizes a local QA phone and 00-prefixed phone from the order address", () => {
    const local = buildDropoff(
      baseOrder({ shipping_address: { phone: "5555 1234", country_code: "qa" } })
    )
    expect(local.missing).toEqual([])
    expect(local.dropoff?.phone).toBe("+97455551234")

    const prefixed = buildDropoff(
      baseOrder({
        shipping_address: { phone: "00974 5555 1234", country_code: "qa" },
      })
    )
    expect(prefixed.missing).toEqual([])
    expect(prefixed.dropoff?.phone).toBe("+97455551234")
  })

  it("marks phone missing for a bare non-QA number or a too-short number", () => {
    const bare = buildDropoff(
      baseOrder({
        shipping_address: { phone: "33123456", country_code: "fr" },
      })
    )
    expect(bare.dropoff).toBeNull()
    expect(bare.missing).toEqual(["phone"])

    const short = buildDropoff(
      baseOrder({
        shipping_address: { phone: "+974 333333", country_code: "qa" },
      })
    )
    expect(short.dropoff).toBeNull()
    expect(short.missing).toEqual(["phone"])
  })


  it("falls back to email when name parts are empty and province for area", () => {
    const { dropoff } = buildDropoff(
      baseOrder({
        shipping_address: {
          first_name: " ",
          last_name: "",
          phone: "+974 5555 1234",
          address_1: "Street",
          address_2: "",
          city: "",
          province: "Province",
          metadata: { latitude: 0, longitude: 0 },
        },
      })
    )
    expect(dropoff?.name).toBe("buyer@example.com")
    expect(dropoff?.area).toBe("Province")
    expect(dropoff?.address).toBe("Street")
    expect(dropoff?.notes).toBeNull()
    expect(dropoff?.lat).toBe(0)
    expect(dropoff?.lng).toBe(0)
  })

  it("reports missing required fields and returns null dropoff", () => {
    const { dropoff, missing } = buildDropoff({
      email: " ",
      shipping_address: {
        first_name: "",
        last_name: "",
        phone: " ",
        address_1: "",
        address_2: " ",
        city: "",
        province: "",
        metadata: {},
      },
    })
    expect(dropoff).toBeNull()
    expect(missing).toEqual([
      "name",
      "phone",
      "address",
      "area",
      "lat",
      "lng",
    ])
  })

  it("reports missing coordinate fields individually", () => {
    const { dropoff, missing } = buildDropoff(
      baseOrder({
        shipping_address: {
          metadata: { latitude: 25.3 },
        },
      })
    )
    expect(dropoff).toBeNull()
    expect(missing).toEqual(["lng"])
  })

  it("rejects out-of-range coordinates as missing", () => {
    const { missing } = buildDropoff(
      baseOrder({
        shipping_address: {
          metadata: { latitude: 91, longitude: -181 },
        },
      })
    )
    expect(missing).toEqual(["lat", "lng"])
  })

  it("applies override values, trims strings and accepts valid coords", () => {
    const { dropoff, missing } = buildDropoff(baseOrder(), {
      name: "  Grace Hopper ",
      phone: " +974 5555 1234 ",
      address: " Override St ",
      area: " West Bay ",
      notes: "  Leave at door ",
      lat: 25.5,
      lng: 51.4,
    })
    expect(missing).toEqual([])
    expect(dropoff).toEqual({
      name: "Grace Hopper",
      phone: "+97455551234",
      address: "Override St",
      area: "West Bay",
      notes: "Leave at door",
      lat: 25.5,
      lng: 51.4,
    })
  })

  it("normalizes override phone with the order country and rejects an invalid override phone", () => {
    const local = buildDropoff(baseOrder(), { phone: "5555 1234" })
    expect(local.missing).toEqual([])
    expect(local.dropoff?.phone).toBe("+97455551234")

    const prefixed = buildDropoff(baseOrder(), { phone: "00974 5555 1234" })
    expect(prefixed.missing).toEqual([])
    expect(prefixed.dropoff?.phone).toBe("+97455551234")

    const invalid = buildDropoff(baseOrder(), { phone: "999" })
    expect(invalid.dropoff).toBeNull()
    expect(invalid.missing).toEqual(["phone"])

    const short = buildDropoff(baseOrder(), { phone: "+974 333333" })
    expect(short.dropoff).toBeNull()
    expect(short.missing).toEqual(["phone"])
  })

  it("ignores invalid override coords (keeps existing or marks missing) and empty override resets missing", () => {
    const { dropoff, missing } = buildDropoff(baseOrder(), {
      lat: 200,
      lng: "not-a-number",
      name: " ",
    })
    expect(dropoff).toBeNull()
    expect(missing).toEqual(["name"])

    const noMeta = buildDropoff(
      baseOrder({ shipping_address: { metadata: {} } }),
      { lat: 95, lng: 190 }
    )
    expect(noMeta.dropoff).toBeNull()
    expect(noMeta.missing).toEqual(["lat", "lng"])
  })

  it("accepts null override notes and ignores non-string notes", () => {
    const { dropoff } = buildDropoff(baseOrder(), { notes: null })
    expect(dropoff?.notes).toBeNull()
    const { dropoff: dropoff2 } = buildDropoff(
      baseOrder({ shipping_address: { metadata: { latitude: 1, longitude: 2, notes: 42 } } })
    )
    expect(dropoff2?.notes).toBeNull()
  })
})
