// Isolate-local memo: dedupes concurrent loads and serves the last good value
// when the upstream fails. The edge cache (wrangler `cache.enabled`) sits in
// front of this; this layer covers cache misses landing on a warm isolate.

interface Entry<T> {
	value?: T;
	at: number;
	inflight?: Promise<T>;
}

const store = new Map<string, Entry<unknown>>();

export async function cached<T>(key: string, ttlMs: number, load: () => Promise<T>): Promise<T> {
	const entry = store.get(key) as Entry<T> | undefined;
	const now = Date.now();
	if (entry && 'value' in entry && now - entry.at < ttlMs) return entry.value as T;
	if (entry?.inflight) return entry.inflight;

	const inflight = load().then(
		(value) => {
			store.set(key, { value, at: Date.now() });
			return value;
		},
		(err: unknown) => {
			if (entry && 'value' in entry) {
				store.set(key, { value: entry.value, at: entry.at });
				console.warn(`serving stale ${key}:`, err);
				return entry.value as T;
			}
			store.delete(key);
			throw err;
		},
	);
	store.set(key, { ...entry, at: entry?.at ?? 0, inflight });
	return inflight;
}
