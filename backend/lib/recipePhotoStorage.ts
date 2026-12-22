import {
	DeleteObjectCommand,
	GetObjectCommand,
	HeadObjectCommand,
	ListObjectsV2Command,
	PutObjectCommand,
	S3Client,
} from "@aws-sdk/client-s3";
import { RECIPE_PHOTO_CONTENT_TYPE } from "./recipePhotoKeys";

export const PHOTO_STORAGE_UNCONFIGURED_ERROR = "Photo storage is not configured";

export type StoredRecipePhoto = {
	body: Buffer;
	contentType: string;
};

export type PhotoStorage = {
	isConfigured(): boolean;
	put(key: string, body: Buffer, contentType?: string): Promise<void>;
	get(key: string): Promise<StoredRecipePhoto | null>;
	exists(key: string): Promise<boolean>;
	delete(key: string): Promise<void>;
	list(prefix: string): Promise<string[]>;
};

export type TigrisEnv = {
	BUCKET_NAME?: string;
	AWS_ACCESS_KEY_ID?: string;
	AWS_SECRET_ACCESS_KEY?: string;
	AWS_ENDPOINT_URL_S3?: string;
	AWS_REGION?: string;
};

function trimEnv(value: string | undefined): string | undefined {
	const trimmed = value?.trim();
	return trimmed ? trimmed : undefined;
}

export function readTigrisConfig(env: NodeJS.ProcessEnv = process.env): {
	bucket: string;
	accessKeyId: string;
	secretAccessKey: string;
	endpoint: string;
	region: string;
} | null {
	const bucket = trimEnv(env.BUCKET_NAME);
	const accessKeyId = trimEnv(env.AWS_ACCESS_KEY_ID);
	const secretAccessKey = trimEnv(env.AWS_SECRET_ACCESS_KEY);
	const endpoint = trimEnv(env.AWS_ENDPOINT_URL_S3);
	if (!bucket || !accessKeyId || !secretAccessKey || !endpoint) {
		return null;
	}
	return {
		bucket,
		accessKeyId,
		secretAccessKey,
		endpoint,
		region: trimEnv(env.AWS_REGION) ?? "auto",
	};
}

export function isPhotoStorageConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
	return readTigrisConfig(env) !== null;
}

async function streamToBuffer(body: unknown): Promise<Buffer> {
	if (!body) return Buffer.alloc(0);
	if (Buffer.isBuffer(body)) return body;
	if (body instanceof Uint8Array) return Buffer.from(body);
	if (typeof body === "object" && body !== null && Symbol.asyncIterator in body) {
		const chunks: Buffer[] = [];
		for await (const chunk of body as AsyncIterable<Uint8Array | string>) {
			chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : Buffer.from(chunk));
		}
		return Buffer.concat(chunks);
	}
	throw new Error("Unsupported object body");
}

export function createTigrisPhotoStorage(env: NodeJS.ProcessEnv = process.env): PhotoStorage {
	const config = readTigrisConfig(env);
	if (!config) {
		return createUnconfiguredPhotoStorage();
	}

	const client = new S3Client({
		region: config.region,
		endpoint: config.endpoint,
		forcePathStyle: true,
		credentials: {
			accessKeyId: config.accessKeyId,
			secretAccessKey: config.secretAccessKey,
		},
	});

	return {
		isConfigured: () => true,
		async put(key, body, contentType = RECIPE_PHOTO_CONTENT_TYPE) {
			await client.send(
				new PutObjectCommand({
					Bucket: config.bucket,
					Key: key,
					Body: body,
					ContentType: contentType,
					CacheControl: "private, max-age=3600",
				}),
			);
		},
		async get(key) {
			try {
				const result = await client.send(
					new GetObjectCommand({
						Bucket: config.bucket,
						Key: key,
					}),
				);
				return {
					body: await streamToBuffer(result.Body),
					contentType: result.ContentType || RECIPE_PHOTO_CONTENT_TYPE,
				};
			} catch (err: unknown) {
				if (isNotFound(err)) return null;
				throw err;
			}
		},
		async exists(key) {
			try {
				await client.send(
					new HeadObjectCommand({
						Bucket: config.bucket,
						Key: key,
					}),
				);
				return true;
			} catch (err: unknown) {
				if (isNotFound(err)) return false;
				throw err;
			}
		},
		async delete(key) {
			await client.send(
				new DeleteObjectCommand({
					Bucket: config.bucket,
					Key: key,
				}),
			);
		},
		async list(prefix) {
			const keys: string[] = [];
			let continuationToken: string | undefined;
			do {
				const result = await client.send(
					new ListObjectsV2Command({
						Bucket: config.bucket,
						Prefix: prefix,
						ContinuationToken: continuationToken,
					}),
				);
				for (const object of result.Contents ?? []) {
					if (object.Key) keys.push(object.Key);
				}
				continuationToken = result.IsTruncated ? result.NextContinuationToken : undefined;
			} while (continuationToken);
			return keys;
		},
	};
}

export function createUnconfiguredPhotoStorage(): PhotoStorage {
	return {
		isConfigured: () => false,
		async put() {
			throw new Error(PHOTO_STORAGE_UNCONFIGURED_ERROR);
		},
		async get() {
			return null;
		},
		async exists() {
			return false;
		},
		async delete() {
			return;
		},
		async list() {
			return [];
		},
	};
}

export function createMemoryPhotoStorage(
	initial: Iterable<readonly [string, Buffer]> = [],
): PhotoStorage & { objects: Map<string, { body: Buffer; contentType: string }> } {
	const objects = new Map<string, { body: Buffer; contentType: string }>();
	for (const [key, body] of initial) {
		objects.set(key, { body, contentType: RECIPE_PHOTO_CONTENT_TYPE });
	}
	return {
		objects,
		isConfigured: () => true,
		async put(key, body, contentType = RECIPE_PHOTO_CONTENT_TYPE) {
			objects.set(key, { body: Buffer.from(body), contentType });
		},
		async get(key) {
			const stored = objects.get(key);
			return stored ? { body: Buffer.from(stored.body), contentType: stored.contentType } : null;
		},
		async exists(key) {
			return objects.has(key);
		},
		async delete(key) {
			objects.delete(key);
		},
		async list(prefix) {
			return [...objects.keys()].filter((key) => key.startsWith(prefix));
		},
	};
}

function isNotFound(err: unknown): boolean {
	if (!err || typeof err !== "object") return false;
	const name = "name" in err ? String((err as { name?: unknown }).name) : "";
	const status =
		"$metadata" in err
			? Number((err as { $metadata?: { httpStatusCode?: unknown } }).$metadata?.httpStatusCode)
			: undefined;
	return name === "NotFound" || name === "NoSuchKey" || status === 404;
}

let defaultStorage: PhotoStorage | undefined;

export function getPhotoStorage(env: NodeJS.ProcessEnv = process.env): PhotoStorage {
	if (!defaultStorage) {
		defaultStorage = createTigrisPhotoStorage(env);
	}
	return defaultStorage;
}

export function resetPhotoStorageForTests(): void {
	defaultStorage = undefined;
}
