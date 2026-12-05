import type { PrismaClient } from "../generated/prisma/client";
import { getAllRetailers } from "./retailerUrlBuilder";

/**
 * Idempotently and additively seeds the six UK supermarket retailers.
 * Uses upsert with an empty update block so existing rows are never overwritten.
 */
export async function seedRetailers(prisma: PrismaClient): Promise<void> {
	const retailers = getAllRetailers();
	for (const retailer of retailers) {
		await prisma.retailer.upsert({
			where: { slug: retailer.slug },
			update: {},
			create: {
				slug: retailer.slug,
				name: retailer.name,
				searchUrlTemplate: retailer.searchUrlTemplate,
			},
		});
	}
}
