import type { Media } from './anilist.ts';

// Stream addons (Torrentio, MediaFusion, Comet, TorBox, …) resolve anime by
// Kitsu id, so every AniList entry is mapped to one before it is shown.

const BASE = 'https://kitsu.app/api/edge';
const PAGE_LIMIT = 20; // Kitsu's hard max page size
const BATCH = 16; // ids per lookup; headroom for ids with several mappings

type Site = 'anilist/anime' | 'myanimelist/anime';

interface MappingDoc {
	data: {
		attributes: { externalSite: string; externalId: string };
		relationships?: { item?: { data?: { type: string; id: string } | null } };
	}[];
}

async function kitsuGet<T>(path: string): Promise<T> {
	const res = await fetch(`${BASE}${path}`, { headers: { Accept: 'application/vnd.api+json' } });
	if (!res.ok) throw new Error(`Kitsu ${res.status} for ${path}`);
	return (await res.json()) as T;
}

/** external id → kitsu anime id, for every external id Kitsu knows. */
async function lookup(site: Site, ids: readonly number[]): Promise<Map<number, number>> {
	const batches = Array.from({ length: Math.ceil(ids.length / BATCH) }, (_, i) => ids.slice(i * BATCH, (i + 1) * BATCH));
	const docs = await Promise.all(
		batches.map((batch) =>
			kitsuGet<MappingDoc>(
				`/mappings?filter[externalSite]=${site}&filter[externalId]=${batch.join(',')}` +
					`&include=item&fields[anime]=slug&page[limit]=${PAGE_LIMIT}`,
			),
		),
	);
	const out = new Map<number, number>();
	for (const m of docs.flatMap((d) => d.data)) {
		const item = m.relationships?.item?.data;
		if (item?.type === 'anime') out.set(Number(m.attributes.externalId), Number(item.id));
	}
	return out;
}

/** AniList id → Kitsu id for each media Kitsu has (AniList mapping first, MAL as fallback). */
export async function kitsuIdsFor(media: readonly Media[]): Promise<Map<number, number>> {
	const out = new Map<number, number>();
	const todo = [...new Map(media.map((m) => [m.id, m])).values()];
	if (todo.length === 0) return out;

	const byAnilist = await lookup('anilist/anime', todo.map((m) => m.id));
	const viaMal = todo.filter((m) => !byAnilist.has(m.id) && m.idMal !== null);
	const byMal = viaMal.length ? await lookup('myanimelist/anime', viaMal.map((m) => m.idMal!)) : new Map<number, number>();

	for (const m of todo) {
		const kitsu = byAnilist.get(m.id) ?? (m.idMal !== null ? byMal.get(m.idMal) : undefined);
		if (kitsu !== undefined) out.set(m.id, kitsu);
	}
	return out;
}
