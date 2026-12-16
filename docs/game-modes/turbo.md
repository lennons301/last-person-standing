# Turbo mode

Predict N fixtures (default 10) in a single round, ranked by confidence. Longest streak wins. Single-round format — the game auto-completes when the round is fully settled.

> Read [README.md](./README.md) first for the cross-cutting settlement model.

## Pick mechanics

- **Picks:** exactly `modeConfig.numberOfPicks` (default 10) — submitted in one request, no partial rankings.
  - `predictedResult`: `home_win` / `draw` / `away_win`
  - `confidenceRank`: 1..N, no duplicates, no gaps
- **Win condition:** longest streak of correct predictions sorted by rank ascending — first wrong prediction ends the streak; later corrects don't count. Leading ranks that **everyone** got wrong are skipped first (the wipeout rule, under Settlement), so the streak count restarts from the first rank anyone got right.
- **Tiebreaker:** longest streak first, then total goals in streak. Turbo has no lives — goals are the only tiebreak.

## Settlement (per fixture)

Each fixture transition settles its turbo picks immediately:

```mermaid
sequenceDiagram
    participant Trigger as fixture.status → finished
    participant Settle as settleFixture
    participant Derive as deriveSettlement (turbo arm)
    participant Apply as applyPlan (one transaction)

    Trigger->>Settle: fixtureId
    Settle->>Derive: SettlementFacts, per game touched
    Derive->>Derive: pick.result = predictedResult === actualOutcome ? 'win' : 'loss'
    Derive->>Derive: pick.goalsScored = pickedSide goals if correct (sum on draw)
    Derive->>Derive: all round fixtures finished, no pick left pending?
    alt yes
        Derive->>Derive: rank-ordered settled picks per alive player
        Derive->>Derive: checkTurboCompletion → resolveWipeout → turboTiebreaker
        Derive->>Derive: planTurboRollover → carry the pot forward instead?
        Derive->>Apply: applyAutoCompletion (winner) OR refund all (total wipeout) OR create the follow-up game (rollover)
        Apply->>Apply: round.status = completed
    else no
        Derive->>Apply: pick results only — wait for remaining fixtures
    end
```

**Per-fixture settle, round-batched completion.** A turbo pick is settled (`win` or `loss`) the moment its fixture finishes. The round completion + winner determination wait for every fixture in the round to be settled — turbo's streak is rank-ordered across all picks.

### Wipeout rule (winner determination)

`checkTurboCompletion` applies the same wipeout rule as cup (`resolveWipeout`), minus lives:

- **Skip leading universal-loss ranks.** If rank 1 was wrong for *every* player it's discarded and the streak count restarts from rank 2 (and so on — the rebased start is the lowest rank any player got right). Each player's streak is the consecutive run of correct picks from that start.
- **Total wipeout → full refund.** If *no* rank has a single correct pick anywhere, there's no winner: the game completes with `reason: 'turbo-total-wipeout'`, every stake is refunded (`payment.status = 'refunded'`), and no payout is written.
- **Tiebreak is goals only** (no lives mechanic in turbo): rebased streak → goals-in-streak.

### Rollover (`modeConfig.rollover`, #283)

A creation-time choice, default off, fixed for the life of the game. With it **on**, a game that didn't resolve a single winner doesn't split its pot — it carries it into an automatically created follow-up game on the next gameweek.

- **Trigger: any streak-level tie.** Two or more players level on the rebased streak leaves the game unresolved *whatever the goals tiebreak made of it* — rollover **replaces** that step rather than consulting its result. This is why `checkTurboCompletion` reports `streakLeaders` (who led on streak alone) beside `winnerPlayerIds` (who won once goals separated them); the rollover branch, `planTurboRollover` (`settlement-plan.ts`), reads the first and never the second. A **total wipeout** rolls forward too, with one difference: nobody tied for best, so nobody earns a free entry.
- **Verdict:** the game completes with `reason: 'turbo-rolled-over'`, no winner, no payout and **no refund** — the stakes stay staked, and the field's claim on them passes to the follow-up game.
- **Only when possible.** With no playable next gameweek (season over, fixtures not published, its deadline already gone) nothing rolls: the game settles exactly as it did before #283 — goals tiebreak, then a split pot, or a full refund on a wipeout.
- **The follow-up game** is created inside settlement's own transaction (`createRolloverGame`, `src/lib/game/rollover.ts`), inheriting the competition, entry fee, player cap, `numberOfPicks` and visibility unchanged, with `rollover: true` carried over so a second tie rolls again — the chain is uncapped. `game.rolled_over_from_game_id` is the link back; `starting_round_id` and `current_round_id` are both the next gameweek, so every starting-round rule and `evaluateJoinability` read it like a hand-created game.
- **Free entry for the tied players only.** Each gets a `payment` row with the new `waived` status: an entry in the field that will never be money in the pot. It counts as settled wherever "does this player still owe?" is asked (`expectedEntryCount`) and contributes nothing wherever money is added up (`calculatePot`, the `/me` money section's stake). A free game writes no row at all.
- **Everyone else pays.** A player whose streak fell short joins the follow-up game through the ordinary flow at the ordinary fee — there is no second mechanism for them. A **new joiner** who was in no leg of the chain pays a catch-up fee: the entry fee × the number of legs so far (`resolveJoinEntryFee`), so they don't buy equal equity in an accumulated pot for a fraction of the stake. Both the join route and the invite page read `loadJoinEntryFee`, so the quoted figure is the charged one.
- **The pot is the chain's.** `applyAutoCompletion` reads every leg's payment rows (`loadRolloverChainIds`), so the eventual winner takes the whole accumulated pot and a wipeout in the last leg refunds every leg. A game in no chain is a one-element chain, which is the behaviour this always had.
- **Reporting.** The game page carries `RolloverNotice`: a tied leg says the pot rolled over and links forward, a follow-up says what carried in and from where, and both show the accumulated pot (`loadGameRolloverView`). On `/me` a whole chain counts as **one** game played, with the stake summed across every leg (`waived` rows excluded).
- **Turbo only.** Cup (extra tiebreak layers, lives, tier handicap) and classic are out of scope.

## Player state machine

```mermaid
stateDiagram-v2
    [*] --> alive
    alive --> winner: applyAutoCompletion (turbo-single-round; turboTiebreaker selects winners)
    alive --> alive: total wipeout — no winner, every stake refunded
    note right of winner
        Turbo never eliminates mid-round.
        Multiple winners possible on perfect tie (split pot).
        On a total wipeout there is no winner: players stay alive,
        the game completes, and all payments are refunded.
        With rollover on, any streak-level tie (and a wipeout)
        completes the game with no winner and no refund —
        the pot carries into the follow-up game instead.
    end note
```

**No-pick players are eliminated (and refunded) at the deadline.** A player who submitted no predictions at all is eliminated + refunded by the deadline no-pick lock — which fires at deadline+30s via QStash, with the daily sync as fallback and the crown guard running the same lock before the streak evaluation crowns anyone. See the [README](./README.md#the-deadline-no-pick-lock).

## Live projection

For an in-progress fixture:

- **Per pick:** `LivePick.projectedOutcome` is `winning` (current actual outcome matches the prediction) or `losing` (doesn't).
- **Per player:** `LivePlayer.projectedStreak` walks the player's picks in rank order, counting in-progress ones that are currently correct. Stops at the first projected incorrect pick. `getTurboStandingsData` also returns `streak` + `goals` that include in-progress projection — open-round views update live.
- **Cell visuals:** turbo ladder cells use the same `'win'` / `'loss'` rendering for projection as for settled. The pulsing `LIVE` / `HT` indicator on the fixture card communicates that the result isn't final.

## Pick validation

`validateTurboPicks` (`src/lib/picks/validate.ts:120`):
- Player must be `alive`.
- Round must be the game's current round.
- `now <= deadline`.
- **Exactly `numberOfPicks` picks** — no partial rankings (unlike cup).
- Fixtures unique; ranks 1..N contiguous, no gaps.

## Mode config

```ts
{
  numberOfPicks?: number // default 10
  rollover?: boolean     // default false — see Rollover above
}
```

## Cancellation

When a turbo pick's fixture is cancelled, `pick.result = 'void'` and the streak evaluator walks past it as if it weren't in the input. A 10-pick turbo with one cancelled fixture effectively becomes a 9-pick game — the streak counts ranks 1..(k-1) plus rank (k+1)..N, skipping the voided rank entirely.

No automatic round-void in turbo; admin refunds via the existing endpoint if the situation calls for it.

See [`docs/superpowers/specs/2026-05-12-fixture-cancellation-handling-design.md`](../superpowers/specs/2026-05-12-fixture-cancellation-handling-design.md).

## Smoke coverage

`scripts/smoke/lifecycle.smoke.test.ts`, `lifecycle: turbo-PL`:

- Per-fixture settle: pick 1 settles after fx1; pick 2 stays pending; game stays active. Then pick 2 settles after fx2 → game auto-completes.
- Total wipeout: every player's only pick is wrong → game completes, no winner, no payout, every `payment` refunded.

`lifecycle: turbo rollover` (#283):

- A tied gameweek creates the follow-up game: settings inherited, both tied players entered on `waived` rows, nothing paid out or refunded, the chain's pot reading as both legs' paid entries, and the links pointing both ways.
- A total wipeout rolls forward with no `game_player` rows and no payment rows in the follow-up, and the parent's stakes left paid rather than refunded.
- No next gameweek → the pot splits two ways exactly as it did before rollover existed.

Not yet covered:
- Multi-player turbo with split pot on tied streaks.
- All-correct streak (longest possible).
- Leading universal-loss rank skipped (turbo rebase — covered by unit tests + the cup smoke scenario, which share `resolveWipeout`).
