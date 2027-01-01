import {
	DeleteObjectCommand,
	GetObjectCommand,
	HeadObjectCommand,
	ListObjectsV2Command,
	PutObjectCommand,
	S3Client,
} from "@aws-sdk/client-s3";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RECIPE_PHOTO_CONTENT_TYPE } from "./recipePhotoKeys";
import {
	createMemoryPhotoStorage,
	createTigrisPhotoStorage,
	createUnconfiguredPhotoStorage,
	getPhotoStorage,
	isPhotoStorageConfigured,
	PHOTO_STORAGE_UNCONFIGURED_ERROR,
	readTigrisConfig,
	resetPhotoStorageForTests,
} from "./recipePhotoStorage";

const VALID_ENV: NodeJS.ProcessEnv = {
	BUCKET_NAME: "  recipe-photos  ",
	AWS_ACCESS_KEY_ID: "  tid_key  ",
	AWS_SECRET_ACCESS_KEY: "  tsec_secret  ",
	AWS_ENDPOINT_URL_S3: "  https://fly.storage.tigris.dev  ",
};

describe("readTigrisConfig and isPhotoStorageConfigured", () => {
	it("returns trimmed config and defaults region to auto when AWS_REGION is unset or blank", () => {
		expect(readTigrisConfig(VALID_ENV)).toEqual({
			bucket: "recipe-photos",
			accessKeyId: "tid_key",
			secretAccessKey: "tsec_secret",
			endpoint: "https://fly.storage.tigris.dev",
			region: "auto",
		});
		expect(readTigrisConfig({ ...VALID_ENV, AWS_REGION: "   " })?.region).toBe("auto");
		expect(isPhotoStorageConfigured(VALID_ENV)).toBe(true);
	});

	it("uses an explicit trimmed AWS_REGION when provided", () => {
		expect(readTigrisConfig({ ...VALID_ENV, AWS_REGION: "  eu-west-1  " })?.region).toBe("eu-west-1");
	});

	it.each(["BUCKET_NAME", "AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "AWS_ENDPOINT_URL_S3"] as const)(
		"returns null when %s is missing or blank",
		(missingKey) => {
			const withoutKey = { ...VALID_ENV };
			delete withoutKey[missingKey];
			expect(readTigrisConfig(withoutKey)).toBeNull();
			expect(isPhotoStorageConfigured(withoutKey)).toBe(false);

			const blankKey = { ...VALID_ENV, [missingKey]: "   " };
			expect(readTigrisConfig(blankKey)).toBeNull();
			expect(isPhotoStorageConfigured(blankKey)).toBe(false);
		},
	);
});

describe("createTigrisPhotoStorage", () => {
	afterEach(() => {
		vi.restoreAllMocks();
		resetPhotoStorageForTests();
	});

	it("falls back to unconfigured storage when env vars are incomplete", async () => {
		const storage = createTigrisPhotoStorage({});
		expect(storage.isConfigured()).toBe(false);
		await expect(storage.put("users/1/photo.webp", Buffer.from("x"))).rejects.toThrow(
			PHOTO_STORAGE_UNCONFIGURED_ERROR,
		);
	});

	it("uploads objects with PutObjectCommand and private cache control", async () => {
		const sendSpy = vi.spyOn(S3Client.prototype, "send").mockResolvedValue({} as never);
		const storage = createTigrisPhotoStorage(VALID_ENV);
		expect(storage.isConfigured()).toBe(true);

		const body = Buffer.from("webp-bytes");
		await storage.put("users/1/photo.webp", body);
		await storage.put("users/1/custom.png", body, "image/png");

		expect(sendSpy).toHaveBeenCalledTimes(2);
		const firstCommand = sendSpy.mock.calls[0]?.[0];
		expect(firstCommand).toBeInstanceOf(PutObjectCommand);
		expect((firstCommand as PutObjectCommand).input).toEqual({
			Bucket: "recipe-photos",
			Key: "users/1/photo.webp",
			Body: body,
			ContentType: RECIPE_PHOTO_CONTENT_TYPE,
			CacheControl: "private, max-age=3600",
		});

		const secondCommand = sendSpy.mock.calls[1]?.[0];
		expect(secondCommand).toBeInstanceOf(PutObjectCommand);
		expect((secondCommand as PutObjectCommand).input.ContentType).toBe("image/png");
	});

	it("reads Buffer, Uint8Array, AsyncIterable, and empty object bodies", async () => {
		async function* asyncChunks() {
			yield Uint8Array.from([65, 66]);
			yield "CD";
		}

		const sendSpy = vi
			.spyOn(S3Client.prototype, "send")
			.mockResolvedValueOnce({ Body: Buffer.from("buf"), ContentType: "image/webp" } as never)
			.mockResolvedValueOnce({ Body: new Uint8Array([1, 2, 3]), ContentType: undefined } as never)
			.mockResolvedValueOnce({ Body: asyncChunks(), ContentType: "image/png" } as never)
			.mockResolvedValueOnce({ Body: undefined, ContentType: "image/webp" } as never);

		const storage = createTigrisPhotoStorage(VALID_ENV);

		const fromBuffer = await storage.get("users/1/a.webp");
		expect(fromBuffer).toEqual({ body: Buffer.from("buf"), contentType: "image/webp" });
		expect(sendSpy.mock.calls[0]?.[0]).toBeInstanceOf(GetObjectCommand);
		expect((sendSpy.mock.calls[0]?.[0] as GetObjectCommand).input).toEqual({
			Bucket: "recipe-photos",
			Key: "users/1/a.webp",
		});

		const fromUint8 = await storage.get("users/1/b.webp");
		expect(fromUint8).toEqual({ body: Buffer.from([1, 2, 3]), contentType: RECIPE_PHOTO_CONTENT_TYPE });

		const fromAsync = await storage.get("users/1/c.webp");
		expect(fromAsync).toEqual({ body: Buffer.from("ABCD"), contentType: "image/png" });

		const fromEmpty = await storage.get("users/1/d.webp");
		expect(fromEmpty).toEqual({ body: Buffer.alloc(0), contentType: "image/webp" });
	});

	it("throws on unsupported GetObject body types", async () => {
		vi.spyOn(S3Client.prototype, "send").mockResolvedValueOnce({ Body: 12345 } as never);
		const storage = createTigrisPhotoStorage(VALID_ENV);
		await expect(storage.get("users/1/bad.webp")).rejects.toThrow("Unsupported object body");
	});

	it("returns null from get for NotFound, NoSuchKey, and 404 metadata errors, and rethrows others", async () => {
		vi.spyOn(S3Client.prototype, "send")
			.mockRejectedValueOnce(Object.assign(new Error("missing"), { name: "NoSuchKey" }))
			.mockRejectedValueOnce(Object.assign(new Error("missing"), { name: "NotFound" }))
			.mockRejectedValueOnce({ $metadata: { httpStatusCode: 404 } })
			.mockRejectedValueOnce(Object.assign(new Error("access denied"), { name: "AccessDenied", $metadata: { httpStatusCode: 403 } }))
			.mockRejectedValueOnce("raw-string-error");

		const storage = createTigrisPhotoStorage(VALID_ENV);

		await expect(storage.get("users/1/1.webp")).resolves.toBeNull();
		await expect(storage.get("users/1/2.webp")).resolves.toBeNull();
		await expect(storage.get("users/1/3.webp")).resolves.toBeNull();
		await expect(storage.get("users/1/4.webp")).rejects.toThrow("access denied");
		await expect(storage.get("users/1/5.webp")).rejects.toBe("raw-string-error");
	});

	it("checks existence with HeadObjectCommand, treating 404/NotFound as false and rethrowing other errors", async () => {
		const sendSpy = vi
			.spyOn(S3Client.prototype, "send")
			.mockResolvedValueOnce({} as never)
			.mockRejectedValueOnce(Object.assign(new Error("missing"), { name: "NotFound" }))
			.mockRejectedValueOnce({ $metadata: { httpStatusCode: 404 } })
			.mockRejectedValueOnce(Object.assign(new Error("boom"), { $metadata: { httpStatusCode: 500 } }));

		const storage = createTigrisPhotoStorage(VALID_ENV);

		await expect(storage.exists("users/1/present.webp")).resolves.toBe(true);
		expect(sendSpy.mock.calls[0]?.[0]).toBeInstanceOf(HeadObjectCommand);
		expect((sendSpy.mock.calls[0]?.[0] as HeadObjectCommand).input).toEqual({
			Bucket: "recipe-photos",
			Key: "users/1/present.webp",
		});

		await expect(storage.exists("users/1/missing1.webp")).resolves.toBe(false);
		await expect(storage.exists("users/1/missing2.webp")).resolves.toBe(false);
		await expect(storage.exists("users/1/error.webp")).rejects.toThrow("boom");
	});

	it("deletes objects with DeleteObjectCommand", async () => {
		const sendSpy = vi.spyOn(S3Client.prototype, "send").mockResolvedValueOnce({} as never);
		const storage = createTigrisPhotoStorage(VALID_ENV);

		await storage.delete("users/1/old.webp");

		expect(sendSpy).toHaveBeenCalledTimes(1);
		const command = sendSpy.mock.calls[0]?.[0];
		expect(command).toBeInstanceOf(DeleteObjectCommand);
		expect((command as DeleteObjectCommand).input).toEqual({
			Bucket: "recipe-photos",
			Key: "users/1/old.webp",
		});
	});

	it("paginates ListObjectsV2Command and skips entries without keys", async () => {
		const sendSpy = vi
			.spyOn(S3Client.prototype, "send")
			.mockResolvedValueOnce({
				Contents: [{ Key: "users/1/a.webp" }, { Key: undefined }, { Key: "users/1/b.webp" }],
				IsTruncated: true,
				NextContinuationToken: "token-2",
			} as never)
			.mockResolvedValueOnce({
				Contents: [{ Key: "users/1/c.webp" }],
				IsTruncated: false,
			} as never);

		const storage = createTigrisPhotoStorage(VALID_ENV);
		const keys = await storage.list("users/1/");

		expect(keys).toEqual(["users/1/a.webp", "users/1/b.webp", "users/1/c.webp"]);
		expect(sendSpy).toHaveBeenCalledTimes(2);
		expect(sendSpy.mock.calls[0]?.[0]).toBeInstanceOf(ListObjectsV2Command);
		expect((sendSpy.mock.calls[0]?.[0] as ListObjectsV2Command).input).toEqual({
			Bucket: "recipe-photos",
			Prefix: "users/1/",
			ContinuationToken: undefined,
		});
		expect((sendSpy.mock.calls[1]?.[0] as ListObjectsV2Command).input).toEqual({
			Bucket: "recipe-photos",
			Prefix: "users/1/",
			ContinuationToken: "token-2",
		});
	});
});

describe("createUnconfiguredPhotoStorage", () => {
	it("reports unconfigured and provides safe no-op read/delete/list behaviour", async () => {
		const storage = createUnconfiguredPhotoStorage();
		expect(storage.isConfigured()).toBe(false);
		await expect(storage.put("users/1/a.webp", Buffer.from("x"))).rejects.toThrow(
			PHOTO_STORAGE_UNCONFIGURED_ERROR,
		);
		await expect(storage.get("users/1/a.webp")).resolves.toBeNull();
		await expect(storage.exists("users/1/a.webp")).resolves.toBe(false);
		await expect(storage.delete("users/1/a.webp")).resolves.toBeUndefined();
		await expect(storage.list("users/1/")).resolves.toEqual([]);
	});
});

describe("createMemoryPhotoStorage", () => {
	it("stores, reads, lists, and deletes defensive copies of buffers", async () => {
		const initialBytes = Buffer.from("seed");
		const storage = createMemoryPhotoStorage([["users/1/seed.webp", initialBytes]]);

		expect(storage.isConfigured()).toBe(true);
		await expect(storage.exists("users/1/seed.webp")).resolves.toBe(true);
		await expect(storage.get("users/1/missing.webp")).resolves.toBeNull();

		const input = Buffer.from("hello");
		await storage.put("users/1/new.webp", input, "image/webp");
		input[0] = 0x58; // Mutate caller's buffer after put.

		const stored = await storage.get("users/1/new.webp");
		expect(stored).toEqual({ body: Buffer.from("hello"), contentType: "image/webp" });
		stored!.body[0] = 0x59; // Mutate returned buffer after get.
		expect((await storage.get("users/1/new.webp"))?.body.toString()).toBe("hello");

		await storage.put("users/2/other.webp", Buffer.from("other"));
		await expect(storage.list("users/1/")).resolves.toEqual(["users/1/seed.webp", "users/1/new.webp"]);

		await storage.delete("users/1/seed.webp");
		await expect(storage.exists("users/1/seed.webp")).resolves.toBe(false);
	});
});

describe("getPhotoStorage and resetPhotoStorageForTests", () => {
	afterEach(() => {
		resetPhotoStorageForTests();
	});

	it("caches the default storage instance until reset", () => {
		resetPhotoStorageForTests();
		const first = getPhotoStorage({});
		expect(first.isConfigured()).toBe(false);

		// Subsequent call returns the cached instance even with different env.
		const cached = getPhotoStorage(VALID_ENV);
		expect(cached).toBe(first);

		resetPhotoStorageForTests();
		const refreshed = getPhotoStorage(VALID_ENV);
		expect(refreshed).not.toBe(first);
		expect(refreshed.isConfigured()).toBe(true);
	});
});
