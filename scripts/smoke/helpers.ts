/**
 * Smoke-test fixtures + DB helpers. Smoke tests run against a real Postgres
 * (same one as the unit suite in CI) and assert the end-to-end lifecycle
 * across the per-fixture settlement architecture.
 *
 * Conventions:
 * - `resetDb()` at the top of each test for isolation.
 * - `make*` helpers return primary keys to keep tests minimal.
 * - No API calls: seed the DB directly so the test is decoupled from
 *   route plumbing (covered separately by route tests + the unit suite).
 */
import { sql } from 'drizzle-orm'
import { db } from '@/lib/db'
import {
	competition,
	fixture,
	fixtureOdds,
	round as roundTable,
	team as teamTable,
} from '@/lib/schema/competition'
import { game, gamePlayer, pick } from '@/lib/schema/game'
import { payment } from '@/lib/schema/payment'

type CompetitionType = 'league' | 'knockout' | 'group_knockout'
type DataSource = 'fpl' | 'football_data' | 'manual'
type RoundStatus = 'upcoming' | 'open' | 'active' | 'completed'
type FixtureStatus = 'scheduled' | 'live' | 'finished' | 'postponed'
type GameMode = 'classic' | 'turbo' | 'cup'

export async function resetDb(): Promise<void> {
	await db.execute(sql`
		TRUNCATE TABLE
			planned_pick,
			pick,
			game_player,
			payment,
			payout,
			game,
			fixture_odds,
			fixture,
			round,
			team_form,
			team,
			competition
		RESTART IDENTITY CASCADE
	`)
}

export async function makeCompetition(opts: {
	name?: string
	type: CompetitionType
	dataSource: DataSource
}): Promise<string> {
	const [c] = await db
		.insert(competition)
		.values({
			name: opts.name ?? 'Smoke Comp',
			type: opts.type,
			dataSource: opts.dataSource,
			status: 'active',
		})
		.returning()
	return c.id
}

export async function makeTeam(opts: {
	name: string
	shortName: string
	fifaPot?: 1 | 2 | 3 | 4
	leaguePosition?: number
}): Promise<string> {
	const externalIds: Record<string, string | number> = {}
	if (opts.fifaPot != null) externalIds.fifa_pot = opts.fifaPot
	const [t] = await db
		.insert(teamTable)
		.values({
			name: opts.name,
			shortName: opts.shortName,
			externalIds,
			leaguePosition: opts.leaguePosition ?? null,
		})
		.returning()
	return t.id
}

export async function makeRound(
	competitionId: string,
	opts: { number: number; status?: RoundStatus; deadline?: Date | null },
): Promise<string> {
	const [r] = await db
		.insert(roundTable)
		.values({
			competitionId,
			number: opts.number,
			name: `Round ${opts.number}`,
			status: opts.status ?? 'open',
			deadline: opts.deadline ?? new Date(Date.now() - 60_000),
		})
		.returning()
	return r.id
}

export async function makeFixture(opts: {
	roundId: string
	homeTeamId: string
	awayTeamId: string
	kickoff?: Date
	status?: FixtureStatus
	homeScore?: number | null
	awayScore?: number | null
}): Promise<string> {
	const [f] = await db
		.insert(fixture)
		.values({
			roundId: opts.roundId,
			homeTeamId: opts.homeTeamId,
			awayTeamId: opts.awayTeamId,
			kickoff: opts.kickoff ?? new Date(Date.now() - 3_600_000),
			status: opts.status ?? 'scheduled',
			homeScore: opts.homeScore ?? null,
			awayScore: opts.awayScore ?? null,
		})
		.returning()
	return f.id
}

/**
 * Persist a fixture's de-vigged bookmaker market — what `syncFixtureOdds`
 * writes on the daily cadence. Seeded directly so the surface assertions
 * exercise the real `fixture` → `fixture_odds` join without a provider.
 */
export async function makeFixtureOdds(opts: {
	fixtureId: string
	homePrice: number
	drawPrice: number
	awayPrice: number
	homeProbability: number
	drawProbability: number
	awayProbability: number
	asOf?: Date
	bookmaker?: string
}): Promise<void> {
	await db.insert(fixtureOdds).values({
		fixtureId: opts.fixtureId,
		source: 'the_odds_api',
		bookmaker: opts.bookmaker ?? 'smoke_book',
		homePrice: opts.homePrice,
		drawPrice: opts.drawPrice,
		awayPrice: opts.awayPrice,
		homeProbability: opts.homeProbability,
		drawProbability: opts.drawProbability,
		awayProbability: opts.awayProbability,
		asOf: opts.asOf ?? new Date(),
	})
}

export async function makeGame(opts: {
	name?: string
	competitionId: string
	gameMode: GameMode
	currentRoundId: string
	/**
	 * The round the game was played *from* — its own round one, which every
	 * starting-round rule keys off (#203). Left unset by default: most scenarios
	 * build a game already in flight (picks in earlier rounds, sitting on a later
	 * one), and no starting round means no starting-round exemption, which is what
	 * those scenarios are testing around. Pass it to say the game *began* on that
	 * round — `currentRoundId` for a game on its opening round, exactly as the
	 * create-game route writes it.
	 */
	startingRoundId?: string
	createdBy?: string
	modeConfig?: Record<string, unknown>
	/**
	 * What one entry costs. Null (the default) is a free game, which has no
	 * payment rows at all — pass a fee for a scenario about money, such as the
	 * Lightning rollover's waived entries.
	 */
	entryFee?: string | null
}): Promise<string> {
	const [g] = await db
		.insert(game)
		.values({
			name: opts.name ?? 'Smoke Game',
			competitionId: opts.competitionId,
			gameMode: opts.gameMode,
			currentRoundId: opts.currentRoundId,
			startingRoundId: opts.startingRoundId ?? null,
			createdBy: opts.createdBy ?? 'smoke-creator',
			inviteCode: `smoke-${Math.random().toString(36).slice(2, 10)}`,
			status: 'active',
			modeConfig: opts.modeConfig ?? {},
			entryFee: opts.entryFee ?? null,
		})
		.returning()
	return g.id
}

export async function makePlayer(opts: {
	gameId: string
	userId: string
	livesRemaining?: number
}): Promise<string> {
	const [gp] = await db
		.insert(gamePlayer)
		.values({
			gameId: opts.gameId,
			userId: opts.userId,
			livesRemaining: opts.livesRemaining ?? 0,
		})
		.returning()
	return gp.id
}

export async function makePayment(opts: {
	gameId: string
	userId: string
	amount?: string
	status?: 'pending' | 'claimed' | 'paid' | 'refunded'
}): Promise<string> {
	const [p] = await db
		.insert(payment)
		.values({
			gameId: opts.gameId,
			userId: opts.userId,
			amount: opts.amount ?? '10.00',
			status: opts.status ?? 'paid',
		})
		.returning()
	return p.id
}

export async function makePick(opts: {
	gameId: string
	gamePlayerId: string
	roundId: string
	teamId: string
	fixtureId: string
	confidenceRank?: number
	predictedResult?: 'home_win' | 'draw' | 'away_win'
}): Promise<string> {
	const [p] = await db
		.insert(pick)
		.values({
			gameId: opts.gameId,
			gamePlayerId: opts.gamePlayerId,
			roundId: opts.roundId,
			teamId: opts.teamId,
			fixtureId: opts.fixtureId,
			confidenceRank: opts.confidenceRank ?? null,
			predictedResult: opts.predictedResult ?? null,
		})
		.returning()
	return p.id
}

/**
 * Mark a fixture finished with a score. The settle pipeline reads
 * `fixture.status='finished' AND homeScore/awayScore non-null` as the
 * trigger — this writer doesn't go through live-poll's transition
 * detection, which is the whole point: smoke tests deliberately
 * exercise the "syncCompetition overwrote it" path that broke Brighton.
 */
export async function finishFixture(
	fixtureId: string,
	homeScore: number,
	awayScore: number,
	winner?: 'home' | 'away' | null,
	regular?: { home: number; away: number },
): Promise<void> {
	await db
		.update(fixture)
		.set({
			status: 'finished',
			homeScore,
			awayScore,
			winner: winner ?? null,
			// Optional 90-minute (regulation) score — for knockout ties decided in
			// ET/penalties, where it differs from the full-time/winner result.
			...(regular ? { regularHomeScore: regular.home, regularAwayScore: regular.away } : {}),
		})
		.where(sql`${fixture.id} = ${fixtureId}`)
}

/**
 * Put a fixture into live state with current scores — used to exercise
 * the in-progress projection path. settle.ts ignores fixtures whose
 * status is not 'finished', so projection-only tests use this writer
 * and assert against the live API's projected fields.
 */
export async function liveFixture(
	fixtureId: string,
	homeScore: number,
	awayScore: number,
): Promise<void> {
	await db
		.update(fixture)
		.set({ status: 'live', homeScore, awayScore })
		.where(sql`${fixture.id} = ${fixtureId}`)
}
