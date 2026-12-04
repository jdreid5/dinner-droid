import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { createApp } from "./app";
import { warnIfSearchIndexEmpty } from "./search/checkIndex";

export * from "./app";

if (require.main === module) {
	const prisma = new PrismaClient();
	const app = createApp({ prisma });

	const PORT = Number(process.env.PORT ?? 3001);
	app.listen(PORT, "0.0.0.0", () => {
		console.log(`Importer API listening on port ${PORT}`);
		if (process.env.NODE_ENV === "production" && !process.env.PROXY_SHARED_SECRET?.trim()) {
			console.warn(
				"PROXY_SHARED_SECRET is not set; proxied auth rate-limit keys will fall back to Fly req.ip.",
			);
		}
		void warnIfSearchIndexEmpty(prisma);
	});
}
