import { describe, expect, it } from 'vitest'
import { gameModeLabel } from './mode-label'

describe('gameModeLabel', () => {
	it('names each mode its player-facing label', () => {
		expect(gameModeLabel('classic')).toBe('Classic')
		expect(gameModeLabel('turbo')).toBe('Lightning')
		expect(gameModeLabel('cup')).toBe('Cup')
	})

	// Pins the game page's "pick interface coming soon" fallback (rendered
	// when a mode's pick UI has no data yet) — it reads a player's game mode
	// straight off this function rather than capitalising the raw value, so a
	// turbo game must never show "Turbo pick interface coming soon."
	it('falls back to the raw value for an unrecognised mode', () => {
		expect(gameModeLabel('unknown')).toBe('unknown')
	})
})
