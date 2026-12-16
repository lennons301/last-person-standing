export type GameModeKey = 'classic' | 'turbo' | 'cup'

/**
 * Player-facing name for each mode. `turbo` reads as "Lightning" everywhere a
 * player sees it — the stored `mode` value, filenames, component/variable
 * names and test descriptions all keep `turbo`; this is the one place the
 * display string lives, so it can't drift across the mode picker, the rules
 * dialog, the game cards and the summary pages.
 */
export const GAME_MODE_LABELS: Record<GameModeKey, string> = {
	classic: 'Classic',
	turbo: 'Lightning',
	cup: 'Cup',
}

/** `GAME_MODE_LABELS` lookup for a caller holding an unnarrowed `string`. */
export function gameModeLabel(mode: string): string {
	return GAME_MODE_LABELS[mode as GameModeKey] ?? mode
}
