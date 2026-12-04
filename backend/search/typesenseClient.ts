import Typesense from "typesense";

type TypesenseClient = InstanceType<typeof Typesense.Client>;

export const DEV_DEFAULT_TYPESENSE_API_KEY = "dev-typesense-key";

let adminClient: TypesenseClient | null = null;
let searchClient: TypesenseClient | null = null;

function getConnectionConfig(env: NodeJS.ProcessEnv = process.env) {
	const host = env.TYPESENSE_HOST ?? "localhost";
	const port = Number(env.TYPESENSE_PORT ?? 8108);
	const protocol = env.TYPESENSE_PROTOCOL ?? "http";
	return { host, port, protocol };
}

export function resolveTypesenseAdminKey(env: NodeJS.ProcessEnv = process.env): string {
	const apiKey = env.TYPESENSE_API_KEY?.trim();
	if (apiKey) return apiKey;

	if (env.NODE_ENV === "production") {
		throw new Error("TYPESENSE_API_KEY must be set in production");
	}

	return DEV_DEFAULT_TYPESENSE_API_KEY;
}

export function resolveTypesenseSearchKey(env: NodeJS.ProcessEnv = process.env): string {
	const searchKey = env.TYPESENSE_SEARCH_API_KEY?.trim();
	if (searchKey) return searchKey;

	if (env.NODE_ENV === "production") {
		throw new Error("TYPESENSE_SEARCH_API_KEY must be set in production");
	}

	return env.TYPESENSE_API_KEY?.trim() || DEV_DEFAULT_TYPESENSE_API_KEY;
}

export function getTypesenseAdminClient(): TypesenseClient {
	if (!adminClient) {
		const { host, port, protocol } = getConnectionConfig();
		const apiKey = resolveTypesenseAdminKey();

		adminClient = new Typesense.Client({
			nodes: [{ host, port, protocol }],
			apiKey,
			connectionTimeoutSeconds: 5,
		});
	}
	return adminClient;
}

export function getTypesenseSearchClient(): TypesenseClient {
	if (!searchClient) {
		const { host, port, protocol } = getConnectionConfig();
		const apiKey = resolveTypesenseSearchKey();

		searchClient = new Typesense.Client({
			nodes: [{ host, port, protocol }],
			apiKey,
			connectionTimeoutSeconds: 5,
		});
	}
	return searchClient;
}

export const getTypesenseClient = getTypesenseAdminClient;

export function resetTypesenseClients(): void {
	adminClient = null;
	searchClient = null;
}
