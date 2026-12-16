import Link from 'next/link'

const GALLERIES = [
	{
		href: '/preview/game-hero',
		title: 'Game hero',
		description: 'Top-of-page pick hero + stat line, one card per state × mode.',
	},
	{
		href: '/preview/picks',
		title: 'Pick selector',
		description:
			'The shared FixtureRow across every mode state, in the nested planner, plus the form-detail panel.',
	},
	{
		href: '/preview/form-guide',
		title: 'Form guide',
		description:
			"A team's full form guide: position line, season splits, goals, results, next fixture and head-to-head.",
	},
	{
		href: '/preview/me-summary',
		title: 'Player summary',
		description: "The player's own /me page: the career headline from a hand-built view model.",
	},
	{
		href: '/preview/discover',
		title: 'Discover games',
		description:
			"The home page's public-game sections: the card for a game you're not in, open to join and in progress.",
	},
	{
		href: '/preview/round-summary',
		title: 'Round summary',
		description:
			"The post-deadline card under the progress grid, plus its share text: a priced round, an unpriced competition, and the states the field's picks put it in.",
	},
	{
		href: '/preview/rollover',
		title: 'Lightning rollover',
		description:
			"A Lightning game's place in its chain: the tied leg the pot left, the follow-up it landed in, and a middle leg that is both.",
	},
	{
		href: '/preview/live-scores',
		title: 'Live scores',
		description: 'The on-demand scores pop-out and its control, one payload per live scenario.',
	},
]

export default function PreviewIndexPage() {
	return (
		<ul className="space-y-2">
			{GALLERIES.map((g) => (
				<li key={g.href}>
					<Link
						href={g.href}
						className="block rounded-lg border border-border bg-card p-4 hover:bg-muted/40"
					>
						<div className="font-semibold text-sm">{g.title}</div>
						<div className="text-xs text-muted-foreground mt-0.5">{g.description}</div>
					</Link>
				</li>
			))}
		</ul>
	)
}
