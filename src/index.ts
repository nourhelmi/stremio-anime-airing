import { fetchMediaDetail } from './anilist';
import { cached } from './cache';
import { catalog, isCatalogId, manifestCatalogs } from './catalogs';
import { mediaRefFor } from './kitsu';
import { meta as buildMeta } from './present';
import { parseRoute } from './routes';
import { parseKitsuId, type Manifest, type Meta } from './stremio';

export const MANIFEST: Manifest = {
	id: 'community.anime-airing',
	version: '1.0.0',
	name: 'Anime Airing',
	description:
		'Seasonal anime, KissAnime style: a New Episodes row where a show jumps to the top the moment an episode airs, ' +
		'plus This Season, Trending Now and Next Season. Data from AniList; Kitsu ids, so Torrentio, MediaFusion, Comet, ' +
		'TorBox and friends find the streams.',
	types: ['series', 'movie'],
	idPrefixes: ['kitsu:'],
	resources: ['catalog', { name: 'meta', types: ['series', 'movie'], idPrefixes: ['kitsu:'] }],
	catalogs: manifestCatalogs,
	behaviorHints: { configurable: false },
};

const META_TTL_SEC = 30 * 60;

const CORS = {
	'Access-Control-Allow-Origin': '*',
	'Access-Control-Allow-Headers': '*',
	'Access-Control-Allow-Methods': 'GET, OPTIONS',
} as const;

function json(body: unknown, { maxAge, status = 200 }: { maxAge: number; status?: number }): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: {
			...CORS,
			'Content-Type': 'application/json; charset=utf-8',
			// stale-if-error: when AniList rate-limits (30 req/min) during a refresh,
			// the edge keeps serving the last good copy instead of our 502.
			'Cache-Control':
				maxAge > 0 ? `public, max-age=${maxAge}, stale-while-revalidate=${maxAge * 6}, stale-if-error=86400` : 'no-store',
		},
	});
}

const upstreamDown = (err: unknown): Response => {
	console.error(err);
	return json({ err: 'upstream unavailable, try again shortly' }, { maxAge: 0, status: 502 });
};

const metaFor = (kitsu: number): Promise<Meta | null> =>
	cached(`meta:${kitsu}`, META_TTL_SEC * 1000, async () => {
		const ref = await mediaRefFor(kitsu);
		const detail = ref && (await fetchMediaDetail(ref));
		return detail ? buildMeta(kitsu, detail.media, detail.airings, Math.floor(Date.now() / 1000)) : null;
	});

function landing(origin: string): Response {
	const manifest = `${origin}/manifest.json`;
	const install = `stremio://${manifest.replace(/^https?:\/\//, '')}`;
	const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${MANIFEST.name} · Stremio addon</title>
<style>body{font:16px/1.5 system-ui,sans-serif;background:#0f0d1a;color:#e8e6f0;max-width:40rem;margin:10vh auto;padding:0 1.5rem}
a.btn{display:inline-block;background:#7b5bf5;color:#fff;padding:.7rem 1.4rem;border-radius:.5rem;text-decoration:none;font-weight:600}
code{background:#1d1a2e;padding:.2rem .4rem;border-radius:.3rem;word-break:break-all}li{margin:.3rem 0}</style></head><body>
<h1>${MANIFEST.name}</h1><p>${MANIFEST.description}</p>
<ul>${manifestCatalogs.map((c) => `<li>${c.name}</li>`).join('')}</ul>
<p><a class="btn" href="${install}">Install in Stremio</a></p>
<p>Or paste into Stremio → Addons → search box:<br><code>${manifest}</code></p></body></html>`;
	return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=3600' } });
}

export default {
	async fetch(request): Promise<Response> {
		if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
		if (request.method !== 'GET' && request.method !== 'HEAD') return json({ err: 'method not allowed' }, { maxAge: 0, status: 405 });

		const url = new URL(request.url);
		const route = parseRoute(url.pathname);
		switch (route?.kind) {
			case 'landing':
				return landing(url.origin);
			case 'manifest':
				return json(MANIFEST, { maxAge: 60 * 60 });
			case 'catalog': {
				if (!isCatalogId(route.id)) return json({ metas: [] }, { maxAge: 60 * 60, status: 404 });
				const skip = Number(route.extra.get('skip') ?? 0);
				const query = { genre: route.extra.get('genre') ?? undefined, skip: Number.isInteger(skip) && skip > 0 ? skip : 0 };
				try {
					const metas = await catalog(route.id, query);
					return json({ metas }, { maxAge: 10 * 60 });
				} catch (err) {
					return upstreamDown(err);
				}
			}
			case 'meta': {
				const kitsu = parseKitsuId(route.id);
				if (kitsu === null) return json({ meta: null }, { maxAge: 24 * 60 * 60, status: 404 });
				try {
					const meta = await metaFor(kitsu);
					return meta ? json({ meta }, { maxAge: META_TTL_SEC }) : json({ meta: null }, { maxAge: 60 * 60, status: 404 });
				} catch (err) {
					return upstreamDown(err);
				}
			}
			case undefined:
				return json({ err: 'not found' }, { maxAge: 60 * 60, status: 404 });
		}
	},
} satisfies ExportedHandler;
