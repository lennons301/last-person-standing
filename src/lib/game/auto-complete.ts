import { and, eq, inArray } from 'drizzle-orm'
import type { db } from '@/lib/db'
import { createRolloverGame, loadRolloverChainIds, type RolloverRequest } from '@/lib/game/rollover'
import { calculatePayouts, calculatePot } from '@/lib/game-logic/prizes'
import { game, gamePlayer } from '@/lib/schema/game'
import { payment, payout } from '@/lib/schema/payment'

/** A transaction handle, as drizzle hands one to `db.transaction`'s callback. */
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]

/**
 * The money-moving step: crown the winners, write their payout rows and mark the
 * game complete — or, on a total wipeout, refund every stake and complete with no
 * winner; or, on a Lightning rollover, complete with neither while the pot
 * carries into an automatically-created follow-up game.
 *
 * **Every money figure here spans the rollover chain**, not just this game's own
 * rows. A pot that has been carried forward is made of the entries of every game
 * in the chain, so the winner of the last leg takes the lot and a wipeout in the
 * last leg gives the lot back. `loadRolloverChainIds` answers with the game alone
 * for a game in no chain, which is every game that has never rolled over — so
 * this is the behaviour it always had, asked a wider question.
 *
 * The whole sequence runs inside a transaction — the caller's, which is
 * `applyPlan` (`settle.ts`) and covers the pick rows and eliminations that
 * decided the winner too. A crash or statement timeout part way through used to
 * leave the game in a state nothing repairs: a payout row against a game still
 * marked `active`, or (worse) winners crowned and the pot paid out with
 * `game.status` never flipped, so the next settle pass runs the completion check
 * again and inserts the payouts a second time. The idempotency guard against
 * that re-run is settlement's `g.status !== 'active'` bail-out, which is only
 * trustworthy if the status flip lands with the payouts rather than after them.
 *
 * Reads sit inside the transaction too, so the pot is calculated from the same
 * snapshot the payout rows are written against.
 */
export interface AutoCompletionOutcome {
	/**
	 * The round a follow-up game was created on, for the caller to open outside
	 * the transaction — opening a round schedules QStash triggers, which has no
	 * business inside one. Null unless a rollover created a game.
	 */
	openRoundId: string | null
	/** The follow-up game, when a rollover created one. */
	rolloverGameId: string | null
}

const NOTHING: AutoCompletionOutcome = { openRoundId: null, rolloverGameId: null }

export async function applyAutoCompletion(
	tx: Tx,
	gameId: string,
	winnerPlayerIds: string[],
	options?: { refund?: boolean; rollover?: RolloverRequest | null },
): Promise<AutoCompletionOutcome> {
	// Nothing to write and nothing to complete.
	if (!options?.refund && !options?.rollover && winnerPlayerIds.length === 0) return NOTHING

	// Lightning rollover: nobody resolved as the winner, so there is nothing to
	// pay out and nothing to give back — the pot stays staked and the follow-up
	// game inherits the field's claim on it. Deliberately before the refund
	// branch: a rolled-over total wipeout rolls rather than refunds (#283).
	if (options?.rollover) {
		const created = await createRolloverGame(tx, gameId, options.rollover)
		await tx
			.update(game)
			.set({ status: 'completed', currentRoundId: null })
			.where(eq(game.id, gameId))
		return created
			? { openRoundId: created.roundId, rolloverGameId: created.gameId }
			: // The follow-up game couldn't be created (the parent row vanished under
				// us). Complete the parent anyway rather than leaving it half-settled;
				// nothing has been paid out, so an admin can still put it right.
				NOTHING
	}

	const chainGameIds = await loadRolloverChainIds(tx, gameId)

	// Total wipeout: no winner. Refund every contributing stake and complete the
	// game. No payout rows are written.
	if (options?.refund) {
		await tx
			.update(payment)
			.set({ status: 'refunded', refundedAt: new Date() })
			.where(
				and(inArray(payment.gameId, chainGameIds), inArray(payment.status, ['paid', 'claimed'])),
			)
		await tx
			.update(game)
			.set({ status: 'completed', currentRoundId: null })
			.where(eq(game.id, gameId))
		return NOTHING
	}

	for (const playerId of winnerPlayerIds) {
		await tx.update(gamePlayer).set({ status: 'winner' }).where(eq(gamePlayer.id, playerId))
	}

	const players = await tx.query.gamePlayer.findMany({
		where: eq(gamePlayer.gameId, gameId),
	})
	const winnerUserIds = winnerPlayerIds
		.map((pid) => players.find((p) => p.id === pid)?.userId)
		.filter((u): u is string => u != null)

	// Every leg's entries: a carried-forward pot belongs to whoever finally wins
	// the chain, not to the last gameweek's entries alone.
	const payments = await tx.query.payment.findMany({
		where: inArray(payment.gameId, chainGameIds),
	})
	const pot = calculatePot(payments)
	const payoutEntries = calculatePayouts(pot.total, winnerUserIds)
	if (payoutEntries.length > 0) {
		await tx.insert(payout).values(
			payoutEntries.map((p) => ({
				gameId,
				userId: p.userId,
				amount: p.amount,
				isSplit: p.isSplit,
			})),
		)
	}

	await tx
		.update(game)
		.set({ status: 'completed', currentRoundId: null })
		.where(eq(game.id, gameId))
	return NOTHING
}
