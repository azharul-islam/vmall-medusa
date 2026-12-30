import { buildFleetOrderPayload } from "../payload"

const emptyOrigin = {
  source: "none" as const,
  mall_id: null,
  mall_name: null,
  floor: null,
  unit_number: null,
  address: null,
  lat: null,
  lng: null,
}

function validOrder(overrides: any = {}) {
  return {
    id: "order_1",
    display_id: 101,
    email: "buyer@example.com",
    currency_code: " USD ",
    status: "pending",
    metadata: {},
    created_at: "2026-01-01T00:00:00Z",
    total: 100,
    shipping_address: {
      first_name: "Ada",
      last_name: "Lovelace",
      phone: "+97455551234",
      address_1: "1 Main St",
      address_2: "",
      city: "Doha",
      province: "",
      metadata: { latitude: 25.28, longitude: 51.53 },
    },
    items: [],
    ...overrides,
  }
}

function group(overrides: any = {}) {
  return {
    shop: { id: "shop_1", name: "Shop One", commission_rate: 0.1 },
    total: 50,
    items: [
      {
        product_id: "prod_1",
        variant_id: "variant_1",
        product_title: "Product Title",
        title: "Item Title",
        variant_title: "Large",
        variant_sku: "SKU-1",
        quantity: 2,
        thumbnail: "https://img/thumb.jpg",
      },
    ],
    ...overrides,
  }
}

describe("buildFleetOrderPayload", () => {
  it("builds the exact payload shape with stringified display id and lowercased currency", () => {
    const { payload, missing } = buildFleetOrderPayload({
      order: validOrder(),
      groups: [group()],
      originsByShopId: {
        shop_1: {
          source: "mall_shop",
          mall_id: "mall_1",
          mall_name: "Mall",
          floor: "1",
          unit_number: "1-A",
          address: "Mall Address",
          lat: 25.1,
          lng: 51.2,
        },
      },
    })

    expect(missing).toEqual([])
    expect(payload).toEqual({
      order_id: "order_1",
      order_display_id: "101",
      currency_code: "usd",
      policy_name: null,
      shop_groups: [
        {
          shop_id: "shop_1",
          shop_name: "Shop One",
          origin: {
            source: "mall_shop",
            mall_id: "mall_1",
            mall_name: "Mall",
            floor: "1",
            unit_number: "1-A",
            address: "Mall Address",
            lat: 25.1,
            lng: 51.2,
          },
          ready_at: null,
          items: [
            {
              product_id: "prod_1",
              variant_id: "variant_1",
              title: "Product Title",
              variant_title: "Large",
              sku: "SKU-1",
              quantity: 2,
              thumbnail: "https://img/thumb.jpg",
            },
          ],
        },
      ],
      dropoff: {
        name: "Ada Lovelace",
        phone: "+97455551234",
        address: "1 Main St",
        area: "Doha",
        notes: null,
        lat: 25.28,
        lng: 51.53,
      },
    })
  })

  it("defaults currency to qar, uses item title fallback, missing fields null, and default origin", () => {
    const { payload, missing } = buildFleetOrderPayload({
      order: validOrder({ currency_code: "" }),
      groups: [
        group({
          shop: { id: "shop_2", name: undefined, commission_rate: null },
          items: [
            {
              product_id: "p2",
              title: "Only Title",
              product_title: "  ",
              quantity: 0,
            },
          ],
        }),
      ],
      originsByShopId: {},
    })

    expect(missing).toEqual([])
    expect(payload?.currency_code).toBe("qar")
    expect(payload?.shop_groups[0].shop_name).toBe("")
    expect(payload?.shop_groups[0].origin).toEqual(emptyOrigin)
    expect(payload?.shop_groups[0].items[0]).toEqual({
      product_id: "p2",
      variant_id: null,
      title: "Only Title",
      variant_title: null,
      sku: null,
      quantity: 0,
      thumbnail: null,
    })
  })

  it("reports missing display id, currency format and shop groups", () => {
    const empty = buildFleetOrderPayload({
      order: validOrder({ display_id: null, currency_code: "USDD" }),
      groups: [],
      originsByShopId: {},
    })
    expect(empty.payload).toBeNull()
    expect(empty.missing).toEqual(
      expect.arrayContaining([
        "order_display_id",
        "currency_code",
        "shop_groups",
      ])
    )
  })

  it("treats blank display id as missing and stringifies numeric zero", () => {
    const blank = buildFleetOrderPayload({
      order: validOrder({ display_id: "   " }),
      groups: [group()],
      originsByShopId: {},
    })
    expect(blank.missing).toContain("order_display_id")

    const zero = buildFleetOrderPayload({
      order: validOrder({ display_id: 0 }),
      groups: [group()],
      originsByShopId: {},
    })
    expect(zero.payload?.order_display_id).toBe("0")
  })

  it("rejects more than 26 shop groups", () => {
    const groups = Array.from({ length: 27 }, (_, i) =>
      group({ shop: { id: `s${i}`, name: `S${i}`, commission_rate: 0.1 } })
    )
    const { payload, missing } = buildFleetOrderPayload({
      order: validOrder(),
      groups,
      originsByShopId: {},
    })
    expect(payload).toBeNull()
    expect(missing).toEqual(["shop_groups"])
  })

  it("prefixes dropoff missing fields and returns null payload", () => {
    const { payload, missing } = buildFleetOrderPayload({
      order: validOrder({
        email: "",
        shipping_address: {
          first_name: "",
          last_name: "",
          phone: "",
          address_1: "",
          address_2: "",
          city: "",
          province: "",
          metadata: {},
        },
      }),
      groups: [group()],
      originsByShopId: {},
      dropoffOverride: { notes: "note" },
    })
    expect(payload).toBeNull()
    expect(missing).toEqual([
      "dropoff.name",
      "dropoff.phone",
      "dropoff.address",
      "dropoff.area",
      "dropoff.lat",
      "dropoff.lng",
    ])
  })

  it("applies dropoff override through payload building", () => {
    const { payload } = buildFleetOrderPayload({
      order: validOrder(),
      groups: [group()],
      originsByShopId: {},
      dropoffOverride: { name: "Override Name", lat: 25.9 },
    })
    expect(payload?.dropoff.name).toBe("Override Name")
    expect(payload?.dropoff.lat).toBe(25.9)
    expect(payload?.dropoff.lng).toBe(51.53)
  })
})
