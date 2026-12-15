import { describe, expect, it } from 'vitest';
import type { Airing, MediaDetail } from '../src/anilist';
import { page, PAGE_SIZE } from '../src/catalogs';
import { ago, airedPreview, lastAiredEpisode, latestPerShow, meta, plainText, videos } from '../src/present';
import { parseRoute } from '../src/routes';
import { nextSeason, seasonAt } from '../src/season';
import type { MetaPreview } from '../src/stremio';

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

describe('routes', () => {
	it('parses Stremio resource paths', () => {
		expect(parseRoute('/manifest.json')).toEqual({ kind: 'manifest' });
		expect(parseRoute('/meta/series/kitsu%3A50562.json')).toEqual({ kind: 'meta', type: 'series', id: 'kitsu:50562' });
		expect(parseRoute('/meta/series/kitsu:50562.json')).toEqual({ kind: 'meta', type: 'series', id: 'kitsu:50562' });
		const r = parseRoute('/catalog/series/anime-new-episodes/genre=Slice%20of%20Life&skip=100.json');
		expect(r?.kind).toBe('catalog');
		if (r?.kind !== 'catalog') throw new Error('unreachable');
		expect(r.id).toBe('anime-new-episodes');
		expect(r.extra.get('genre')).toBe('Slice of Life');
		expect(r.extra.get('skip')).toBe('100');
		expect(parseRoute('/catalog/series/anime-trending.json')).toMatchObject({ kind: 'catalog', id: 'anime-trending' });
	});
	it('rejects junk', () => {
		expect(parseRoute('/stream/series/kitsu:1:1.json')).toBeNull();
		expect(parseRoute('/meta/series/kitsu:1/extra.json')).toBeNull();
		expect(parseRoute('/meta/series/%E0%A4%A.json')).toBeNull();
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
