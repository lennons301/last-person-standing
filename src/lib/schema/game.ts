import { relations, sql } from 'drizzle-orm'
import {
	type AnyPgColumn,
	boolean,
	integer,
	jsonb,
	numeric,
	pgEnum,
	pgTable,
	text,
	timestamp,
	uniqueIndex,
	uuid,
	varchar,
} from 'drizzle-orm/pg-core'
import { competition, fixture, round, team } from './competition'

// -- Enums --

export const gameModeEnum = pgEnum('game_mode', ['classic', 'turbo', 'cup'])

export const gameStatusEnum = pgEnum('game_status', ['setup', 'open', 'active', 'completed'])

export const playerStatusEnum = pgEnum('player_status', ['alive', 'eliminated', 'winner'])

// Who can find a game. `public` is the default because the people who play this
// all play together — open joining is expected rather than a leak. `private` is
// the behaviour every game had before this existed: reachable only by someone
// holding the invite link. Chosen once at creation; there is no later flip.
// Public adds a second way in, it never replaces the invite code — every game
// keeps one.
export const gameVisibilityEnum = pgEnum('game_visibility', ['public', 'private'])

/**
 * Why a `game_player` row is no longer alive. Stored as free text in Postgres
 * (there is no `pg_enum` behind it), but a closed union in TypeScript, so a
 * typo'd reason and a write that names none at all are both compile errors —
 * which is how `no_remaining_teams` came to exist: the World Cup auto-elim
 * wrote a status and a round and no reason at all, and those players then slid
 * through every `admin_removed` filter and the cup self-heal guard unnoticed.
 * See `src/lib/game/elimination.ts` for the predicates and the update patch
 * that every elimination write goes through, and #113 for the WC behaviour.
 *
 * - `loss` — the pick didn't come off.
 * - `missed_rebuy_pick` — bought back in, then missed the deadline of the round
 *   the rebuy was an entry into.
 * - `no_pick_no_fallback` — deadline passed with no pick and no team left to
 *   auto-pick (or a mode with no fallback at all).
 * - `admin_removed` — the creator took the player out. Deliberate, refunded,
 *   and excluded from the field everywhere rather than shown as eliminated.
 * - `no_remaining_teams` — knockout auto-elim: every team the player could
 *   still pick is out of the competition, so they cannot reach the final.
 */
export type EliminationReason =
	| 'loss'
	| 'missed_rebuy_pick'
	| 'no_pick_no_fallback'
	| 'admin_removed'
	| 'no_remaining_teams'

/**
 * `game.mode_config` as it sits in the column: every field optional, because a
 * game created before a setting existed (or by a mode that has no use for it)
 * simply doesn't carry it. Typed here so writes are checked; readers never take
 * this shape — they take the resolved, per-mode `ModeConfig` that
 * `resolveModeConfig` (`src/lib/game/mode-config.ts`) hands back, which is
 * where every default is declared. See #248.
 */
export type StoredModeConfig = {
	/** Cup only. Lives a player starts with; the rest are earned. */
	startingLives?: number
	/** Turbo and cup. How many confidence-ranked predictions the round takes. */
	numberOfPicks?: number
	/** Classic only. Whether a starting-round exit can be bought back from. */
	allowRebuys?: boolean
	/**
	 * Turbo only. Whether a tied streak carries the pot into an automatically
	 * created follow-up game next gameweek instead of ending the game (#283).
	 */
	rollover?: boolean
}

export const pickResultEnum = pgEnum('pick_result', [
	'pending',
	'win',
	'loss',
	'draw',
	'saved_by_life',
	// Fixture cancelled (or postponed → auto-cancel). Distinct from `pending`
	// because the pick is settled-as-non-event. Queries that count "real"
	// settled outcomes should exclude this. See
	// docs/superpowers/specs/2026-05-12-fixture-cancellation-handling-design.md.
	'void',
])

// -- Tables --

export const game = pgTable('game', {
	id: uuid('id').primaryKey().defaultRandom(),
	name: varchar('name', { length: 255 }).notNull(),
	createdBy: text('created_by').notNull(),
	status: gameStatusEnum('status').notNull().default('setup'),
	gameMode: gameModeEnum('game_mode').notNull(),
	// Set by the creator on the create-game form, public unless they say
	// otherwise. Pre-existing rows are backfilled to 'public' by the migration's
	// column default.
	visibility: gameVisibilityEnum('visibility').notNull().default('public'),
	modeConfig: jsonb('mode_config').$type<StoredModeConfig>().default({}),
	competitionId: uuid('competition_id')
		.notNull()
		.references(() => competition.id),
	entryFee: numeric('entry_fee', { precision: 10, scale: 2 }),
	maxPlayers: integer('max_players'),
	inviteCode: varchar('invite_code', { length: 20 }).notNull().unique(),
	currentRoundId: uuid('current_round_id').references(() => round.id),
	// The round this game was played *from* — its own round one, set once at
	// creation and never moved. `current_round_id` advances as the game goes on,
	// so it can't answer "was this the starting round?"; a game created in
	// November opens at gameweek 12 and gameweek 12 is the first hurdle its
	// players are put to. Every starting-round rule (the classic exemption, both
	// rebuy routes, the deadline lock's opening-round branches, the progress
	// grid's marker) keys off this rather than `round.number === 1`. Nullable
	// only for rows written before it existed; the migration backfills them.
	startingRoundId: uuid('starting_round_id').references(() => round.id),
	// The game whose pot rolled forward into this one — a Lightning (turbo)
	// rollover's one link, written once when settlement creates the follow-up
	// game and never moved (#283). Same shape as `starting_round_id`: a
	// self-reference that records where this game came from, so the chain can be
	// walked back to count its links (the catch-up entry fee a new joiner pays)
	// and to add its pots up (the accumulated pot the eventual winner takes).
	// Null for every game that started on its own entries, which is most of them.
	rolledOverFromGameId: uuid('rolled_over_from_game_id').references((): AnyPgColumn => game.id),
	createdAt: timestamp('created_at').defaultNow().notNull(),
})

export const gamePlayer = pgTable(
	'game_player',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		gameId: uuid('game_id')
			.notNull()
			.references(() => game.id),
		userId: text('user_id').notNull(),
		status: playerStatusEnum('status').notNull().default('alive'),
		eliminatedRoundId: uuid('eliminated_round_id').references(() => round.id),
		eliminatedReason: text('eliminated_reason').$type<EliminationReason>(),
		livesRemaining: integer('lives_remaining').notNull().default(0),
		joinedAt: timestamp('joined_at').defaultNow().notNull(),
	},
	(table) => [uniqueIndex('game_player_unique_idx').on(table.gameId, table.userId)],
)

export const pick = pgTable(
	'pick',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		gameId: uuid('game_id')
			.notNull()
			.references(() => game.id),
		gamePlayerId: uuid('game_player_id')
			.notNull()
			.references(() => gamePlayer.id),
		roundId: uuid('round_id')
			.notNull()
			.references(() => round.id),
		teamId: uuid('team_id')
			.notNull()
			.references(() => team.id),
		fixtureId: uuid('fixture_id').references(() => fixture.id),
		confidenceRank: integer('confidence_rank'),
		predictedResult: varchar('predicted_result', { length: 10 }),
		result: pickResultEnum('result').notNull().default('pending'),
		goalsScored: integer('goals_scored'),
		// Cup-mode bookkeeping: persisted by the cup arm of `deriveSettlement` on each settlement.
		// Replaces the read-time recomputation that used to live in
		// cup-standings-queries.computeLivesGained / computeLivesSpent.
		// Non-cup picks: always 0 / false. Cup picks: as evaluated by
		// evaluateCupPicks (lives_gained on underdog wins / 2-tier-plus draws,
		// life_spent when a save consumed a life).
		lifeGained: integer('life_gained').notNull().default(0),
		lifeSpent: boolean('life_spent').notNull().default(false),
		// Free-text reason on void picks: 'postponed' | 'cancelled' | 'round-voided'.
		// Null for any non-void pick. See cancellation design doc.
		cancellationReason: text('cancellation_reason'),
		autoSubmitted: boolean('auto_submitted').notNull().default(false),
		isAuto: boolean('is_auto').notNull().default(false),
		createdAt: timestamp('created_at').defaultNow().notNull(),
	},
	(table) => [
		uniqueIndex('pick_player_round_idx').on(
			table.gamePlayerId,
			table.roundId,
			table.confidenceRank,
		),
		// Classic picks carry no confidenceRank, so the index above never fires for
		// them (Postgres treats NULLs as distinct). This partial index is what makes
		// "one classic pick per player per round" a database invariant, so two
		// concurrent auto-pick writers can't both get past a read-then-insert.
		uniqueIndex('pick_player_round_classic_idx')
			.on(table.gamePlayerId, table.roundId)
			.where(sql`${table.confidenceRank} is null`),
	],
)

export const plannedPick = pgTable(
	'planned_pick',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		gamePlayerId: uuid('game_player_id')
			.notNull()
			.references(() => gamePlayer.id),
		roundId: uuid('round_id')
			.notNull()
			.references(() => round.id),
		teamId: uuid('team_id')
			.notNull()
			.references(() => team.id),
		autoSubmit: boolean('auto_submit').notNull().default(false),
		createdAt: timestamp('created_at').defaultNow().notNull(),
	},
	(table) => [uniqueIndex('planned_pick_unique_idx').on(table.gamePlayerId, table.roundId)],
)

// -- Relations --

export const gameRelations = relations(game, ({ one, many }) => ({
	competition: one(competition, {
		fields: [game.competitionId],
		references: [competition.id],
	}),
	currentRound: one(round, {
		fields: [game.currentRoundId],
		references: [round.id],
	}),
	// The round the game began at, for the surfaces that need only its deadline
	// (self-service joining) rather than the whole round sequence. Where the
	// competition's rounds are already loaded, resolve it with
	// `resolveStartingRound` instead of loading the row twice.
	startingRound: one(round, {
		fields: [game.startingRoundId],
		references: [round.id],
	}),
	players: many(gamePlayer),
	picks: many(pick),
}))

export const gamePlayerRelations = relations(gamePlayer, ({ one, many }) => ({
	game: one(game, { fields: [gamePlayer.gameId], references: [game.id] }),
	eliminatedRound: one(round, {
		fields: [gamePlayer.eliminatedRoundId],
		references: [round.id],
	}),
	picks: many(pick),
	plannedPicks: many(plannedPick),
}))

export const pickRelations = relations(pick, ({ one }) => ({
	game: one(game, { fields: [pick.gameId], references: [game.id] }),
	gamePlayer: one(gamePlayer, {
		fields: [pick.gamePlayerId],
		references: [gamePlayer.id],
	}),
	round: one(round, { fields: [pick.roundId], references: [round.id] }),
	team: one(team, { fields: [pick.teamId], references: [team.id] }),
	fixture: one(fixture, { fields: [pick.fixtureId], references: [fixture.id] }),
}))

export const plannedPickRelations = relations(plannedPick, ({ one }) => ({
	gamePlayer: one(gamePlayer, {
		fields: [plannedPick.gamePlayerId],
		references: [gamePlayer.id],
	}),
	round: one(round, { fields: [plannedPick.roundId], references: [round.id] }),
	team: one(team, { fields: [plannedPick.teamId], references: [team.id] }),
}))
