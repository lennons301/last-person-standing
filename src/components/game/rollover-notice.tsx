import Link from 'next/link'
import type { GameRolloverView } from '@/lib/game/rollover'

/**
 * A Lightning game's place in its rollover chain (#283): where the pot came
 * from, where it went when a tie carried it forward, and how much of it there is
 * now.
 *
 * Both halves can show at once — a middle leg of a chain was rolled into *and*
 * rolled over — so neither is an `else` of the other. A game in no chain gets no
 * notice at all, which is why the whole thing hangs off a null view rather than
 * off a "leg 1 of 1" state.
 *
 * Pure presentation: every figure and both game names come from
 * `loadGameRolloverView`.
 */
export function RolloverNotice({ rollover }: { rollover: GameRolloverView }) {
	return (
		<div className="mb-4 rounded-lg border border-border bg-muted/30 px-3 py-2 text-sm">
			<div className="flex items-center justify-between gap-3">
				<span className="font-semibold">Rollover · leg {rollover.leg}</span>
				<span className="text-muted-foreground">
					Pot so far{' '}
					<span className="font-display font-semibold text-foreground">
						£{rollover.accumulatedPot}
					</span>
				</span>
			</div>
			{rollover.carriedFrom && (
				<p className="mt-1 text-muted-foreground">
					The pot carried in from{' '}
					<Link href={`/game/${rollover.carriedFrom.gameId}`} className="underline">
						{rollover.carriedFrom.name}
					</Link>
					, which ended level. Whoever wins here takes the lot.
				</p>
			)}
			{rollover.carriedInto && (
				<p className="mt-1 text-muted-foreground">
					Nobody won this one, so the pot rolled over to{' '}
					<Link href={`/game/${rollover.carriedInto.gameId}`} className="underline">
						{rollover.carriedInto.name}
					</Link>
					.
				</p>
			)}
		</div>
	)
}
