// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { RolloverNotice } from '@/components/game/rollover-notice'
import type { GameRolloverView } from '@/lib/game/rollover'

function view(overrides: Partial<GameRolloverView> = {}): GameRolloverView {
	return {
		leg: 2,
		carriedFrom: { gameId: 'g1', name: 'Lightning Round (leg 1)' },
		carriedInto: null,
		accumulatedPot: '120.00',
		...overrides,
	}
}

describe('RolloverNotice', () => {
	it('links back to the game the pot came from and states the accumulated pot', () => {
		render(<RolloverNotice rollover={view()} />)

		expect(screen.getByRole('link', { name: 'Lightning Round (leg 1)' }).getAttribute('href')).toBe(
			'/game/g1',
		)
		expect(screen.getByText('£120.00')).toBeTruthy()
		expect(screen.getByText(/leg 2/)).toBeTruthy()
	})

	it('links forward from the tied leg to the follow-up game', () => {
		render(
			<RolloverNotice
				rollover={view({
					leg: 1,
					carriedFrom: null,
					carriedInto: { gameId: 'g2', name: 'Leg two' },
				})}
			/>,
		)

		expect(screen.getByRole('link', { name: 'Leg two' }).getAttribute('href')).toBe('/game/g2')
		expect(screen.getByText(/Nobody won this one/)).toBeTruthy()
	})

	it('shows both links on a middle leg — rolled into and rolled over', () => {
		render(<RolloverNotice rollover={view({ carriedInto: { gameId: 'g3', name: 'Leg three' } })} />)

		expect(screen.getAllByRole('link')).toHaveLength(2)
	})
})
