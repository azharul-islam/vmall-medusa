import { ExecArgs } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { createRegionsWorkflow } from "@medusajs/medusa/core-flows";

export default async function seedRegion({ container }: ExecArgs) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER);

  // Check if a region already exists
  const query = container.resolve(ContainerRegistrationKeys.QUERY);
  const { data: existingRegions } = await query.graph({
    entity: "region",
    fields: ["id", "name", "currency_code", "countries"],
  });

  const qatarRegion = existingRegions?.find(
    (r: any) =>
      r.currency_code?.toLowerCase() === "qar" ||
      (r.countries || []).some((c: string) => c.toUpperCase() === "QA")
  );

  if (qatarRegion) {
    logger.info(
      `Qatar region already exists: "${qatarRegion.name}" (${qatarRegion.id}). Skipping creation.`
    );
    return;
  }

  // Remove any USD-only region since QAR should be primary
  for (const region of existingRegions || []) {
    if (
      region.currency_code?.toLowerCase() === "usd" &&
      (!region.countries || region.countries.length === 0)
    ) {
      logger.info(`Removing unused region: "${region.name}" (${region.id})`);
      const regionService = container.resolve("region");
      await regionService.deleteRegions([region.id]);
    }
  }

  // Create the QAR region
  const { result } = await createRegionsWorkflow(container).run({
    input: {
      regions: [
        {
          name: "Qatar",
          currency_code: "qar",
          countries: ["QA"],
        },
      ],
    },
  });

  logger.info(`Created QAR region: ${JSON.stringify(result)}`);
}
