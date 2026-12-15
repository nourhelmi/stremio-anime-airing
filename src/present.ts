// Pure AniList → Stremio shaping. No I/O here, so it is all unit-testable.
import type { Airing, Media, MediaDetail } from './anilist.ts';
import { kitsuId, kitsuVideoId, type ContentType, type Meta, type MetaPreview, type Video } from './stremio.ts';

export const contentType = (m: Pick<Media, 'format'>): ContentType => (m.format === 'MOVIE' ? 'movie' : 'series');

export const title = (m: Pick<Media, 'title' | 'id'>): string => m.title.english ?? m.title.romaji ?? `AniList ${m.id}`;

export function plainText(html: string | null): string | undefined {
	if (!html) return undefined;
	const text = html
		.replace(/<br\s*\/?>/gi, '\n')
		.replace(/<[^>]+>/g, '')
		.replace(/&(amp|lt|gt|quot|#39|apos);/g, (_, e: string) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", apos: "'" })[e]!)
		.replace(/\n{3,}/g, '\n\n')
		.trim();
	return text || undefined;
}

function years(m: Pick<Media, 'startDate' | 'endDate' | 'status'>): string | undefined {
	const start = m.startDate.year;
	if (!start) return undefined;
	if (m.status === 'RELEASING' || m.status === 'HIATUS') return `${start}–`;
	const end = m.endDate.year;
	return end && end !== start ? `${start}–${end}` : String(start);
}

export function ago(seconds: number): string {
	const s = Math.max(0, Math.floor(seconds));
	if (s < 3600) return `${Math.max(1, Math.floor(s / 60))}m ago`;
	if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
	return `${Math.floor(s / 86400)}d ago`;
}

export function preview(m: Media, kitsu: number): MetaPreview {
	const p: MetaPreview = { id: kitsuId(kitsu), type: contentType(m), name: title(m), posterShape: 'poster', genres: m.genres };
	if (m.coverImage.extraLarge) p.poster = m.coverImage.extraLarge;
	const bg = m.bannerImage ?? m.coverImage.extraLarge;
	if (bg) p.background = bg;
	const desc = plainText(m.description);
	if (desc) p.description = desc;
	const y = years(m);
	if (y) p.releaseInfo = y;
	return p;
}

/** Preview for the "new episodes" feed: the episode that just aired is part of the tile. */
export function airedPreview(a: Airing & { media: Media }, kitsu: number, nowSec: number): MetaPreview {
	const p = preview(a.media, kitsu);
	p.name = `${p.name} · Ep ${a.episode}`;
	p.releaseInfo = `Ep ${a.episode} · ${ago(nowSec - a.airingAt)}`;
	return p;
}

/** Newest airing per show, newest first. Input must already be sorted newest first. */
export function latestPerShow<T extends Airing & { media: Pick<Media, 'id'> }>(airings: readonly T[]): T[] {
	const seen = new Set<number>();
	return airings.filter((a) => (seen.has(a.media.id) ? false : (seen.add(a.media.id), true)));
}

const EPISODE_TITLE = /^Episode\s+(\d+)\s*[-–:]\s*(.+)$/i;

/** Highest episode number that has actually aired. */
export function lastAiredEpisode(m: Pick<Media, 'status' | 'episodes' | 'nextAiringEpisode'>, airedNums: readonly number[]): number {
	if (m.nextAiringEpisode) return m.nextAiringEpisode.episode - 1;
	const maxAired = Math.max(0, ...airedNums);
	if (m.status === 'FINISHED') return m.episodes ?? maxAired;
	// Releasing with no announced next airing: trust the schedule, else (e.g.
	// a streaming drop AniList has no schedule for) the episode count.
	if (m.status === 'RELEASING' || m.status === 'HIATUS') return maxAired || (m.episodes ?? 0);
	return maxAired;
}

export function videos(kitsu: number, m: MediaDetail, airings: readonly Airing[], nowSec: number): Video[] {
	const aired = airings.filter((a) => a.airingAt <= nowSec);
	const airedAt = new Map(aired.map((a) => [a.episode, a.airingAt]));
	const named = new Map<number, { title: string; thumbnail: string | null }>();
	for (const se of m.streamingEpisodes) {
		const hit = se.title ? EPISODE_TITLE.exec(se.title) : null;
		if (hit) named.set(Number(hit[1]), { title: hit[2]!.trim(), thumbnail: se.thumbnail });
	}

	const last = lastAiredEpisode(m, aired.map((a) => a.episode));
	const out: Video[] = [];
	const push = (episode: number, airingAt: number | undefined) => {
		const n = named.get(episode);
		const v: Video = { id: kitsuVideoId(kitsu, episode), title: n?.title ?? `Episode ${episode}`, season: 1, episode };
		if (airingAt !== undefined) v.released = new Date(airingAt * 1000).toISOString();
		if (n?.thumbnail) v.thumbnail = n.thumbnail;
		out.push(v);
	};
	for (let ep = 1; ep <= last; ep++) push(ep, airedAt.get(ep));
	// The announced next episode shows up as upcoming, which also drives
	// Stremio's "new episode" notifications for shows in your library.
	if (m.nextAiringEpisode) push(m.nextAiringEpisode.episode, m.nextAiringEpisode.airingAt);
	return out;
}

export function meta(kitsu: number, m: MediaDetail, airings: readonly Airing[], nowSec: number): Meta {
	const base: Meta = preview(m, kitsu);
	if (m.duration) base.runtime = `${m.duration} min`;
	if (m.trailer?.site === 'youtube') base.trailers = [{ source: m.trailer.id, type: 'Trailer' }];
	if (base.type === 'movie') base.behaviorHints = { defaultVideoId: base.id };
	else base.videos = videos(kitsu, m, airings, nowSec);
	return base;
}
