// The slice of the Stremio addon protocol this addon speaks.
// https://github.com/Stremio/stremio-addon-sdk/tree/master/docs/api

export type ContentType = 'series' | 'movie';

export interface ExtraProp {
	readonly name: string;
	readonly isRequired?: boolean;
	readonly options?: readonly string[];
}

export interface ManifestCatalog {
	readonly type: ContentType;
	readonly id: string;
	readonly name: string;
	readonly extra?: readonly ExtraProp[];
}

export interface Manifest {
	readonly id: string;
	readonly version: string;
	readonly name: string;
	readonly description: string;
	readonly types: readonly ContentType[];
	readonly idPrefixes: readonly string[];
	readonly resources: readonly (
		| 'catalog'
		| { readonly name: 'meta'; readonly types: readonly ContentType[]; readonly idPrefixes: readonly string[] }
	)[];
	readonly catalogs: readonly ManifestCatalog[];
	readonly behaviorHints?: { readonly configurable?: boolean };
}

export interface MetaPreview {
	id: string;
	type: ContentType;
	name: string;
	poster?: string;
	posterShape?: 'poster';
	background?: string;
	description?: string;
	releaseInfo?: string;
	genres?: string[];
}

export interface Video {
	id: string;
	title: string;
	season: number;
	episode: number;
	released?: string;
	thumbnail?: string;
}

export interface Meta extends MetaPreview {
	runtime?: string;
	videos?: Video[];
	trailers?: { source: string; type: 'Trailer' }[];
	behaviorHints?: { defaultVideoId?: string };
}

/** Video ids follow the Kitsu convention every anime stream addon resolves: `kitsu:<id>:<episode>`. */
export const kitsuId = (id: number): `kitsu:${number}` => `kitsu:${id}`;
export const kitsuVideoId = (id: number, episode: number): `kitsu:${number}:${number}` => `kitsu:${id}:${episode}`;

export function parseKitsuId(id: string): number | null {
	const m = /^kitsu:(\d+)$/.exec(id);
	return m ? Number(m[1]) : null;
}
