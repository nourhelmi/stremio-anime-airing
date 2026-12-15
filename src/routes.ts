export type Route =
	| { readonly kind: 'landing' }
	| { readonly kind: 'manifest' }
	| { readonly kind: 'catalog'; readonly type: string; readonly id: string; readonly extra: URLSearchParams }
	| { readonly kind: 'meta'; readonly type: string; readonly id: string };

const RESOURCE = /^\/(catalog|meta)\/([^/]+)\/([^/]+?)(?:\/([^/]+))?\.json$/;

const decode = (s: string): string | null => {
	try {
		return decodeURIComponent(s);
	} catch {
		return null;
	}
};

/** Stremio resource paths: `/{resource}/{type}/{id}[/{extra}].json`, extra being a urlencoded query string. */
export function parseRoute(pathname: string): Route | null {
	if (pathname === '/' || pathname === '/configure') return { kind: 'landing' };
	if (pathname === '/manifest.json') return { kind: 'manifest' };
	const m = RESOURCE.exec(pathname);
	if (!m) return null;
	const [, resource, rawType, rawId, rawExtra] = m;
	const type = decode(rawType!);
	const id = decode(rawId!);
	if (type === null || id === null) return null;
	if (resource === 'meta') return rawExtra === undefined ? { kind: 'meta', type, id } : null;
	return { kind: 'catalog', type, id, extra: new URLSearchParams(rawExtra ?? '') };
}
