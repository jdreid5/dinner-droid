import { PrismaBetterSqlite3 } from "@prisma/adapter-better-sqlite3";
import { PrismaClient } from "../generated/prisma/client";

export function createPrismaClient(databaseUrl?: string): PrismaClient {
	const url = databaseUrl ?? process.env.DATABASE_URL;
	if (!url) {
		throw new Error("DATABASE_URL environment variable is required");
	}
	const adapter = new PrismaBetterSqlite3(
		{ url },
		{ timestampFormat: "unixepoch-ms" },
	);
	return new PrismaClient({ adapter });
}
