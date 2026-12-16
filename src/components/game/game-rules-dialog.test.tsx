// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { GameRulesDialog } from './game-rules-dialog'

describe('GameRulesDialog', () => {
	it('renders cup-specific rules when mode is cup', () => {
		render(<GameRulesDialog mode="cup" open={true} onOpenChange={vi.fn()} />)
		expect(screen.getByRole('dialog', { name: /cup — how it works/i })).toBeTruthy()
		// Cup-only mechanics surface.
		expect(screen.getByText('Lives & survival')).toBeTruthy()
		expect(screen.getByText('Underdog rewards')).toBeTruthy()
	})

	it('renders the matching rules for each mode', () => {
		// turbo's dialog title reads "Lightning" — the mode's player-facing name —
		// rather than the identifier itself.
		const titles = { classic: 'classic', turbo: 'lightning', cup: 'cup' } as const
		for (const mode of ['classic', 'turbo', 'cup'] as const) {
			const { unmount } = render(<GameRulesDialog mode={mode} open={true} onOpenChange={vi.fn()} />)
			expect(
				screen.getByRole('dialog', { name: new RegExp(`${titles[mode]} — how it works`, 'i') }),
			).toBeTruthy()
			unmount()
		}
	})

	it('is case-insensitive and falls back to classic for unknown modes', () => {
		render(<GameRulesDialog mode="MYSTERY" open={true} onOpenChange={vi.fn()} />)
		expect(screen.getByRole('dialog', { name: /classic — how it works/i })).toBeTruthy()
	})

	it('never claims a draw alone is the opening-round exception', () => {
		render(<GameRulesDialog mode="classic" open={true} onOpenChange={vi.fn()} />)
		expect(screen.queryByText(/draw in the opening round is safe/i)).toBeNull()
	})

	it('states the no-elimination exception when the game has rebuys off', () => {
		render(
			<GameRulesDialog mode="classic" allowRebuys={false} open={true} onOpenChange={vi.fn()} />,
		)
		expect(
			screen.getByText(/a loss or draw in your game’s opening round doesn’t eliminate you/i),
		).toBeTruthy()
	})

	it('states the rebuy exception when the game has rebuys on', () => {
		render(<GameRulesDialog mode="classic" allowRebuys={true} open={true} onOpenChange={vi.fn()} />)
		expect(
			screen.getByText(/eliminated in your game’s opening round, you can pay to rebuy back in/i),
		).toBeTruthy()
	})

	it('omits the exception line entirely when the rebuy setting is unknown', () => {
		render(<GameRulesDialog mode="classic" open={true} onOpenChange={vi.fn()} />)
		expect(screen.queryByText(/opening round/i)).toBeNull()
	})
})
