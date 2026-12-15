import type { Season } from './season';

const ENDPOINT = 'https://graphql.anilist.co';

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

export interface MediaDetail extends Media {
	trailer: { id: string; site: string } | null;
	streamingEpisodes: { title: string | null; thumbnail: string | null }[];
}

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

async function gql<T>(query: string, variables: Record<string, unknown> = {}): Promise<T> {
	const res = await fetch(ENDPOINT, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': 'stremio-anime-airing/1.0' },
		body: JSON.stringify({ query, variables }),
	});
	const body = (await res.json().catch(() => null)) as { data?: T; errors?: { message: string }[] } | null;
	if (!res.ok || !body?.data) {
		const detail = body?.errors?.map((e) => e.message).join('; ') ?? res.statusText;
		throw new AniListError(`AniList ${res.status}: ${detail}`);
	}
	return body.data;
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
	perPage?: number;
}): Promise<T[]> {
	const perPage = opts.perPage ?? 50;
	const aliases = Array.from({ length: opts.pages }, (_, i) => `p${i + 1}`);
	const body = aliases
		.map((a, i) => `${a}: Page(page: ${i + 1}, perPage: ${perPage}) { pageInfo { hasNextPage } ${opts.field}(${opts.args}) { ${opts.selection} } }`)
		.join('\n');
	const vars = opts.varDefs ? `(${opts.varDefs})` : '';
	const data = await gql<Record<string, Paged<K, T>>>(`query${vars} { ${body} }`, opts.variables);
	const last = data[aliases[aliases.length - 1]!];
	if (last?.pageInfo.hasNextPage) console.warn(`${opts.field}: more than ${opts.pages * perPage} results, truncated`);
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
	});

/** Every episode broadcast in [from, to], newest first. */
export const fetchAiredBetween = (from: number, to: number): Promise<AiringWithMedia[]> =>
	pagedQuery<'airingSchedules', AiringWithMedia>({
		field: 'airingSchedules',
		args: 'airingAt_greater: $from, airingAt_lesser: $to, sort: TIME_DESC',
		selection: `episode airingAt media { ${MEDIA_FIELDS} }`,
		varDefs: '$from: Int, $to: Int',
		variables: { from, to },
		pages: 6,
	});

export type MediaRef = { anilist: number } | { mal: number };

const DETAIL_FIELDS = `${MEDIA_FIELDS} trailer { id site } streamingEpisodes { title thumbnail }`;
const AIRINGS = (idVar: string) =>
	`Page(perPage: 50) { airingSchedules(mediaId: ${idVar}, sort: EPISODE_DESC) { episode airingAt } }`;

const notFoundAsNull = (err: unknown): null => {
	// AniList answers 404 for an unknown id: "no such show", not an outage.
	if (err instanceof AniListError && err.message.startsWith('AniList 404')) return null;
	throw err;
};

/** One media plus its latest 50 airings (newest first) for episode dates. */
export async function fetchMediaDetail(ref: MediaRef): Promise<{ media: MediaDetail; airings: Airing[] } | null> {
	type Data = { Media: MediaDetail | null; Page: { airingSchedules: Airing[] } };
	if ('anilist' in ref) {
		const data = await gql<Data>(
			`query($id: Int) { Media(id: $id, type: ANIME) { ${DETAIL_FIELDS} } ${AIRINGS('$id')} }`,
			{ id: ref.anilist },
		).catch(notFoundAsNull);
		return data?.Media ? { media: data.Media, airings: data.Page.airingSchedules } : null;
	}
	const head = await gql<Pick<Data, 'Media'>>(
		`query($id: Int) { Media(idMal: $id, type: ANIME) { id } }`,
		{ id: ref.mal },
	).catch(notFoundAsNull);
	return head?.Media ? fetchMediaDetail({ anilist: head.Media.id }) : null;
}
