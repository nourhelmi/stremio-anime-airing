import type { Media, MediaRef } from './anilist';
import { cached } from './cache';

// Stream addons (Torrentio, MediaFusion, Comet, TorBox, …) resolve anime by
// Kitsu id, so every AniList entry is mapped to one before it is shown.

const BASE = 'https://kitsu.app/api/edge';
const PAGE_LIMIT = 20; // Kitsu's hard max page size
const BATCH = 16; // ids per lookup; headroom for ids with several mappings
const HIT_TTL = 24 * 60 * 60 * 1000;
const MISS_TTL = 60 * 60 * 1000; // new shows get mapped on Kitsu after a while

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
	return res.json();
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

const known = new Map<number, { kitsu: number | null; at: number }>();

/** AniList id → Kitsu id for each media Kitsu has (AniList mapping first, MAL as fallback). */
export async function kitsuIdsFor(media: readonly Media[]): Promise<Map<number, number>> {
	const now = Date.now();
	const out = new Map<number, number>();
	const todo: Media[] = [];
	for (const m of media) {
		const k = known.get(m.id);
		if (k && now - k.at < (k.kitsu === null ? MISS_TTL : HIT_TTL)) {
			if (k.kitsu !== null) out.set(m.id, k.kitsu);
		} else if (!todo.some((t) => t.id === m.id)) todo.push(m);
	}
	if (todo.length === 0) return out;

	const byAnilist = await lookup('anilist/anime', todo.map((m) => m.id));
	const viaMal = todo.filter((m) => !byAnilist.has(m.id) && m.idMal !== null);
	const byMal = viaMal.length ? await lookup('myanimelist/anime', viaMal.map((m) => m.idMal!)) : new Map<number, number>();

	for (const m of todo) {
		const kitsu = byAnilist.get(m.id) ?? (m.idMal !== null ? byMal.get(m.idMal) : undefined) ?? null;
		known.set(m.id, { kitsu, at: now });
		if (kitsu !== null) out.set(m.id, kitsu);
	}
	return out;
}

/** Kitsu id → the AniList (or MAL) id to fetch details from. */
export const mediaRefFor = (kitsu: number): Promise<MediaRef | null> =>
	cached(`ref:${kitsu}`, HIT_TTL, async () => {
		const doc = await kitsuGet<MappingDoc>(`/anime/${kitsu}/mappings?page[limit]=${PAGE_LIMIT}`).catch((err: unknown) => {
			if (err instanceof Error && err.message.startsWith('Kitsu 404')) return { data: [] };
			throw err;
		});
		const find = (site: Site) => doc.data.find((m) => m.attributes.externalSite === site)?.attributes.externalId;
		const anilist = find('anilist/anime');
		if (anilist) return { anilist: Number(anilist) };
		const mal = find('myanimelist/anime');
		return mal ? { mal: Number(mal) } : null;
	});
