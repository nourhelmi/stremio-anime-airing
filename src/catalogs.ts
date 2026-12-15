import { fetchAiredBetween, fetchSeason, fetchTrendingAiring, type Airing, type Media } from './anilist.ts';
import { kitsuIdsFor } from './kitsu.ts';
import { airedPreview, latestPerShow, preview } from './present.ts';
import { nextSeason, seasonAt } from './season.ts';
import type { ManifestCatalog, MetaPreview } from './stremio.ts';

export const GENRES = [
	'Action', 'Adventure', 'Comedy', 'Drama', 'Ecchi', 'Fantasy', 'Horror', 'Mahou Shoujo', 'Mecha', 'Music',
	'Mystery', 'Psychological', 'Romance', 'Sci-Fi', 'Slice of Life', 'Sports', 'Supernatural', 'Thriller',
] as const;

/** Stremio pages Discover by `skip`; it keeps asking while a page comes back full. */
export const PAGE_SIZE = 100;

/** Recently-aired window: a bit over a week so weekly shows never blink out. */
const LATEST_WINDOW_SEC = 8 * 24 * 60 * 60;
/** Drops the long tail (3-minute shorts, kids' filler nobody tracks) from the busy rows. */
const MIN_POPULARITY = 1000;
/**
 * Sazae-san, Anpanman, Doraemon and friends air forever and would sit at the
 * top of "New Episodes" daily. A show that started this long ago must be at
 * least this popular to be listed (One Piece and Conan clear it easily).
 */
const LONG_RUNNER_YEARS = 2;
const LONG_RUNNER_MIN_POPULARITY = 10_000;

export function isListed(m: Pick<Media, 'isAdult' | 'popularity' | 'startDate'>, nowSec: number, minPopularity = 0): boolean {
	if (m.isAdult || m.popularity < minPopularity) return false;
	const age = new Date(nowSec * 1000).getUTCFullYear() - (m.startDate.year ?? Infinity);
	return age < LONG_RUNNER_YEARS || m.popularity >= LONG_RUNNER_MIN_POPULARITY;
}

/** One catalog row: the tile, plus what built it (the detail page needs the media). */
export interface Entry {
	readonly media: Media;
	readonly kitsu: number;
	readonly preview: MetaPreview;
}

export interface Loaded {
	readonly entries: Entry[];
	/** Exact airings seen while loading; they date episodes on detail pages. */
	readonly airings: ReadonlyMap<number, readonly Airing[]>;
}

interface CatalogDef {
	readonly name: string;
	readonly load: (nowSec: number) => Promise<Loaded>;
}

async function withKitsu(media: readonly Media[], nowSec: number, minPopularity = 0): Promise<Loaded> {
	const shown = media.filter((m) => isListed(m, nowSec, minPopularity));
	const ids = await kitsuIdsFor(shown);
	const entries = shown.flatMap((media) => {
		const kitsu = ids.get(media.id);
		return kitsu === undefined ? [] : [{ media, kitsu, preview: preview(media, kitsu) }];
	});
	return { entries, airings: new Map() };
}

export const CATALOGS = {
	'anime-new-episodes': {
		name: 'Anime: New Episodes',
		async load(now) {
			const all = await fetchAiredBetween(now - LATEST_WINDOW_SEC, now);
			const airings = new Map<number, Airing[]>();
			for (const { media, episode, airingAt } of all) {
				const list = airings.get(media.id) ?? [];
				list.push({ episode, airingAt });
				airings.set(media.id, list);
			}
			// Films show up here when AniList tracks a TV broadcast slot for them; "Movie · Ep 1" is noise.
			const latest = latestPerShow(all).filter((a) => a.media.format !== 'MOVIE' && isListed(a.media, now, MIN_POPULARITY));
			const ids = await kitsuIdsFor(latest.map((a) => a.media));
			const entries = latest.flatMap((a) => {
				const kitsu = ids.get(a.media.id);
				return kitsu === undefined ? [] : [{ media: a.media, kitsu, preview: airedPreview(a, kitsu, now) }];
			});
			return { entries, airings };
		},
	},
	'anime-this-season': {
		name: 'Anime: This Season',
		load: async (now) => withKitsu(await fetchSeason(seasonAt(new Date(now * 1000))), now),
	},
	'anime-trending': {
		name: 'Anime: Trending Now',
		load: async (now) => withKitsu(await fetchTrendingAiring(), now, MIN_POPULARITY),
	},
	'anime-next-season': {
		name: 'Anime: Next Season',
		load: async (now) => withKitsu(await fetchSeason(nextSeason(seasonAt(new Date(now * 1000)))), now),
	},
} as const satisfies Record<string, CatalogDef>;

export type CatalogId = keyof typeof CATALOGS;
export const CATALOG_IDS = Object.keys(CATALOGS) as CatalogId[];

export const manifestCatalogs: readonly ManifestCatalog[] = CATALOG_IDS.map((id) => ({
	type: 'series',
	id,
	name: CATALOGS[id].name,
	extra: [{ name: 'genre', options: GENRES }, { name: 'skip' }],
}));

export function page(items: readonly MetaPreview[], { genre, skip = 0 }: { genre?: string; skip?: number }): MetaPreview[] {
	const filtered = genre ? items.filter((m) => m.genres?.includes(genre)) : items;
	return filtered.slice(skip, skip + PAGE_SIZE);
}
