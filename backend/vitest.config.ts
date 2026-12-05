import { execSync } from "child_process";
import * as fs from "fs";
import * as path from "path";
import { defineConfig } from "vitest/config";

const generatedClientPath = path.resolve(__dirname, "generated/prisma/client.ts");
if (!fs.existsSync(generatedClientPath)) {
	execSync("npx prisma generate", {
		cwd: __dirname,
		stdio: "inherit",
		env: {
			...process.env,
			DATABASE_URL: process.env.DATABASE_URL || "file:./prisma/dev.db",
		},
	});
}

export default defineConfig({
	test: {
		globals: true,
		environment: "node",
	},
});
