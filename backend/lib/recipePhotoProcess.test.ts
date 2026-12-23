import { describe, expect, it } from "vitest";
import sharp from "sharp";
import {
	processRecipePhoto,
	RECIPE_PHOTO_TOO_LARGE_ERROR,
	RECIPE_PHOTO_UNSUPPORTED_ERROR,
	RecipePhotoValidationError,
} from "./recipePhotoProcess";
import { RECIPE_PHOTO_MAX_BYTES, RECIPE_PHOTO_MAX_EDGE_PX } from "./recipePhotoKeys";

async function solidJpeg(width: number, height: number): Promise<Buffer> {
	return sharp({
		create: { width, height, channels: 3, background: { r: 200, g: 40, b: 40 } },
	})
		.jpeg()
		.toBuffer();
}

describe("processRecipePhoto", () => {
	it("rejects empty, oversized, and non-image payloads", async () => {
		await expect(processRecipePhoto(Buffer.alloc(0))).rejects.toBeInstanceOf(RecipePhotoValidationError);
		await expect(processRecipePhoto(Buffer.alloc(RECIPE_PHOTO_MAX_BYTES + 1))).rejects.toMatchObject({
			message: RECIPE_PHOTO_TOO_LARGE_ERROR,
		});
		await expect(processRecipePhoto(Buffer.from("not-an-image"))).rejects.toMatchObject({
			message: RECIPE_PHOTO_UNSUPPORTED_ERROR,
		});
		const spoofed = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.from("still-not-jpeg")]);
		await expect(processRecipePhoto(spoofed)).rejects.toMatchObject({
			message: RECIPE_PHOTO_UNSUPPORTED_ERROR,
		});
	});

	it("resizes large images and strips EXIF metadata", async () => {
		const original = await sharp({
			create: {
				width: 2000,
				height: 1000,
				channels: 3,
				background: { r: 10, g: 80, b: 160 },
			},
		})
			.jpeg()
			.withMetadata({
				orientation: 6,
				exif: { IFD0: { Copyright: "secret-location", ImageDescription: "gps-test" } },
			})
			.toBuffer();

		const originalMeta = await sharp(original).metadata();
		expect(originalMeta.exif).toBeDefined();

		const processed = await processRecipePhoto(original);
		const meta = await sharp(processed).metadata();
		expect(meta.format).toBe("webp");
		expect(meta.exif).toBeUndefined();
		expect(meta.orientation).toBeUndefined();
		expect(Math.max(meta.width ?? 0, meta.height ?? 0)).toBeLessThanOrEqual(RECIPE_PHOTO_MAX_EDGE_PX);
	});

	it("accepts PNG and WebP input", async () => {
		const png = await sharp({
			create: { width: 32, height: 24, channels: 3, background: { r: 1, g: 2, b: 3 } },
		})
			.png()
			.toBuffer();
		const webp = await sharp(png).webp().toBuffer();
		await expect(processRecipePhoto(png)).resolves.toBeInstanceOf(Buffer);
		await expect(processRecipePhoto(webp)).resolves.toBeInstanceOf(Buffer);
	});

	it("returns a validation error for undecodable HEIC-like payloads instead of throwing", async () => {
		const fakeHeic = Buffer.alloc(32);
		fakeHeic.write("xxxxftypheic", 0, "ascii");
		await expect(processRecipePhoto(fakeHeic)).rejects.toMatchObject({
			status: 400,
			message: RECIPE_PHOTO_UNSUPPORTED_ERROR,
		});
	});

	it("converts HEIC when the decoder can read it, otherwise returns a 400", async () => {
		// Minimal ISO-BMFF HEIC header plus padding. Sharp may decode a real camera
		// HEIC when libheif has HEVC support; otherwise this must stay a 400.
		const heic = Buffer.alloc(64);
		heic.writeUInt32BE(24, 0);
		heic.write("ftypheic", 4, "ascii");
		heic.write("heic", 16, "ascii");
		try {
			const processed = await processRecipePhoto(heic);
			const meta = await sharp(processed).metadata();
			expect(meta.format).toBe("webp");
		} catch (err: unknown) {
			expect(err).toMatchObject({
				status: 400,
				message: RECIPE_PHOTO_UNSUPPORTED_ERROR,
			});
		}
	});
});
