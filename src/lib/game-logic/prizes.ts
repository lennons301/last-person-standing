export interface PaymentLike {
	amount: string
	status: string
}

export interface PotBreakdown {
	confirmed: string
	pending: string
	total: string
	/**
	 * Money returned to players (admin removals), reported rather than banked:
	 * it's deliberately *not* part of `total`, which stays confirmed + pending.
	 */
	refunded: string
}

/**
 * How many entries the pot would hold if everyone paid everything they owe —
 * i.e. the multiplier for the target pot (target = entryFee × entryCount).
 *
 * Each player owes their original entry, plus one more per rebuy. A rebuy is an
 * extra payment row that is neither refunded nor waived, so a player's owed
 * entries = max(floor, their chargeable rows) — the floor covers players with no
 * payment row yet (they still owe the original). Refunded rows (e.g.
 * admin-removed players) don't count. Using distinct player count instead would
 * undercount rebuys.
 *
 * A **waived** row is a free entry — the Lightning rollover's reward for tying
 * on the longest streak (#283). It is an entry in the field that will never put
 * money in the pot, so it is out of the multiplier altogether *and* it drops the
 * floor to nought: a player holding one owes nothing for it, where the floor
 * would otherwise bill them for an entry nobody is ever going to collect.
 */
export function expectedEntryCount(
	playerUserIds: string[],
	payments: { userId: string; status: string }[],
): number {
	return playerUserIds.reduce((sum, uid) => {
		const rows = payments.filter((p) => p.userId === uid)
		const chargeable = rows.filter((p) => p.status !== 'refunded' && p.status !== 'waived').length
		const floor = rows.some((p) => p.status === 'waived') ? 0 : 1
		return sum + Math.max(floor, chargeable)
	}, 0)
}

/**
 * What the pot holds. `waived` rows are deliberately absent from every branch:
 * a free entry is a player in the field, not money in the pot, so it is neither
 * confirmed, pending nor refunded (#283).
 */
export function calculatePot(payments: PaymentLike[]): PotBreakdown {
	let paid = 0
	let claimed = 0
	let refunded = 0
	for (const p of payments) {
		if (p.status === 'paid') paid += Number.parseFloat(p.amount)
		else if (p.status === 'claimed') claimed += Number.parseFloat(p.amount)
		else if (p.status === 'refunded') refunded += Number.parseFloat(p.amount)
	}
	return {
		confirmed: paid.toFixed(2),
		pending: claimed.toFixed(2),
		total: (paid + claimed).toFixed(2),
		refunded: refunded.toFixed(2),
	}
}

export interface PayoutEntry {
	userId: string
	amount: string
	isSplit: boolean
}

export function calculatePayouts(pot: string, winnerUserIds: string[]): PayoutEntry[] {
	if (winnerUserIds.length === 0) return []
	const totalCents = Math.round(Number.parseFloat(pot) * 100)
	const perWinnerCents = Math.floor(totalCents / winnerUserIds.length)
	let remainderCents = totalCents - perWinnerCents * winnerUserIds.length
	const isSplit = winnerUserIds.length > 1

	return winnerUserIds.map((userId) => {
		const extra = remainderCents > 0 ? 1 : 0
		remainderCents -= extra
		return { userId, amount: ((perWinnerCents + extra) / 100).toFixed(2), isSplit }
	})
}
