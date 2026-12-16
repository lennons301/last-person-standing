import { ROLLOVER_FIXTURES } from '@/app/preview/rollover/fixtures'
import { RolloverNotice } from '@/components/game/rollover-notice'

/** The phone column: 375px of viewport minus the page's own `px-4`. */
function MobileColumn({ children }: { children: React.ReactNode }) {
	return (
		<div className="w-[375px] max-w-full shrink-0 rounded-lg border border-dashed border-border/70 p-1">
			<div className="text-2xs uppercase tracking-wide text-muted-foreground/70 mb-1 px-1">
				375px
			</div>
			<div className="px-4">{children}</div>
		</div>
	)
}

export default function RolloverPreviewPage() {
	return (
		<div className="space-y-10">
			<div className="space-y-2 text-sm text-muted-foreground">
				<p>
					A Lightning game's place in its rollover chain (<code>RolloverNotice</code>, #283): which
					leg it is, the games either side of it, and the pot they have accumulated between them. It
					sits above the round strip on the game page, because which pot the game is playing for is
					context for everything under it.
				</p>
				<p>
					Three states, and they are the three combinations of the two links — so neither half of
					the notice is an <code>else</code> of the other. A game in no chain has no state here at
					all: the view is null and the page renders nothing, which is every game bar a turbo one
					that tied or followed one that did.
				</p>
			</div>

			{ROLLOVER_FIXTURES.map((fixture) => (
				<section key={fixture.label} className="space-y-3">
					<header className="border-t border-border pt-6">
						<h2 className="font-display text-lg font-semibold">{fixture.label}</h2>
						<p className="text-sm text-muted-foreground">{fixture.blurb}</p>
					</header>
					<RolloverNotice rollover={fixture.view} />
					<MobileColumn>
						<RolloverNotice rollover={fixture.view} />
					</MobileColumn>
				</section>
			))}
		</div>
	)
}
