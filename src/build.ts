// Fetches AniList + Kitsu and writes the static addon to the given directory.
// Usage: node src/build.ts dist
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fetchDetails } from './anilist.ts';
import { CATALOG_IDS, CATALOGS, type CatalogId, type Entry, type Loaded } from './catalogs.ts';
import { meta } from './present.ts';
import { renderSite } from './site.ts';
import type { Meta } from './stremio.ts';

/** Refuse to publish if AniList hands back a suspiciously empty catalog (outage, schema change). */
const MIN_ITEMS: Record<CatalogId, number> = {
	'anime-new-episodes': 15,
	'anime-this-season': 15,
	'anime-trending': 15,
	'anime-next-season': 0,
};

async function main(outDir: string) {
	const started = Date.now();
	const now = Math.floor(started / 1000);

	const loaded = {} as Record<CatalogId, Loaded>;
	for (const id of CATALOG_IDS) {
		loaded[id] = await CATALOGS[id].load(now);
		const n = loaded[id].entries.length;
		console.log(`${id}: ${n} shows`);
		if (n < MIN_ITEMS[id]) throw new Error(`${id} has only ${n} shows (< ${MIN_ITEMS[id]}); not publishing`);
	}

	// One detail page per Kitsu id, whichever catalog it came from.
	const shows = new Map<number, Entry>();
	for (const id of CATALOG_IDS) for (const e of loaded[id].entries) if (!shows.has(e.kitsu)) shows.set(e.kitsu, e);

	const details = await fetchDetails([...new Set([...shows.values()].map((e) => e.media.id))], now);
	const feed = loaded['anime-new-episodes'].airings;
	const metas: Meta[] = [];
	for (const { media, kitsu } of shows.values()) {
		const d = details.get(media.id);
		if (!d) continue; // no detail page; Stremio falls back to other meta addons
		metas.push(meta(kitsu, { ...media, ...d.extras }, [...d.airings, ...(feed.get(media.id) ?? [])], now));
	}
	console.log(`detail pages: ${metas.length}/${shows.size}`);

	const files = renderSite({
		catalogs: Object.fromEntries(CATALOG_IDS.map((id) => [id, loaded[id].entries.map((e) => e.preview)])) as Record<
			CatalogId,
			Entry['preview'][]
		>,
		metas,
		builtAt: new Date(started),
	});

	await rm(outDir, { recursive: true, force: true });
	for (const [path, body] of files) {
		const full = join(outDir, path);
		await mkdir(dirname(full), { recursive: true });
		await writeFile(full, body);
	}
	console.log(`wrote ${files.size} files to ${outDir} in ${((Date.now() - started) / 1000).toFixed(1)}s`);
}

await main(process.argv[2] ?? 'dist');
