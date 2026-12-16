import { describe, expect, it } from 'vitest'
import {
	type RolloverChainRow,
	resolveJoinEntryFee,
	rolloverChainIds,
	rolloverGameName,
} from '@/lib/game/rollover'

/** `g2` rolled over from `g1`, `g3` from `g2`. */
const CHAIN: RolloverChainRow[] = [
	{ id: 'g1', rolledOverFromGameId: null },
	{ id: 'g2', rolledOverFromGameId: 'g1' },
	{ id: 'g3', rolledOverFromGameId: 'g2' },
]

describe('rolloverChainIds', () => {
	it('answers with the game alone when it is in no chain', () => {
		expect(rolloverChainIds(CHAIN, 'g1')).toEqual(['g1'])
	})

	it('walks every link back, oldest first', () => {
		expect(rolloverChainIds(CHAIN, 'g3')).toEqual(['g1', 'g2', 'g3'])
	})

	it('terminates on a cycle rather than walking it forever', () => {
		const cyclic: RolloverChainRow[] = [
			{ id: 'a', rolledOverFromGameId: 'b' },
			{ id: 'b', rolledOverFromGameId: 'a' },
		]
		// Each game is visited once and the walk stops; the order is the walk's,
		// reversed, exactly as for an acyclic chain.
		expect(rolloverChainIds(cyclic, 'a')).toEqual(['b', 'a'])
	})

	it('terminates on a link to a game it was not given', () => {
		expect(rolloverChainIds([{ id: 'g2', rolledOverFromGameId: 'g1' }], 'g2')).toEqual(['g1', 'g2'])
	})

	it('answers with the game alone when the game is not in the rows at all', () => {
		expect(rolloverChainIds([], 'ghost')).toEqual(['ghost'])
	})
})

describe('resolveJoinEntryFee', () => {
	it('charges the game`s own fee for a game in no chain', () => {
		expect(resolveJoinEntryFee({ entryFee: '10.00', chainLength: 1, continuing: false })).toBe(
			'10.00',
		)
	})

	it('charges a new joiner the fee once per leg of the chain', () => {
		expect(resolveJoinEntryFee({ entryFee: '10.00', chainLength: 2, continuing: false })).toBe(
			'20.00',
		)
		expect(resolveJoinEntryFee({ entryFee: '10.00', chainLength: 3, continuing: false })).toBe(
			'30.00',
		)
	})

	it('multiplies in pence, so an odd fee does not drift', () => {
		expect(resolveJoinEntryFee({ entryFee: '2.55', chainLength: 3, continuing: false })).toBe(
			'7.65',
		)
		expect(resolveJoinEntryFee({ entryFee: '0.07', chainLength: 3, continuing: false })).toBe(
			'0.21',
		)
	})

	it('charges a continuing player one fee however long the chain', () => {
		expect(resolveJoinEntryFee({ entryFee: '10.00', chainLength: 3, continuing: true })).toBe(
			'10.00',
		)
	})

	it('keeps a free game free on either side of the chain', () => {
		expect(resolveJoinEntryFee({ entryFee: null, chainLength: 4, continuing: false })).toBeNull()
		expect(resolveJoinEntryFee({ entryFee: null, chainLength: 1, continuing: true })).toBeNull()
	})
})

describe('rolloverGameName', () => {
	it('names the follow-up game by its leg', () => {
		expect(rolloverGameName('Friday Lightning', 2)).toBe('Friday Lightning (leg 2)')
	})

	it('does not stack leg suffixes down a chain', () => {
		expect(rolloverGameName('Friday Lightning (leg 2)', 3)).toBe('Friday Lightning (leg 3)')
	})
})
