import { fetchAiredBetween, fetchSeason, fetchTrendingAiring, type Media } from './anilist';
import { cached } from './cache';
import { kitsuIdsFor } from './kitsu';
import { airedPreview, latestPerShow, preview } from './present';
import { nextSeason, seasonAt } from './season';
import type { ManifestCatalog, MetaPreview } from './stremio';

export const GENRES = [
	'Action', 'Adventure', 'Comedy', 'Drama', 'Ecchi', 'Fantasy', 'Horror', 'Mahou Shoujo', 'Mecha', 'Music',
	'Mystery', 'Psychological', 'Romance', 'Sci-Fi', 'Slice of Life', 'Sports', 'Supernatural', 'Thriller',
] as const;

/** Stremio pages Discover by `skip`; it keeps asking while a page comes back full. */
export const PAGE_SIZE = 100;

/** Recently-aired window: a bit over a week so weekly shows never blink out. */
const LATEST_WINDOW_SEC = 8 * 24 * 60 * 60;
/** Drops the long tail (kids' filler, 3-minute shorts nobody tracks) from the feed. */
const MIN_POPULARITY = 1000;

interface CatalogDef {
	readonly name: string;
	/** How long a built catalog is reused (isolate memo + edge cache). */
	readonly ttlSec: number;
	readonly load: (nowSec: number) => Promise<MetaPreview[]>;
}

async function withKitsu(media: readonly Media[]): Promise<MetaPreview[]> {
	const shown = media.filter((m) => !m.isAdult);
	const ids = await kitsuIdsFor(shown);
	return shown.flatMap((m) => {
		const k = ids.get(m.id);
		return k === undefined ? [] : [preview(m, k)];
	});
}

export const CATALOGS = {
	'anime-new-episodes': {
		name: 'Anime: New Episodes',
		ttlSec: 10 * 60,
		async load(now) {
			// Films show up here too when AniList tracks a TV broadcast slot for them; "Movie · Ep 1" is noise.
			const airings = latestPerShow(await fetchAiredBetween(now - LATEST_WINDOW_SEC, now)).filter(
				(a) => !a.media.isAdult && a.media.format !== 'MOVIE' && a.media.popularity >= MIN_POPULARITY,
			);
			const ids = await kitsuIdsFor(airings.map((a) => a.media));
			return airings.flatMap((a) => {
				const k = ids.get(a.media.id);
				return k === undefined ? [] : [airedPreview(a, k, now)];
			});
		},
	},
	'anime-this-season': {
		name: 'Anime: This Season',
		ttlSec: 60 * 60,
		load: async (now) => withKitsu(await fetchSeason(seasonAt(new Date(now * 1000)))),
	},
	'anime-trending': {
		name: 'Anime: Trending Now',
		ttlSec: 30 * 60,
		load: async () => withKitsu(await fetchTrendingAiring()),
	},
	'anime-next-season': {
		name: 'Anime: Next Season',
		ttlSec: 6 * 60 * 60,
		load: async (now) => withKitsu(await fetchSeason(nextSeason(seasonAt(new Date(now * 1000))))),
	},
} as const satisfies Record<string, CatalogDef>;

export type CatalogId = keyof typeof CATALOGS;

export const isCatalogId = (id: string): id is CatalogId => Object.hasOwn(CATALOGS, id);

export const manifestCatalogs: readonly ManifestCatalog[] = (Object.keys(CATALOGS) as CatalogId[]).map((id) => ({
	type: 'series',
	id,
	name: CATALOGS[id].name,
	extra: [{ name: 'genre', options: GENRES }, { name: 'skip' }],
}));

export interface CatalogQuery {
	readonly genre?: string | undefined;
	readonly skip?: number | undefined;
}

export function page(items: readonly MetaPreview[], { genre, skip = 0 }: CatalogQuery): MetaPreview[] {
	const filtered = genre ? items.filter((m) => m.genres?.includes(genre)) : items;
	return filtered.slice(skip, skip + PAGE_SIZE);
}

export async function catalog(id: CatalogId, query: CatalogQuery): Promise<MetaPreview[]> {
	const def: CatalogDef = CATALOGS[id];
	const items = await cached(`catalog:${id}`, def.ttlSec * 1000, () => def.load(Math.floor(Date.now() / 1000)));
	return page(items, query);
}
