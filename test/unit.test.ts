import { describe, expect, it } from 'vitest';
import type { Airing, MediaDetail } from '../src/anilist.ts';
import { CATALOG_IDS, isListed, page, PAGE_SIZE, type CatalogId } from '../src/catalogs.ts';
import { ago, airedPreview, lastAiredEpisode, latestPerShow, meta, plainText, videos } from '../src/present.ts';
import { nextSeason, seasonAt } from '../src/season.ts';
import { MANIFEST, renderSite } from '../src/site.ts';
import type { MetaPreview } from '../src/stremio.ts';

const media = (over: Partial<MediaDetail> = {}): MediaDetail => ({
	id: 1,
	idMal: 2,
	format: 'TV',
	status: 'RELEASING',
	episodes: 12,
	duration: 24,
	isAdult: false,
	popularity: 5000,
	genres: ['Action'],
	title: { romaji: 'Romaji', english: 'English' },
	coverImage: { extraLarge: 'https://img/poster.jpg' },
	bannerImage: null,
	description: 'Line one<br>Line <i>two</i> &amp; more',
	startDate: { year: 2026 },
	endDate: { year: null },
	nextAiringEpisode: null,
	trailer: null,
	streamingEpisodes: [],
	...over,
});

describe('season', () => {
	it('uses the Japanese broadcast calendar', () => {
		expect(seasonAt(new Date('2026-12-16T12:00:00Z'))).toEqual({ season: 'FALL', year: 2026 });
		expect(seasonAt(new Date('2026-01-01T00:00:00Z'))).toEqual({ season: 'WINTER', year: 2026 });
		expect(seasonAt(new Date('2026-04-01T00:00:00Z'))).toEqual({ season: 'SPRING', year: 2026 });
		// 2026-12-31 16:00 UTC is already Jan 1 in Japan
		expect(seasonAt(new Date('2026-12-31T16:00:00Z'))).toEqual({ season: 'WINTER', year: 2027 });
	});
	it('rolls the year after fall', () => {
		expect(nextSeason({ season: 'FALL', year: 2026 })).toEqual({ season: 'WINTER', year: 2027 });
		expect(nextSeason({ season: 'SUMMER', year: 2026 })).toEqual({ season: 'FALL', year: 2026 });
	});
});

describe('present', () => {
	it('strips AniList markup', () => {
		expect(plainText('Line one<br>Line <i>two</i> &amp; more')).toBe('Line one\nLine two & more');
		expect(plainText(null)).toBeUndefined();
	});
	it('formats relative time', () => {
		expect(ago(30)).toBe('1m ago');
		expect(ago(3 * 3600 + 5)).toBe('3h ago');
		expect(ago(2 * 86400)).toBe('2d ago');
	});
	it('keeps only the newest airing per show', () => {
		const a = (id: number, episode: number) => ({ episode, airingAt: 0, media: { id } });
		expect(latestPerShow([a(1, 5), a(2, 3), a(1, 4)]).map((x) => [x.media.id, x.episode])).toEqual([
			[1, 5],
			[2, 3],
		]);
	});
	it('puts the fresh episode on the tile', () => {
		const p = airedPreview({ episode: 11, airingAt: 1000, media: media() }, 42, 1000 + 3 * 3600);
		expect(p).toMatchObject({ id: 'kitsu:42', type: 'series', name: 'English · Ep 11', releaseInfo: 'Ep 11 · 3h ago' });
	});

	describe('lastAiredEpisode', () => {
		it('trusts the next scheduled episode', () => {
			expect(lastAiredEpisode(media({ nextAiringEpisode: { episode: 8, airingAt: 0 } }), [7, 6])).toBe(7);
		});
		it('uses the episode count once finished', () => {
			expect(lastAiredEpisode(media({ status: 'FINISHED', episodes: 24 }), [24, 23])).toBe(24);
		});
		it('does not invent unaired episodes for a releasing show without a next date', () => {
			expect(lastAiredEpisode(media({ episodes: 24 }), [11, 10])).toBe(11);
		});
		it('falls back to the count for a streaming drop with no schedule', () => {
			expect(lastAiredEpisode(media({ episodes: 10 }), [])).toBe(10);
		});
		it('shows nothing for an unreleased show', () => {
			expect(lastAiredEpisode(media({ status: 'NOT_YET_RELEASED', episodes: 12 }), [])).toBe(0);
		});
	});

	it('builds Kitsu episode videos with dates, titles and the upcoming one', () => {
		const m = media({
			nextAiringEpisode: { episode: 4, airingAt: 4000 },
			streamingEpisodes: [{ title: 'Episode 2 - The Second One', thumbnail: 'https://img/2.jpg' }],
		});
		const airings: Airing[] = [
			{ episode: 4, airingAt: 4000 },
			{ episode: 3, airingAt: 3000 },
			{ episode: 2, airingAt: 2000 },
		];
		const v = videos(42, m, airings, 3500);
		expect(v.map((x) => x.id)).toEqual(['kitsu:42:1', 'kitsu:42:2', 'kitsu:42:3', 'kitsu:42:4']);
		expect(v[0]).toEqual({ id: 'kitsu:42:1', title: 'Episode 1', season: 1, episode: 1 });
		expect(v[1]).toMatchObject({ title: 'The Second One', thumbnail: 'https://img/2.jpg', released: new Date(2_000_000).toISOString() });
		expect(v[3]).toMatchObject({ episode: 4, released: new Date(4_000_000).toISOString() });
	});

	it('makes movies playable directly', () => {
		const m = meta(7, media({ format: 'MOVIE', status: 'FINISHED', episodes: 1 }), [], 0);
		expect(m).toMatchObject({ id: 'kitsu:7', type: 'movie', behaviorHints: { defaultVideoId: 'kitsu:7' } });
		expect(m.videos).toBeUndefined();
	});
});

describe('listing rules', () => {
	const now = Date.UTC(2026, 11, 16) / 1000;
	const m = (popularity: number, year: number, isAdult = false) => ({ popularity, startDate: { year }, isAdult });
	it('keeps fresh niche shows but drops old niche long-runners', () => {
		expect(isListed(m(2044, 2026), now, 1000)).toBe(true); // a new seasonal show
		expect(isListed(m(2591, 1969), now, 1000)).toBe(false); // Sazae-san
		expect(isListed(m(8212, 2005), now, 1000)).toBe(false); // Doraemon
		expect(isListed(m(300_000, 1999), now, 1000)).toBe(true); // One Piece
	});
	it('applies the popularity floor and hides adult entries', () => {
		expect(isListed(m(500, 2026), now, 1000)).toBe(false);
		expect(isListed(m(500, 2027), now)).toBe(true); // next season: no floor
		expect(isListed(m(50_000, 2026, true), now)).toBe(false);
	});
});

describe('catalog paging', () => {
	const items: MetaPreview[] = Array.from({ length: 250 }, (_, i) => ({
		id: `kitsu:${i}`,
		type: 'series',
		name: String(i),
		genres: i % 2 ? ['Action'] : ['Romance'],
	}));
	it('pages by skip', () => {
		expect(page(items, {})).toHaveLength(PAGE_SIZE);
		expect(page(items, { skip: 200 })).toHaveLength(50);
		expect(page(items, { skip: 300 })).toEqual([]);
	});
	it('filters by genre before paging', () => {
		const action = page(items, { genre: 'Action', skip: 100 });
		expect(action).toHaveLength(25);
		expect(action.every((m) => m.genres?.includes('Action'))).toBe(true);
	});
});

describe('static site', () => {
	const tile = (i: number, genres: string[]): MetaPreview => ({ id: `kitsu:${i}`, type: 'series', name: String(i), genres });
	const big = Array.from({ length: 150 }, (_, i) => tile(i, i < 120 ? ['Slice of Life'] : ['Action']));
	const catalogs = Object.fromEntries(CATALOG_IDS.map((id) => [id, [] as MetaPreview[]])) as Record<CatalogId, MetaPreview[]>;
	catalogs['anime-this-season'] = big;
	const files = renderSite({
		catalogs,
		metas: [{ id: 'kitsu:7', type: 'movie', name: 'Film' }, { id: 'kitsu:8', type: 'series', name: 'Show', videos: [] }],
		builtAt: new Date(0),
	});
	const read = (path: string) => {
		const body = files.get(path);
		if (body === undefined) throw new Error(`missing ${path}`);
		return JSON.parse(body) as { metas: MetaPreview[] };
	};

	it('serves the manifest and every catalog root', () => {
		expect(JSON.parse(files.get('manifest.json')!)).toEqual(MANIFEST);
		for (const id of CATALOG_IDS) expect(read(`catalog/series/${id}.json`).metas).toBeInstanceOf(Array);
	});
	it('pages until a short page, so Stremio never hits a 404', () => {
		expect(read('catalog/series/anime-this-season.json').metas).toHaveLength(100);
		expect(read('catalog/series/anime-this-season/skip=100.json').metas).toHaveLength(50);
		expect(files.has('catalog/series/anime-this-season/skip=200.json')).toBe(false);
		// an empty catalog still answers its root
		expect(read('catalog/series/anime-next-season.json').metas).toEqual([]);
	});
	it('writes every genre in every spelling and param order', () => {
		expect(read('catalog/series/anime-this-season/genre=Slice of Life.json').metas).toHaveLength(100);
		expect(read('catalog/series/anime-this-season/genre=Slice+of+Life.json').metas).toHaveLength(100);
		expect(read('catalog/series/anime-this-season/genre=Slice+of+Life&skip=100.json').metas).toHaveLength(20);
		expect(read('catalog/series/anime-this-season/skip=100&genre=Slice of Life.json').metas).toHaveLength(20);
		expect(read('catalog/series/anime-trending/genre=Mecha.json').metas).toEqual([]);
	});
	it('puts metas under their own type', () => {
		expect(JSON.parse(files.get('meta/movie/kitsu:7.json')!).meta.name).toBe('Film');
		expect(JSON.parse(files.get('meta/series/kitsu:8.json')!).meta.name).toBe('Show');
	});
});
