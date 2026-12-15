import type { Season } from './season.ts';

const ENDPOINT = 'https://graphql.anilist.co';
/** AniList allows 30 req/min (degraded mode); stay under it with even spacing. */
const MIN_GAP_MS = 2_100;
const MAX_ATTEMPTS = 4;

export type MediaFormat = 'TV' | 'TV_SHORT' | 'MOVIE' | 'SPECIAL' | 'OVA' | 'ONA' | 'MUSIC';
export type MediaStatus = 'FINISHED' | 'RELEASING' | 'NOT_YET_RELEASED' | 'CANCELLED' | 'HIATUS';

export interface Media {
	id: number;
	idMal: number | null;
	format: MediaFormat | null;
	status: MediaStatus | null;
	episodes: number | null;
	duration: number | null;
	isAdult: boolean;
	popularity: number;
	genres: string[];
	title: { romaji: string | null; english: string | null };
	coverImage: { extraLarge: string | null };
	bannerImage: string | null;
	description: string | null;
	startDate: { year: number | null };
	endDate: { year: number | null };
	nextAiringEpisode: { episode: number; airingAt: number } | null;
}

/** What a detail page needs beyond the catalog fields. */
export interface MediaExtras {
	trailer: { id: string; site: string } | null;
	streamingEpisodes: { title: string | null; thumbnail: string | null }[];
}

export type MediaDetail = Media & MediaExtras;

export interface Airing {
	episode: number;
	airingAt: number;
}

export interface AiringWithMedia extends Airing {
	media: Media;
}

const MEDIA_FIELDS = /* GraphQL */ `
	id idMal format status episodes duration isAdult popularity genres
	title { romaji english }
	coverImage { extraLarge }
	bannerImage
	description(asHtml: false)
	startDate { year }
	endDate { year }
	nextAiringEpisode { episode airingAt }
`;

export class AniListError extends Error {
	override name = 'AniListError';
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let nextSlot = 0;

async function gql<T>(query: string, variables: Record<string, unknown> = {}): Promise<T> {
	for (let attempt = 1; ; attempt++) {
		const wait = nextSlot - Date.now();
		nextSlot = Math.max(nextSlot, Date.now()) + MIN_GAP_MS;
		if (wait > 0) await sleep(wait);

		const res = await fetch(ENDPOINT, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
			body: JSON.stringify({ query, variables }),
		});
		const body = (await res.json().catch(() => null)) as { data?: T; errors?: { message: string }[] } | null;
		if (res.ok && body?.data) return body.data;

		const detail = body?.errors?.map((e) => e.message).join('; ') ?? res.statusText;
		const retryable = res.status === 429 || res.status >= 500;
		if (!retryable || attempt >= MAX_ATTEMPTS) throw new AniListError(`AniList ${res.status}: ${detail}`);
		const retryAfter = Number(res.headers.get('retry-after'));
		const backoff = (Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : 30 * attempt) * 1000;
		console.warn(`AniList ${res.status}, retrying in ${backoff / 1000}s (${attempt}/${MAX_ATTEMPTS - 1})`);
		nextSlot = Date.now() + backoff;
	}
}

type Paged<K extends string, T> = { pageInfo: { hasNextPage: boolean } } & { [P in K]: T[] };

/**
 * Fetch `pages` AniList pages in ONE request via aliases (p1, p2, …): the API
 * is rate limited per request, not per page.
 */
async function pagedQuery<K extends 'media' | 'airingSchedules', T>(opts: {
	field: K;
	args: string;
	selection: string;
	varDefs?: string;
	variables?: Record<string, unknown>;
	pages: number;
	/** Set false where the cap is the point (e.g. "top 100 trending"). */
	warnTruncated?: boolean;
}): Promise<T[]> {
	const aliases = Array.from({ length: opts.pages }, (_, i) => `p${i + 1}`);
	const body = aliases
		.map((a, i) => `${a}: Page(page: ${i + 1}, perPage: 50) { pageInfo { hasNextPage } ${opts.field}(${opts.args}) { ${opts.selection} } }`)
		.join('\n');
	const vars = opts.varDefs ? `(${opts.varDefs})` : '';
	const data = await gql<Record<string, Paged<K, T>>>(`query${vars} { ${body} }`, opts.variables);
	if (opts.warnTruncated !== false && data[aliases.at(-1)!]?.pageInfo.hasNextPage) console.warn(`${opts.field}(${opts.args}): truncated at ${opts.pages * 50}`);
	return aliases.flatMap((a) => data[a]?.[opts.field] ?? []);
}

export const fetchSeason = ({ season, year }: Season): Promise<Media[]> =>
	pagedQuery<'media', Media>({
		field: 'media',
		args: 'type: ANIME, season: $season, seasonYear: $year, isAdult: false, sort: POPULARITY_DESC',
		selection: MEDIA_FIELDS,
		varDefs: '$season: MediaSeason, $year: Int',
		variables: { season, year },
		pages: 3,
	});

export const fetchTrendingAiring = (): Promise<Media[]> =>
	pagedQuery<'media', Media>({
		field: 'media',
		args: 'type: ANIME, status: RELEASING, isAdult: false, sort: TRENDING_DESC',
		selection: MEDIA_FIELDS,
		pages: 2,
		warnTruncated: false,
	});

/** Every episode broadcast in (from, to), newest first. */
export const fetchAiredBetween = (from: number, to: number): Promise<AiringWithMedia[]> =>
	pagedQuery<'airingSchedules', AiringWithMedia>({
		field: 'airingSchedules',
		args: 'airingAt_greater: $from, airingAt_lesser: $to, sort: TIME_DESC',
		selection: `episode airingAt media { ${MEDIA_FIELDS} }`,
		varDefs: '$from: Int, $to: Int',
		variables: { from, to },
		pages: 6,
	});

/** AniList caps a nested airingSchedule at 25 nodes (oldest first). */
const NESTED_AIRINGS = 25;

/**
 * Trailer, episode titles and airing dates for many shows: 50 shows per request,
 * plus one top-up request for long runners whose nested schedule got capped.
 */
export async function fetchDetails(
	ids: readonly number[],
	nowSec: number,
): Promise<Map<number, { extras: MediaExtras; airings: Airing[] }>> {
	type Row = MediaExtras & { id: number; airingSchedule: { nodes: Airing[] } };
	const out = new Map<number, { extras: MediaExtras; airings: Airing[] }>();
	for (let i = 0; i < ids.length; i += 50) {
		const batch = ids.slice(i, i + 50);
		const { Page } = await gql<{ Page: { media: Row[] } }>(
			`query($ids: [Int]) { Page(perPage: 50) { media(id_in: $ids, type: ANIME) {
				id trailer { id site } streamingEpisodes { title thumbnail }
				airingSchedule(perPage: ${NESTED_AIRINGS}, notYetAired: false) { nodes { episode airingAt } }
			} } }`,
			{ ids: batch },
		);
		for (const { id, trailer, streamingEpisodes, airingSchedule } of Page.media) {
			out.set(id, { extras: { trailer, streamingEpisodes }, airings: airingSchedule.nodes });
		}
	}

	const capped = [...out].filter(([, d]) => d.airings.length >= NESTED_AIRINGS).map(([id]) => id);
	if (capped.length) {
		const recent = await pagedQuery<'airingSchedules', Airing & { mediaId: number }>({
			field: 'airingSchedules',
			args: 'mediaId_in: $ids, airingAt_greater: $from, airingAt_lesser: $to, sort: TIME_DESC',
			selection: 'mediaId episode airingAt',
			varDefs: '$ids: [Int], $from: Int, $to: Int',
			variables: { ids: capped, from: nowSec - 60 * 24 * 60 * 60, to: nowSec },
			pages: 4,
		});
		for (const { mediaId, episode, airingAt } of recent) out.get(mediaId)?.airings.push({ episode, airingAt });
	}
	return out;
}
