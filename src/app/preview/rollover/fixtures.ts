import type { GameRolloverView } from '@/lib/game/rollover'

/**
 * The three states a Lightning chain puts `RolloverNotice` in (#283). They are
 * the three combinations of the two links that can exist at once, which is why
 * neither half of the notice is an `else` of the other:
 *
 * - **rolled over**: a tied leg, pot gone forward, nothing carried in.
 * - **carried in**: the follow-up game, playing for an accumulated pot.
 * - **middle leg**: rolled into *and* rolled over again — both halves at once,
 *   which is the state a chain of three or more produces and the one a notice
 *   written as an either/or would get wrong.
 *
 * A game in no chain gets no notice at all, so there is no fixture for it: the
 * view itself is null and the game page renders nothing.
 */
export const ROLLOVER_FIXTURES: { label: string; blurb: string; view: GameRolloverView }[] = [
	{
		label: 'Rolled over (the tied leg)',
		blurb:
			'Nobody won this gameweek, so the pot left it. The only thing on the page that says what happened to the money — the game is completed with no winner and no refund.',
		view: {
			leg: 1,
			carriedFrom: null,
			carriedInto: { gameId: 'g2', name: 'Friday Lightning (leg 2)' },
			accumulatedPot: '40.00',
		},
	},
	{
		label: 'Carried in (the follow-up game)',
		blurb:
			'The game the pot landed in. The figure is every leg’s paid entries, which is what the eventual winner takes — the waived entries the tied players came in on add nothing to it.',
		view: {
			leg: 2,
			carriedFrom: { gameId: 'g1', name: 'Friday Lightning' },
			carriedInto: null,
			accumulatedPot: '40.00',
		},
	},
	{
		label: 'Both (a middle leg)',
		blurb:
			'Rolled into and then tied again. The chain is uncapped by design, so this is the ordinary state of every leg but its first and its last.',
		view: {
			leg: 2,
			carriedFrom: { gameId: 'g1', name: 'Friday Lightning' },
			carriedInto: { gameId: 'g3', name: 'Friday Lightning (leg 3)' },
			accumulatedPot: '70.00',
		},
	},
]
