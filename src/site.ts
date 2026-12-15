// Renders the addon as static files. Stremio fetches `/{resource}/{type}/{id}[/{extra}].json`,
// so every URL it can ask for is materialized up front. Pure: no I/O.
import { CATALOG_IDS, GENRES, manifestCatalogs, page, PAGE_SIZE, type CatalogId } from './catalogs.ts';
import type { Manifest, Meta, MetaPreview } from './stremio.ts';

export const MANIFEST: Manifest = {
	id: 'community.anime-airing',
	version: '1.0.0',
	name: 'Anime Airing',
	description:
		'Seasonal anime, KissAnime style: a New Episodes row where a show jumps to the top when its episode airs, ' +
		'plus This Season, Trending Now and Next Season. Data from AniList, Kitsu ids so Torrentio, MediaFusion, ' +
		'Comet, TorBox and friends find the streams. Refreshed every ~10 minutes.',
	types: ['series', 'movie'],
	idPrefixes: ['kitsu:'],
	resources: ['catalog', { name: 'meta', types: ['series', 'movie'], idPrefixes: ['kitsu:'] }],
	catalogs: manifestCatalogs,
	behaviorHints: { configurable: false },
};

export interface SiteInput {
	readonly catalogs: Readonly<Record<CatalogId, readonly MetaPreview[]>>;
	readonly metas: readonly Meta[];
	readonly builtAt: Date;
}

/**
 * Extra segments for one filter, in every spelling a client may use: Stremio
 * form-encodes (space → `+`), others percent-encode (decoded to a space by the
 * static host), and the param order of genre/skip isn't guaranteed.
 */
function extraSegments(genre: string | undefined, skip: number): string[] {
	const g = genre === undefined ? [] : [...new Set([genre, genre.replaceAll(' ', '+')])].map((v) => `genre=${v}`);
	const s = skip > 0 ? [`skip=${skip}`] : [];
	if (g.length === 0) return s;
	if (s.length === 0) return g;
	return g.flatMap((gp) => [`${gp}&${s[0]}`, `${s[0]}&${gp}`]);
}

const json = (body: unknown) => JSON.stringify(body);

export function renderSite({ catalogs, metas, builtAt }: SiteInput): Map<string, string> {
	const files = new Map<string, string>();
	files.set('manifest.json', json(MANIFEST));
	files.set('.nojekyll', '');

	for (const id of CATALOG_IDS) {
		const items = catalogs[id];
		for (const genre of [undefined, ...GENRES]) {
			// Write pages until one comes back short: Stremio asks for the next
			// page only after a full one, and must not get a 404 for it.
			for (let skip = 0; ; skip += PAGE_SIZE) {
				const metasPage = page(items, genre === undefined ? { skip } : { genre, skip });
				const body = json({ metas: metasPage });
				if (genre === undefined && skip === 0) files.set(`catalog/series/${id}.json`, body);
				for (const extra of extraSegments(genre, skip)) files.set(`catalog/series/${id}/${extra}.json`, body);
				if (metasPage.length < PAGE_SIZE) break;
			}
		}
	}

	for (const meta of metas) files.set(`meta/${meta.type}/${meta.id}.json`, json({ meta }));
	files.set('index.html', landing(builtAt));
	return files;
}

function landing(builtAt: Date): string {
	const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
	return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(MANIFEST.name)} · Stremio addon</title>
<style>body{font:16px/1.5 system-ui,sans-serif;background:#0f0d1a;color:#e8e6f0;max-width:40rem;margin:10vh auto;padding:0 1.5rem}
a.btn{display:inline-block;background:#7b5bf5;color:#fff;padding:.7rem 1.4rem;border-radius:.5rem;text-decoration:none;font-weight:600}
code{background:#1d1a2e;padding:.2rem .4rem;border-radius:.3rem;word-break:break-all}li{margin:.3rem 0}small{opacity:.6}</style></head><body>
<h1>${esc(MANIFEST.name)}</h1><p>${esc(MANIFEST.description)}</p>
<ul>${manifestCatalogs.map((c) => `<li>${esc(c.name)}</li>`).join('')}</ul>
<p><a class="btn" id="install" href="#">Install in Stremio</a></p>
<p>Or paste into Stremio → Addons → search box:<br><code id="url"></code></p>
<p><small>Last refreshed ${builtAt.toISOString().replace('T', ' ').slice(0, 16)} UTC</small></p>
<script>const m=new URL('manifest.json',location.href).href;document.getElementById('url').textContent=m;document.getElementById('install').href='stremio://'+m.replace(/^https?:\\/\\//,'')</script>
</body></html>`;
}
