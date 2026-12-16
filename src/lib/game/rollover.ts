/**
 * Lightning (turbo) rollover: what happens when a turbo game ends on a streak
 * nobody won outright.
 *
 * With `modeConfig.rollover` on, a streak-level tie **replaces** the goals
 * tiebreak rather than layering on it — any two players level on the longest
 * streak leaves the game unresolved, so it completes with no winner, no payout,
 * and its pot carries into a follow-up game on the next gameweek. A total
 * wipeout carries forward the same way, with one difference: nobody tied for
 * best, so nobody gets a free entry.
 *
 * Three things this module owns, and the rest of the codebase reads them from
 * here:
 *
 * 1. **The chain.** Games stay separate rows linked by
 *    `game.rolled_over_from_game_id`, so "how many games is this pot now made
 *    of?" is a walk back along that column — {@link rolloverChainIds} for the
 *    pure walk (which terminates on a cycle rather than hanging) and
 *    {@link loadRolloverChainIds} for the database one.
 * 2. **The catch-up entry fee.** A player who wasn't in the chain buys into an
 *    accumulated pot, so they pay the original fee × the chain's length rather
 *    than one gameweek's worth of it ({@link resolveJoinEntryFee}).
 * 3. **The follow-up game itself**, created at settlement time inside the same
 *    transaction that completes its parent ({@link createRolloverGame}).
 *
 * The decision to roll over is not here: it is `planTurboRollover`
 * (`settlement-plan.ts`), beside settlement's one mode dispatch.
 */

import { and, eq, inArray } from 'drizzle-orm'
import type { db } from '@/lib/db'
import { isAdminRemoved } from '@/lib/game/elimination'
import { generateInviteCode } from '@/lib/game/invite-code'
import { calculatePot } from '@/lib/game-logic/prizes'
import { game, gamePlayer } from '@/lib/schema/game'
import { payment } from '@/lib/schema/payment'

/** A transaction handle, as drizzle hands one to `db.transaction`'s callback. */
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]

/** Either a connection or a transaction — the chain walk needs no more. */
type Queryable = Pick<Tx, 'query'>

/** What the chain walk reads off a game row. */
export interface RolloverChainRow {
	id: string
	rolledOverFromGameId: string | null
}

/**
 * Every game whose entries make up this game's pot, oldest first and this game
 * last.
 *
 * A game in no chain answers with itself alone, which is what keeps every
 * money-reading caller able to ask unconditionally: a one-element chain gives
 * the figures the caller had before rollover existed.
 *
 * The walk is bounded by a seen-set rather than by a hop limit. The column is a
 * self-reference written once at creation, so a cycle should be impossible — but
 * "should be impossible" is not a reason to hand a production settlement path a
 * loop it can hang in, and the chain is uncapped by design (a second tie rolls
 * again), so there is no natural depth to stop at either.
 */
export function rolloverChainIds(rows: RolloverChainRow[], gameId: string): string[] {
	const byId = new Map(rows.map((row) => [row.id, row] as const))
	const chain: string[] = []
	const seen = new Set<string>()
	let current: string | null = gameId
	while (current !== null && !seen.has(current)) {
		seen.add(current)
		chain.push(current)
		current = byId.get(current)?.rolledOverFromGameId ?? null
	}
	return chain.reverse()
}

/**
 * The same walk against the database, one indexed lookup per link. Used by the
 * join route (to price a catch-up entry), by `applyAutoCompletion` (to pay out
 * the accumulated pot) and by the game page's read (to show it).
 *
 * The seen-set is the same guard as the pure walk's, for the same reason: this
 * one runs inside a settlement transaction.
 */
export async function loadRolloverChainIds(conn: Queryable, gameId: string): Promise<string[]> {
	const chain: string[] = []
	const seen = new Set<string>()
	let current: string | null = gameId
	while (current !== null && !seen.has(current)) {
		seen.add(current)
		chain.push(current)
		// Annotated rather than inferred: the column is a self-reference, so letting
		// the row's type fall out of the query it feeds back into is circular.
		const row: RolloverChainRow | undefined = await conn.query.game.findFirst({
			where: eq(game.id, current),
			columns: { id: true, rolledOverFromGameId: true },
		})
		current = row?.rolledOverFromGameId ?? null
	}
	return chain.reverse()
}

/**
 * What one entry into this game costs.
 *
 * A **continuing** player — anyone who already has a `game_player` row
 * somewhere in the chain — pays the game's own entry fee, exactly as they paid
 * it for the gameweek that tied. There is no new mechanism for them: they join
 * through the ordinary flow and pay the ordinary fee.
 *
 * A **new joiner** is buying into a pot several gameweeks of entries have
 * already been paid into, so one fee would buy them equal equity for a fraction
 * of the stake. They pay the original fee × the number of games the chain holds
 * so far, this one included — two games in, twice the fee.
 *
 * A free game stays free whichever side of that the joiner is on: `null` × 2 is
 * still nothing to pay.
 */
export function resolveJoinEntryFee(input: {
	entryFee: string | null
	/** How many games the chain holds, this one included. 1 for an unlinked game. */
	chainLength: number
	/** Does this player already hold a row somewhere in the chain? */
	continuing: boolean
}): string | null {
	if (!input.entryFee) return null
	if (input.continuing || input.chainLength <= 1) return input.entryFee
	// Pence, like every other money sum in this codebase: pounds as floats drift.
	const pence = Math.round(Number.parseFloat(input.entryFee) * 100) * input.chainLength
	return (pence / 100).toFixed(2)
}

/**
 * {@link resolveJoinEntryFee} against the database: what *this* viewer pays to
 * enter *this* game.
 *
 * Both the join route (which writes the payment row) and the invite page (which
 * quotes the price above the button) read it, so a catch-up fee can't be charged
 * at one figure and advertised at another.
 *
 * A game that was never rolled into is a one-element chain and costs its own
 * entry fee, so the two queries below never run for one — which is every game
 * but a Lightning follow-up.
 *
 * An **admin-removed** row in an earlier leg is not a continuing player: removal
 * refunds the entry and drops the player from every surface of that game, so
 * re-entering later is a fresh buy-in to a pot their money is no longer in.
 */
export async function loadJoinEntryFee(
	conn: Queryable,
	gameRow: { id: string; entryFee: string | null; rolledOverFromGameId: string | null },
	userId: string,
): Promise<string | null> {
	if (!gameRow.entryFee || gameRow.rolledOverFromGameId === null) return gameRow.entryFee
	const chain = await loadRolloverChainIds(conn, gameRow.id)
	const earlierLegs = chain.filter((id) => id !== gameRow.id)
	const earlierRows =
		earlierLegs.length === 0
			? []
			: await conn.query.gamePlayer.findMany({
					where: and(inArray(gamePlayer.gameId, earlierLegs), eq(gamePlayer.userId, userId)),
					columns: { eliminatedReason: true },
				})
	return resolveJoinEntryFee({
		entryFee: gameRow.entryFee,
		chainLength: chain.length,
		continuing: earlierRows.some((row) => !isAdminRemoved(row)),
	})
}

/**
 * What one game of a chain says about the chain, for the game page (#283).
 *
 * Null for every game in no chain at all, which is what keeps the page exactly
 * what it was for them — there is no "leg 1 of 1" notice on an ordinary game.
 */
export interface GameRolloverView {
	/** Which leg of the chain this game is. The chain's first game is leg 1. */
	leg: number
	/** The game whose pot was carried into this one, and a link back to it. */
	carriedFrom: { gameId: string; name: string } | null
	/**
	 * The follow-up game this game's pot was carried into. Set on the tied,
	 * non-final legs — the ones that completed with nobody crowned — so a player
	 * looking at the game they tied can follow the pot forward.
	 */
	carriedInto: { gameId: string; name: string } | null
	/**
	 * What every leg up to and including this one has had paid into it — the
	 * accumulated pot the eventual winner of the chain takes, which is the figure
	 * `applyAutoCompletion` pays out. A fixed-2 string, like every other money
	 * figure on the page.
	 */
	accumulatedPot: string
}

/**
 * The chain as this game sees it: where the pot came from, where it went, and
 * how much of it there is.
 *
 * Only turbo can roll over, so a classic or cup game answers null without a
 * query — which is the game page's ordinary path. A turbo game costs one indexed
 * lookup for the follow-up game, and the pot addition happens only for a game
 * that turns out to be in a chain.
 */
export async function loadGameRolloverView(
	conn: Queryable,
	gameRow: { id: string; gameMode: string; rolledOverFromGameId: string | null },
): Promise<GameRolloverView | null> {
	if (gameRow.gameMode !== 'turbo') return null

	const child: { id: string; name: string } | undefined = await conn.query.game.findFirst({
		where: eq(game.rolledOverFromGameId, gameRow.id),
		columns: { id: true, name: true },
	})
	if (gameRow.rolledOverFromGameId === null && !child) return null

	const chainIds = await loadRolloverChainIds(conn, gameRow.id)
	const parent: { id: string; name: string } | undefined = gameRow.rolledOverFromGameId
		? await conn.query.game.findFirst({
				where: eq(game.id, gameRow.rolledOverFromGameId),
				columns: { id: true, name: true },
			})
		: undefined

	// Every leg's entries, added up the one way the app adds up a pot — so the
	// figure on the page is the figure the winner is paid.
	const payments = await conn.query.payment.findMany({
		where: inArray(payment.gameId, chainIds),
	})

	return {
		leg: chainIds.length,
		carriedFrom: parent ? { gameId: parent.id, name: parent.name } : null,
		carriedInto: child ? { gameId: child.id, name: child.name } : null,
		accumulatedPot: calculatePot(payments).total,
	}
}

/**
 * What to call the follow-up game. The chain reads as one contest played out
 * over several gameweeks, so the name says which leg this is rather than
 * inventing a second name for the same game.
 *
 * `chainLength` is the length *including* the game being named, so the first
 * follow-up is leg 2.
 */
export function rolloverGameName(parentName: string, chainLength: number): string {
	// Strip a leg suffix this function put there, so a third leg isn't
	// "Name (leg 2) (leg 3)".
	const base = parentName.replace(/ \(leg \d+\)$/, '')
	return `${base} (leg ${chainLength})`
}

/** What settlement hands {@link createRolloverGame}. */
export interface RolloverRequest {
	/** The gameweek the follow-up game is played on. */
	nextRoundId: string
	/**
	 * The `game_player` ids of the players who tied on the longest streak — the
	 * ones whose entry into the follow-up game is free. Empty on a total wipeout:
	 * the pot still rolls, but nobody tied for best, so nobody has earned one.
	 */
	freeEntryGamePlayerIds: string[]
}

export interface CreatedRolloverGame {
	gameId: string
	/** The round the new game sits on, for the caller to open outside its transaction. */
	roundId: string
}

/**
 * Create the follow-up game, in the caller's transaction, beside the parent's
 * completion.
 *
 * Everything that makes the game the same contest is inherited unchanged —
 * competition, entry fee, player cap, `numberOfPicks`, visibility — and
 * `rollover` is carried as `true` so a second tie rolls again (the chain has no
 * cap). `rolled_over_from_game_id` is the link back; `starting_round_id` and
 * `current_round_id` are both the next gameweek, exactly as the create-game
 * route writes them, so every starting-round rule and `evaluateJoinability`
 * read the new game the same way they read a hand-created one.
 *
 * The tied players are entered with a `waived` payment row apiece: an entry in
 * the field that will never be money in the pot. Everybody else — the players
 * whose streak fell short — joins through the ordinary flow and pays the
 * ordinary fee, which is why nothing here adds them.
 */
export async function createRolloverGame(
	tx: Tx,
	parentGameId: string,
	request: RolloverRequest,
): Promise<CreatedRolloverGame | null> {
	const parent = await tx.query.game.findFirst({ where: eq(game.id, parentGameId) })
	if (!parent) return null

	const chainLength = (await loadRolloverChainIds(tx, parentGameId)).length + 1

	const [created] = await tx
		.insert(game)
		.values({
			name: rolloverGameName(parent.name, chainLength),
			createdBy: parent.createdBy,
			competitionId: parent.competitionId,
			gameMode: 'turbo',
			visibility: parent.visibility,
			modeConfig: {
				numberOfPicks: parent.modeConfig?.numberOfPicks,
				rollover: true,
			},
			entryFee: parent.entryFee,
			maxPlayers: parent.maxPlayers,
			inviteCode: generateInviteCode(),
			status: 'active',
			currentRoundId: request.nextRoundId,
			startingRoundId: request.nextRoundId,
			rolledOverFromGameId: parent.id,
		})
		.returning()

	if (request.freeEntryGamePlayerIds.length > 0) {
		const tied = await tx.query.gamePlayer.findMany({
			where: inArray(gamePlayer.id, request.freeEntryGamePlayerIds),
			columns: { userId: true },
		})
		const userIds = Array.from(new Set(tied.map((row) => row.userId)))
		if (userIds.length > 0) {
			await tx
				.insert(gamePlayer)
				.values(userIds.map((userId) => ({ gameId: created.id, userId, livesRemaining: 0 })))
			// A free game gets no payment row at all, waived or otherwise — the same
			// rule the join route follows, and what keeps a free game out of the `/me`
			// money breakdown instead of in it as a row of noughts.
			const entryFee = parent.entryFee
			if (entryFee) {
				await tx.insert(payment).values(
					userIds.map((userId) => ({
						gameId: created.id,
						userId,
						// What the free entry was worth, so the payments panel can say so.
						// It is never added into a pot: `calculatePot` has no `waived` branch.
						amount: entryFee,
						status: 'waived' as const,
					})),
				)
			}
		}
	}

	return { gameId: created.id, roundId: request.nextRoundId }
}
