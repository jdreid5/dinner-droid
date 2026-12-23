import sharp from "sharp";
import {
	RECIPE_PHOTO_MAX_BYTES,
	RECIPE_PHOTO_MAX_EDGE_PX,
} from "./recipePhotoKeys";

export const RECIPE_PHOTO_UNSUPPORTED_ERROR =
	"Upload a JPEG, PNG, or WebP image. iPhone camera-roll photos are usually converted automatically; if a HEIC file is rejected, export it as JPEG.";

export const RECIPE_PHOTO_TOO_LARGE_ERROR = `Photo must be at most ${Math.round(RECIPE_PHOTO_MAX_BYTES / (1024 * 1024))} MB`;

export const RECIPE_PHOTO_MISSING_ERROR = "Choose a photo to upload";

const ALLOWED_FORMATS = new Set(["jpeg", "png", "webp", "heif"]);

export class RecipePhotoValidationError extends Error {
	readonly status = 400 as const;

	constructor(message: string) {
		super(message);
		this.name = "RecipePhotoValidationError";
	}
}

function looksLikeHeif(buffer: Buffer): boolean {
	if (buffer.length < 12) return false;
	if (buffer.toString("ascii", 4, 8) !== "ftyp") return false;
	const brand = buffer.toString("ascii", 8, 12).toLowerCase();
	return ["heic", "heif", "heix", "hevc", "mif1", "msf1", "avic"].includes(brand);
}

function detectAllowedMagic(buffer: Buffer): boolean {
	if (buffer.length < 12) return false;
	if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return true;
	if (
		buffer[0] === 0x89 &&
		buffer[1] === 0x50 &&
		buffer[2] === 0x4e &&
		buffer[3] === 0x47
	) {
		return true;
	}
	if (buffer.toString("ascii", 0, 4) === "RIFF" && buffer.toString("ascii", 8, 12) === "WEBP") {
		return true;
	}
	return looksLikeHeif(buffer);
}

export async function processRecipePhoto(buffer: Buffer): Promise<Buffer> {
	if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
		throw new RecipePhotoValidationError(RECIPE_PHOTO_MISSING_ERROR);
	}
	if (buffer.length > RECIPE_PHOTO_MAX_BYTES) {
		throw new RecipePhotoValidationError(RECIPE_PHOTO_TOO_LARGE_ERROR);
	}
	if (!detectAllowedMagic(buffer)) {
		throw new RecipePhotoValidationError(RECIPE_PHOTO_UNSUPPORTED_ERROR);
	}

	try {
		const image = sharp(buffer, { failOn: "error", animated: false, limitInputPixels: 40_000_000 });
		const metadata = await image.metadata();
		if (!metadata.format || !ALLOWED_FORMATS.has(metadata.format)) {
			throw new RecipePhotoValidationError(RECIPE_PHOTO_UNSUPPORTED_ERROR);
		}

		return await image
			.rotate()
			.resize({
				width: RECIPE_PHOTO_MAX_EDGE_PX,
				height: RECIPE_PHOTO_MAX_EDGE_PX,
				fit: "inside",
				withoutEnlargement: true,
			})
			.webp({ quality: 82 })
			.toBuffer();
	} catch (err: unknown) {
		if (err instanceof RecipePhotoValidationError) throw err;
		throw new RecipePhotoValidationError(RECIPE_PHOTO_UNSUPPORTED_ERROR);
	}
}
