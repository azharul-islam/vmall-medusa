import { resolveOrderShopGroups } from "../order-groups"

function makeLogger() {
  return {
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  }
}

describe("resolveOrderShopGroups", () => {
  it("groups items by owner shop preserving first-seen shop and item order", async () => {
    const query = {
      graph: jest.fn(async ({ entity, filters }: any) => {
        if (entity !== "shop_product") return { data: [] }
        if (filters.product_id === "p1") {
          return {
            data: [{ shop: { id: "s1", name: "Shop One", commission_rate: 0.15 } }],
          }
        }
        if (filters.product_id === "p2") {
          return {
            data: [{ shop: { id: "s2", name: "Shop Two", commission_rate: "0.2" } }],
          }
        }
        if (filters.product_id === "p3") {
          return {
            data: [{ shop: { id: "s1", name: "Shop One", commission_rate: 0.15 } }],
          }
        }
        return { data: [] }
      }),
    }

    const items = [
      { id: "i1", product_id: "p1", unit_price: 10, quantity: 2 },
      { id: "i2", product_id: "p2", unit_price: "4.5", quantity: "3" },
      { id: "i3", product_id: "p1", unit_price: 5, quantity: 1 },
      { id: "i4", product_id: "p3", unit_price: null, quantity: undefined },
    ]

    const groups = await resolveOrderShopGroups(query, { items })

    expect(groups.map((g) => g.shop.id)).toEqual(["s1", "s2"])
    expect(groups[0].shop).toEqual({
      id: "s1",
      name: "Shop One",
      commission_rate: 0.15,
    })
    expect(groups[1].shop).toEqual({
      id: "s2",
      name: "Shop Two",
      commission_rate: "0.2",
    })
    expect(groups[0].items.map((i) => i.id)).toEqual(["i1", "i3", "i4"])
    expect(groups[1].items.map((i) => i.id)).toEqual(["i2"])
    expect(groups[0].total).toBe(25)
    expect(groups[1].total).toBe(13.5)
  })

  it("caches product to shop lookups within a call", async () => {
    const query = {
      graph: jest.fn(async ({ filters }: any) => ({
        data: [{ shop: { id: `shop-${filters.product_id}`, name: "S", commission_rate: 0.1 } }],
      })),
    }

    await resolveOrderShopGroups(query, {
      items: [
        { id: "i1", product_id: "p1", unit_price: 1, quantity: 1 },
        { id: "i2", product_id: "p1", unit_price: 2, quantity: 1 },
        { id: "i3", product_id: "p2", unit_price: 3, quantity: 1 },
      ],
    })

    expect(query.graph).toHaveBeenCalledTimes(2)
  })

  it("skips null items, missing product ids, products with no owner shop, and links without shop", async () => {
    const logger = makeLogger()
    const query = {
      graph: jest.fn(async ({ filters }: any) => {
        if (filters.product_id === "no-links") return { data: [] }
        if (filters.product_id === "no-shop") return { data: [{ shop: null }] }
        if (filters.product_id === "ok") {
          return { data: [{ shop: { id: "s1", name: "S", commission_rate: 0.1 } }] }
        }
        return { data: [] }
      }),
    }

    const groups = await resolveOrderShopGroups(
      query,
      {
        items: [
          null,
          { id: "i0", unit_price: 1, quantity: 1 },
          { id: "i1", product_id: "no-links", unit_price: 1, quantity: 1 },
          { id: "i2", product_id: "no-shop", unit_price: 1, quantity: 1 },
          { id: "i3", product_id: "ok", unit_price: 7, quantity: 2 },
        ],
      },
      logger
    )

    expect(groups).toHaveLength(1)
    expect(groups[0].total).toBe(14)
    expect(logger.warn).toHaveBeenCalledTimes(2)
    expect(logger.warn.mock.calls.map((c: any[]) => c[0]).join("\n")).toContain("no-links")
    expect(logger.warn.mock.calls.map((c: any[]) => c[0]).join("\n")).toContain("no-shop")
  })

  it("queries shop_product with is_owner true and handles empty orders", async () => {
    const query = { graph: jest.fn(async () => ({ data: [] })) }
    expect(await resolveOrderShopGroups(query, { items: [] })).toEqual([])
    expect(await resolveOrderShopGroups(query, {})).toEqual([])
    expect(query.graph).not.toHaveBeenCalled()

    const q2 = {
      graph: jest.fn(async () => ({
        data: [{ shop: { id: "s1", name: "S", commission_rate: 0.1 } }],
      })),
    }
    await resolveOrderShopGroups(q2, {
      items: [{ product_id: "p1", unit_price: 1, quantity: 1 }],
    })
    expect(q2.graph).toHaveBeenCalledWith(
      expect.objectContaining({
        entity: "shop_product",
        filters: { product_id: "p1", is_owner: true },
      })
    )
  })
})
