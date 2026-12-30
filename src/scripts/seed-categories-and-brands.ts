import { ExecArgs } from "@medusajs/framework/types";
import {
  ContainerRegistrationKeys,
} from "@medusajs/framework/utils";
import {
  createProductCategoriesWorkflow,
  createProductTagsWorkflow,
  updateProductCategoriesWorkflow,
  updateProductsWorkflow,
} from "@medusajs/medusa/core-flows";

interface CategoryInfo {
  name: string;
  rank: number;
  children?: { name: string; rank: number }[];
}

const CATEGORY_TREE: CategoryInfo[] = [
  {
    name: "Clothing",
    rank: 0,
    children: [
      { name: "Shirts", rank: 0 },
      { name: "Sweatshirts", rank: 1 },
      { name: "Pants", rank: 2 },
      { name: "Cotton Clothes", rank: 3 },
      { name: "Fast Fashion", rank: 4 },
    ],
  },
  {
    name: "Electronics",
    rank: 1,
    children: [
      { name: "Phones & Tablets", rank: 0 },
      { name: "Laptops & Computers", rank: 1 },
      { name: "Accessories", rank: 2 },
    ],
  },
  {
    name: "Home & Living",
    rank: 2,
    children: [
      { name: "Furniture", rank: 0 },
      { name: "Decor", rank: 1 },
    ],
  },
  {
    name: "Sports & Outdoors",
    rank: 3,
    children: [
      { name: "Footwear", rank: 0 },
      { name: "Activewear", rank: 1 },
    ],
  },
];

const BRAND_TAGS = [
  "brand:apple",
  "brand:nike",
  "brand:samsung",
  "brand:zara",
  "brand:gap",
  "brand:ikea",
  "brand:under-armour",
  "brand:adidas",
  "brand:sony",
  "brand:lg",
];

function classifyProduct(
  title: string,
  description: string
): { categoryPath: string[]; extraCategories: string[] } {
  const t = title.toLowerCase();
  const d = description.toLowerCase();

  const extraCategories: string[] = [];
  if (d.includes("cotton") || t.includes("cotton")) {
    extraCategories.push("Clothing > Cotton Clothes");
  }

  if (t.includes("sweatshirt") || t.includes("hoodie")) {
    return { categoryPath: ["Clothing", "Sweatshirts"], extraCategories };
  }

  if (t.includes("sweatpant")) {
    return { categoryPath: ["Clothing", "Pants"], extraCategories };
  }

  if (
    /\bshoes?\b|\bsneakers?\b|\bair force\b|\bpegasus\b|\bvaporfly\b|\bair jordan\b|\bjordan\b|\blebron\b|\bboot\b|\b(run|runner|running)\b|\bfootwear\b/i.test(t)
  ) {
    return { categoryPath: ["Sports & Outdoors", "Footwear"], extraCategories };
  }

  if (t.includes("shirt") || t.includes("tee") || t.includes("t-shirt")) {
    return { categoryPath: ["Clothing", "Shirts"], extraCategories };
  }

  if (t.includes("pant") || t.includes("jean")) {
    return { categoryPath: ["Clothing", "Pants"], extraCategories };
  }

  if (t.includes("dress") || t.includes("skirt")) {
    return { categoryPath: ["Clothing", "Fast Fashion"], extraCategories };
  }

  if (t.includes("phone") || t.includes("iphone") || t.includes("galaxy")) {
    return { categoryPath: ["Electronics", "Phones & Tablets"], extraCategories };
  }

  if (t.includes("laptop") || t.includes("macbook") || t.includes("computer") || t.includes("ipad")) {
    return { categoryPath: ["Electronics", "Laptops & Computers"], extraCategories };
  }

  if (t.includes("charger") || t.includes("airpods") || t.includes("buds") || t.includes("watch") || t.includes("headphone") || t.includes("earphone")) {
    return { categoryPath: ["Electronics", "Accessories"], extraCategories };
  }

  if (t.includes("sofa") || t.includes("bed frame") || t.includes("furniture") || t.includes("wardrobe")) {
    return { categoryPath: ["Home & Living", "Furniture"], extraCategories };
  }

  if (t.includes("tablet")) {
    return { categoryPath: ["Electronics", "Phones & Tablets"], extraCategories };
  }

  if (t.includes("shorts") || t.includes("jacket") || t.includes("socks") || t.includes("activewear")) {
    return { categoryPath: ["Sports & Outdoors", "Activewear"], extraCategories };
  }

  if (t.includes("gift card")) {
    return { categoryPath: ["Merch"], extraCategories };
  }

  if (/tactical boot|combat boot|hiking boot|running shoe|running shoes|sneaker|sneakers/.test(d)) {
    return { categoryPath: ["Sports & Outdoors", "Footwear"], extraCategories };
  }

  if (/sofa|sectional/.test(d)) {
    return { categoryPath: ["Home & Living", "Furniture"], extraCategories };
  }

  return { categoryPath: ["Merch"], extraCategories };
}

function normalizeText(s: string): string {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

function detectBrandTag(title: string): string | null {
  if (/\bapple\b|^iphone|^ipad|^macbook|^airpods/i.test(title)) return "brand:apple";
  if (/\bnike\b/i.test(title) || /\bjordan\b/i.test(title) || /\blebron\b/i.test(title)) return "brand:nike";
  if (/\bsamsung\b/i.test(title) || /\bgalaxy\b/i.test(title)) return "brand:samsung";
  if (/\bzara\b/i.test(title)) return "brand:zara";
  if (/\bgap\b/i.test(title)) return "brand:gap";
  const n = normalizeText(title);
  if (/\bikea\b/.test(n) || /jattebo/.test(n) || /soderhamn/.test(n) || /tonstad/.test(n) || /hemnes/.test(n) || /idanas/.test(n) || /stjarno/.test(n) || /pax\b/.test(n) || /bergsbo/.test(n) || /glostad/.test(n) || /stockholm/.test(n) || /uppland/.test(n) || /slattum/.test(n) || /malm\b/.test(n) || /ramnefjall/.test(n) || /neiden/.test(n) || /tarva/.test(n) || /kleppstad/.test(n) || /brimnes/.test(n))
    return "brand:ikea";
  if (/\bunder\s*armour\b/i.test(title) || /\bua\b/i.test(title)) return "brand:under-armour";
  if (/\badidas\b/i.test(title)) return "brand:adidas";
  if (/\bsony\b/i.test(title)) return "brand:sony";
  if (/\blg\b/i.test(title)) return "brand:lg";
  return null;
}

export default async function seedCategoriesAndBrands({ container }: ExecArgs) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
  const query = container.resolve(ContainerRegistrationKeys.QUERY);

  // 1. Fetch all existing categories
  logger.info("Fetching existing categories...");
  const { data: existingCategories } = await query.graph({
    entity: "product_category",
    fields: ["id", "name", "parent_category_id", "rank", "is_active", "is_internal"],
  });
  const catByName: Record<string, { id: string; parent_category_id: string | null }> = {};
  for (const cat of existingCategories) {
    catByName[cat.name] = cat;
  }

  // 2. Create parent categories (those that don't exist yet)
  logger.info("Creating parent categories...");
  const parentsToCreate = CATEGORY_TREE.filter((p) => !catByName[p.name]);
  if (parentsToCreate.length > 0) {
    const { result: createdParents } = await createProductCategoriesWorkflow(container).run({
      input: {
        product_categories: parentsToCreate.map((p) => ({
          name: p.name,
          is_active: true,
          rank: p.rank,
        })),
      },
    });
    for (const cat of createdParents) {
      catByName[cat.name] = { id: cat.id, parent_category_id: null };
    }
    logger.info(`Created ${createdParents.length} parent categories.`);
  }

  // 3. Create child categories and update existing ones
  logger.info("Creating child categories & updating existing ones...");
  for (const parent of CATEGORY_TREE) {
    const parentId = catByName[parent.name]?.id;
    if (!parentId) {
      logger.warn(`Parent category "${parent.name}" not found, skipping children.`);
      continue;
    }

    for (const child of parent.children ?? []) {
      const existingChild = catByName[child.name];
      if (existingChild) {
        if (existingChild.parent_category_id !== parentId) {
          logger.info(`Updating "${child.name}" parent to "${parent.name}"...`);
          await updateProductCategoriesWorkflow(container).run({
            input: {
              selector: { id: existingChild.id },
              update: { parent_category_id: parentId, rank: child.rank },
            },
          });
          existingChild.parent_category_id = parentId;
        }
      } else {
        logger.info(`Creating child category "${child.name}" under "${parent.name}"...`);
        const { result: created } = await createProductCategoriesWorkflow(container).run({
          input: {
            product_categories: [
              {
                name: child.name,
                is_active: true,
                parent_category_id: parentId,
                rank: child.rank,
              },
            ],
          },
        });
        for (const c of created) {
          catByName[c.name] = { id: c.id, parent_category_id: parentId };
        }
      }
    }
  }

  // 4. Create brand tags
  logger.info("Creating brand tags...");
  const { data: existingTags } = await query.graph({
    entity: "product_tag",
    fields: ["id", "value"],
  });
  const existingTagValues = new Set(existingTags.map((t: any) => t.value));
  const tagsToCreate = BRAND_TAGS.filter((t) => !existingTagValues.has(t));
  if (tagsToCreate.length > 0) {
    await createProductTagsWorkflow(container).run({
      input: {
        product_tags: tagsToCreate.map((value) => ({ value })),
      },
    });
    logger.info(`Created ${tagsToCreate.length} brand tags.`);
  }

  // Refresh tag data after creation
  const { data: allTags } = await query.graph({
    entity: "product_tag",
    fields: ["id", "value"],
  });
  const tagByValue: Record<string, string> = {};
  for (const t of allTags) {
    tagByValue[t.value] = t.id;
  }

  // 5. Fetch ALL products and assign categories + tags
  logger.info("Fetching all products...");
  const { data: allProducts } = await query.graph({
    entity: "product",
    fields: ["id", "title", "description"],
  });
  logger.info(`Processing ${allProducts.length} products...`);

  const categoryIdByName: Record<string, string> = {};
  for (const cat of existingCategories) {
    categoryIdByName[cat.name] = cat.id;
  }
  // Also add newly created categories
  for (const [name, info] of Object.entries(catByName)) {
    if (!categoryIdByName[name]) {
      categoryIdByName[name] = info.id;
    }
  }

  // Helper to resolve category path to id
  function resolveCategoryId(path: string[]): string | null {
    if (path.length === 1) {
      return categoryIdByName[path[0]] || null;
    }
    // For nested categories, look up by child name (which should be unique)
    const childName = path[path.length - 1];
    return categoryIdByName[childName] || null;
  }

  // Update products in batches
  const BATCH_SIZE = 10;
  for (let i = 0; i < allProducts.length; i += BATCH_SIZE) {
    const batch = allProducts.slice(i, i + BATCH_SIZE);
    const productsToUpdate: any[] = [];

    for (const product of batch) {
      const { categoryPath, extraCategories } = classifyProduct(
        product.title,
        product.description || ""
      );

      const categoryIds: string[] = [];
      const mainCatId = resolveCategoryId(categoryPath);
      if (mainCatId) {
        categoryIds.push(mainCatId);
      }

      // Add extra categories (e.g., Cotton Clothes)
      for (const extra of extraCategories) {
        const path = extra.split(" > ");
        const id = resolveCategoryId(path);
        if (id && !categoryIds.includes(id)) {
          categoryIds.push(id);
        }
      }

      const brandTagValue = detectBrandTag(product.title);
      const tagIds: string[] = [];
      if (brandTagValue && tagByValue[brandTagValue]) {
        tagIds.push(tagByValue[brandTagValue]);
      }

      if (categoryIds.length > 0 || tagIds.length > 0) {
        const update: any = { id: product.id };
        if (categoryIds.length > 0) update.category_ids = categoryIds;
        if (tagIds.length > 0) update.tag_ids = tagIds;
        productsToUpdate.push(update);
      }
    }

    if (productsToUpdate.length > 0) {
      await updateProductsWorkflow(container).run({
        input: { products: productsToUpdate },
      });
    }
  }

  // 6. Verification
  logger.info("=== VERIFICATION ===");

  const { data: finalCategories } = await query.graph({
    entity: "product_category",
    fields: ["id", "name", "parent_category_id", "rank"],
  });

  const parentCounts: Record<string, number> = {};
  for (const cat of finalCategories) {
    const parentName = cat.parent_category_id
      ? finalCategories.find((c: any) => c.id === cat.parent_category_id)?.name || "unknown"
      : "TOP-LEVEL";
    parentCounts[parentName] = (parentCounts[parentName] || 0) + 1;
  }
  logger.info("Categories by parent:");
  for (const [parent, count] of Object.entries(parentCounts)) {
    logger.info(`  ${parent}: ${count}`);
  }

  const { data: finalTags } = await query.graph({
    entity: "product_tag",
    fields: ["id", "value"],
  });
  logger.info(`Total tags: ${finalTags.length}`);
  for (const tag of finalTags) {
    logger.info(`  ${tag.value} (${tag.id})`);
  }

  const { data: productsWithCategories } = await query.graph({
    entity: "product",
    fields: ["id", "title", "categories.id", "categories.name", "tags.id", "tags.value"],
  });

  let productsWithCatCount = 0;
  let productsWithBrandTagCount = 0;
  for (const p of productsWithCategories) {
    const cats = p.categories || [];
    const tags = p.tags || [];
    if (cats.length > 0) productsWithCatCount++;
    if (tags.length > 0) productsWithBrandTagCount++;
    const catNames = cats.map((c: any) => c.name).join(", ");
    const tagValues = tags.map((t: any) => t.value).join(", ");
    logger.info(`  ${p.title} -> cats: [${catNames}] tags: [${tagValues}]`);
  }

  logger.info(`Products with categories assigned: ${productsWithCatCount} / ${productsWithCategories.length}`);
  logger.info(`Products with brand tags assigned: ${productsWithBrandTagCount} / ${productsWithCategories.length}`);
}
