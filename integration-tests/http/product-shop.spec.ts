import { Modules, ContainerRegistrationKeys } from "@medusajs/framework/utils"
import { medusaIntegrationTestRunner } from "@medusajs/test-utils"
import { MARKETPLACE_MODULE } from "../../src/modules/marketplace"

jest.setTimeout(60 * 1000)

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    const createShop = async (
      handle: string,
      status: "active" | "suspended" = "active"
    ) => {
      const marketplace = getContainer().resolve(MARKETPLACE_MODULE)
      return marketplace.createShops({
        name: `Shop ${handle}`,
        handle,
        logo: `https://example.com/${handle}.png`,
        status,
      })
    }

    const createProduct = async (title: string) => {
      const productService = getContainer().resolve(Modules.PRODUCT)
      const [product] = await productService.createProducts([
        { title, status: "published" },
      ])
      return product
    }

    const linkProduct = async (
      shopId: string,
      productId: string,
      {
        isOwner = true,
        status = "active",
      }: { isOwner?: boolean; status?: string } = {}
    ) => {
      const link = getContainer().resolve(ContainerRegistrationKeys.LINK)
      await link.create({
        [MARKETPLACE_MODULE]: { shop_id: shopId },
        [Modules.PRODUCT]: { product_id: productId },
        data: { is_owner: isOwner, status },
      })
    }

    describe("GET /store/products/:id/shop", () => {
      it("returns the active shop linked to a product", async () => {
        const shop = await createShop("active-shop")
        const product = await createProduct("Linked product")
        await linkProduct(shop.id, product.id)

        const response = await api.get(`/store/products/${product.id}/shop`)

        expect(response.status).toEqual(200)
        expect(response.data.shop).toMatchObject({
          id: shop.id,
          name: "Shop active-shop",
          handle: "active-shop",
          status: "active",
        })
        expect(response.data.link).toMatchObject({
          is_owner: true,
          status: "active",
        })
      })

      it("returns a null shop for an unlinked product", async () => {
        const product = await createProduct("Unlinked product")

        const response = await api.get(`/store/products/${product.id}/shop`)

        expect(response.status).toEqual(200)
        expect(response.data).toEqual({ shop: null })
      })

      it("ignores inactive links and inactive shops", async () => {
        const idleShop = await createShop("inactive-link-shop")
        const inactiveProduct = await createProduct("Inactive link product")
        await linkProduct(idleShop.id, inactiveProduct.id, { status: "inactive" })

        const inactiveResponse = await api.get(
          `/store/products/${inactiveProduct.id}/shop`
        )
        expect(inactiveResponse.status).toEqual(200)
        expect(inactiveResponse.data).toEqual({ shop: null })

        const suspendedShop = await createShop("suspended-shop", "suspended")
        const suspendedProduct = await createProduct("Suspended shop product")
        await linkProduct(suspendedShop.id, suspendedProduct.id)

        const suspendedResponse = await api.get(
          `/store/products/${suspendedProduct.id}/shop`
        )
        expect(suspendedResponse.status).toEqual(200)
        expect(suspendedResponse.data).toEqual({ shop: null })
      })

      it("prefers the owner link when a product has multiple active shops", async () => {
        const reseller = await createShop("reseller-shop")
        const owner = await createShop("owner-shop")
        const product = await createProduct("Shared product")
        await linkProduct(reseller.id, product.id, { isOwner: false })
        await linkProduct(owner.id, product.id, { isOwner: true })

        const response = await api.get(`/store/products/${product.id}/shop`)

        expect(response.status).toEqual(200)
        expect(response.data.shop.id).toEqual(owner.id)
      })
    })
  },
})
