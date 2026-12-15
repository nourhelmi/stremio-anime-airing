export const SEASONS = ['WINTER', 'SPRING', 'SUMMER', 'FALL'] as const;
export type SeasonName = (typeof SEASONS)[number];
export interface Season {
	readonly season: SeasonName;
	readonly year: number;
}

const JST_OFFSET_MS = 9 * 60 * 60 * 1000;

/**
 * Broadcast season (cour) by Japanese calendar: Jan–Mar winter, Apr–Jun spring,
 * Jul–Sep summer, Oct–Dec fall. Matches how AniList files `season`/`seasonYear`
 * for shows in practice (a January premiere is WINTER of that year).
 */
export function seasonAt(date: Date): Season {
	const jst = new Date(date.getTime() + JST_OFFSET_MS);
	return { season: SEASONS[Math.floor(jst.getUTCMonth() / 3)]!, year: jst.getUTCFullYear() };
}

export function nextSeason({ season, year }: Season): Season {
	const i = SEASONS.indexOf(season);
	return i === SEASONS.length - 1 ? { season: SEASONS[0], year: year + 1 } : { season: SEASONS[i + 1]!, year };
}

export const seasonLabel = ({ season, year }: Season): string => `${season[0]}${season.slice(1).toLowerCase()} ${year}`;
