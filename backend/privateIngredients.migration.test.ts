import { describe, expect, it } from "vitest";
import * as fs from "fs";
import * as path from "path";

const migrationPath = path.join(
	__dirname,
	"prisma/migrations/20261213170000_add_user_private_ingredients/migration.sql",
);

describe("private ingredient migration", () => {
	const sql = fs.readFileSync(migrationPath, "utf8");

	it("only creates the new tables and their indexes", () => {
		expect(sql).not.toMatch(/\bDROP\b/i);
		expect(sql).not.toMatch(/\bALTER\b/i);
		expect(sql).not.toMatch(/\bDELETE\s+FROM\b/i);
		expect(sql).not.toMatch(/\bINSERT\b/i);
		expect(sql).not.toMatch(/\bUPDATE\s+"/i);
		expect(sql).not.toMatch(/PRAGMA/i);
		expect(sql).not.toMatch(/RENAME/i);

		const tables = [...sql.matchAll(/CREATE TABLE "([^"]+)"/g)].map((match) => match[1]);
		expect(tables).toEqual(["UserIngredient", "RecipeUserIngredient"]);

		expect(sql).toContain(
			'CREATE UNIQUE INDEX "UserIngredient_ownerId_normalisedName_key" ON "UserIngredient"("ownerId", "normalisedName")',
		);
		expect(sql).toContain('CREATE INDEX "UserIngredient_ownerId_idx"');
		expect(sql).toContain('CREATE INDEX "RecipeUserIngredient_userIngredientId_idx"');
		expect(sql).toContain(
			'FOREIGN KEY ("ownerId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE',
		);
		expect(sql).toContain(
			'FOREIGN KEY ("recipeId") REFERENCES "Recipe" ("id") ON DELETE CASCADE ON UPDATE CASCADE',
		);
		expect(sql).toContain(
			'FOREIGN KEY ("userIngredientId") REFERENCES "UserIngredient" ("id") ON DELETE RESTRICT ON UPDATE CASCADE',
		);

		const statements = sql
			.split(";")
			.map((statement) => statement.trim())
			.filter(Boolean);
		for (const statement of statements) {
			expect(statement).toMatch(
				/^--[^\n]*\nCREATE (TABLE|INDEX|UNIQUE INDEX)\b/,
			);
		}
	});
});
