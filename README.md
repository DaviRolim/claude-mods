# claude-mods

Mods for Claude Code.

## momentum

A theme that makes you want to keep going. It reads today's activity across every Claude Code session on your machine and turns it into XP, levels and a mood:

- **XP**: 10 per message, 25 per session, 60 per deep session (8+ messages), 5 per combo (messages under 5 minutes apart).
- **14 levels**, each with its own colors and a backdrop of rising embers: 🕯️ Pilot Light, ✨ Spark, 🌱 Kindling, 🔥 Flame, ☄️ Blaze, 🌋 Inferno, 💫 Starfire, 🌟 Supernova, then the cosmic ones, each with a scene of its own: 🔷 Pulsar (rings pulsing from the corners), 🌌 Nebula (drifting clouds), ⚪ Quasar (beams of light), 🌀 Galaxy (turning spirals), 🕳️ Event Horizon (a ringed black hole) and 💥 Big Bang (every color at once).
- XP only grows through the day and starts over at midnight. Going idle never takes XP away; it only cools the look.
- **Mood**: ⚡ On a roll (lots of messages, or several sessions busy at once) brightens and speeds things up. After 15 idle minutes the colors cool; after 30 the look slips a level each half hour and the backdrop holds still, so it costs nothing while you're away. One message relights it.
- One line in the status line, `💫 Starfire ▰▰▰▰▰▰▰▰▰▱ 550/600 → Supernova · ▶ Flowing · 🏆 5`, toasts for level-ups and milestones, and `/momentum` for today's stats.
- **Wins**: real progress earns XP too, spotted in the commands Claude runs: 20 for a commit, 30 for a push, 60 for opening a PR, 80 for merging one, 15 for passing tests (at most once per 10 minutes) and 40 when failing tests pass again. Each win gets a toast, and the status line shows today's count as 🏆.
- **Badges**, once a day each for 25 XP: 🌅 Opening move, 🧱 Steady hands, ⚙️ Commit machine, 🚀 Shipped, 🚪 Open door, 🎉 Merged, 🔁 Full loop, 🟢 All green, 🩹 Bug squasher and 🐞 Exterminator. `/momentum` lists the ones you have and what's left. Commands you run yourself outside Claude don't count.
- **Chimes**: a level-up plays a short bell arpeggio (a grander one from 🔷 Pulsar on) and going on a roll plays a quick rising sparkle, at most every 15 minutes. With several sessions open only one of them plays each chime. `/momentum sound off` mutes them in every session and `/momentum sound on` brings them back. Sounds play on macOS; a Linux or Windows terminal has no player. They're made by `scripts/make-momentum-sounds.py`.

Colors and the backdrop draw in the desktop and mobile apps; the terminal gets the status line.

With several sessions open, one of them scans the transcripts each minute and the others share its result. Between full sweeps every 10 minutes, it only looks in folders that changed today.

### Waiting on you

When another Claude Code session on this machine is blocked on you (a permission prompt, a question, a dialog), every other session shows it in a red row above the prompt, by name. That row is the only thing momentum puts there:

```
🔴 Fix the API tests · asking permission · 4m (+1 more, /waiting)
```

A toast pops up once in your other sessions the moment a session gets blocked. `/waiting` prints the full list: every open session, blocked ones first, with how long each has waited and the last thing you asked it. Each session reports its own state as it changes, and the others read it within 15 seconds; a closed session drops off within three minutes.

### Install

At the prompt of a terminal session:

```
/plugin install momentum --marketplace DaviRolim/claude-mods
```

Answer `y` to add the marketplace, then pick a scope with Enter.

From a shell:

```bash
claude plugin install momentum --marketplace DaviRolim/claude-mods
```

In the desktop app, where `/plugin` does not run: click + next to the prompt box, then Plugins, Add marketplace with `DaviRolim/claude-mods`, then Add plugin.

## mistborn-night

A dark theme set in a city of ash and mist at night:

- **A moving backdrop**: three layers of mist drift and swirl over dark rooftops and a cluster of palace spires, ash falls at three depths, lamplight flickers behind shutters, and a cloaked figure crouches on a tower while faint blue lines to nearby metal fade in and out.
- **Colors**: blue-black surfaces, mist-pale text, a steel-blue accent, brass warnings.
- **Messages**: your messages sit in a navy bubble with a faint blue glow; replies and tool calls sit on near-solid dark panels so they stay readable over the mist.
- **Sound** (press the speaker in the session's title bar): low wind, the mist breathing, ash ticking on roofs and distant tones, plus soft bells when you send a message and when a reply is done.
- **It keeps the look**: while it is on, another mod's theme (such as momentum's) can't replace the mists. `/mistborn off` lets other themes through again and at once draws the last one it held back, `/mistborn on` brings the night back, and `/mistborn status` says which.

The backdrop, colors, message styles and sound show in the desktop and mobile apps; the terminal draws none of them. With reduced motion turned on, the scene holds still. It also holds still in a session with no message or tool call for 15 minutes, since a moving backdrop costs about half a CPU core while it shows; your next message sets the mists moving again.

### Install

At the prompt of a terminal session:

```
/plugin install mistborn-night --marketplace DaviRolim/claude-mods
```

Answer `y` to add the marketplace if you haven't yet, then pick a scope with Enter.

From a shell:

```bash
claude plugin install mistborn-night --marketplace DaviRolim/claude-mods
```

In the desktop app, where `/plugin` does not run: click + next to the prompt box, then Plugins, Add marketplace with `DaviRolim/claude-mods` (skip this if it's already added), then Add plugin and pick mistborn-night.

If you have momentum installed too, mistborn-night wins in every session where both are on. To keep momentum in some sessions, run `/mistborn off` there, or turn mistborn-night off in Plugins.
