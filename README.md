# Anime Airing — Stremio addon

Seasonal anime catalogs for Stremio, KissAnime style:

| Row | What's in it |
| --- | --- |
| **Anime: New Episodes** | Everything that aired in the last 8 days, newest episode first. A show jumps to the top when its next episode airs. Tiles read `Title · Ep 11`. |
| **Anime: This Season** | The current cour (Jan/Apr/Jul/Oct), by popularity. |
| **Anime: Trending Now** | Airing shows, by AniList trending score. |
| **Anime: Next Season** | What's coming next cour. |

All rows filter by genre in Discover. Ids are Kitsu (`kitsu:123`, episodes `kitsu:123:5`), so the stream
addons you already have (Torrentio, MediaFusion, Comet, TorBox, …) find the streams. Detail pages carry real
air dates plus the next episode as "upcoming", which feeds Stremio's new-episode notifications.

## How it runs

A static addon: no server. GitHub Actions rebuilds every ~10 minutes from AniList (airing schedule, seasons,
trending) and Kitsu (id mapping), and publishes to GitHub Pages. AniList blocks Cloudflare Workers, which is why
this isn't a Worker.

Filters: adult entries are out; New Episodes and Trending need AniList popularity ≥ 1000; shows that started 2+
years ago need ≥ 10k (keeps One Piece and Conan, drops Sazae-san and the daily kids' shows).

## Local

```bash
npm ci
npm test
npm run build   # writes dist/
```

Node ≥ 22.18 (runs the TypeScript directly).
