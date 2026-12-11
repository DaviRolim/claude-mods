# claude-mods

Mods for Claude Code.

## momentum

A theme that makes you want to keep going. It reads today's activity across every Claude Code session on your machine and turns it into XP, levels and a mood:

- **XP**: 10 per message, 25 per session, 60 per deep session (8+ messages), 5 per combo (messages under 5 minutes apart).
- **14 levels**, each with its own colors and a backdrop of rising embers: 🕯️ Pilot Light, ✨ Spark, 🌱 Kindling, 🔥 Flame, ☄️ Blaze, 🌋 Inferno, 💫 Starfire, 🌟 Supernova, then the cosmic ones, each with a scene of its own: 🔷 Pulsar (rings pulsing from the corners), 🌌 Nebula (drifting clouds), ⚪ Quasar (beams of light), 🌀 Galaxy (turning spirals), 🕳️ Event Horizon (a ringed black hole) and 💥 Big Bang (every color at once).
- XP only grows through the day and starts over at midnight. Going idle never takes XP away; it only cools the look.
- **Mood**: ⚡ On a roll (lots of messages, or several sessions busy at once) brightens and speeds things up. After 15 idle minutes the colors cool; after 30 the look slips a level each half hour. One message relights it.
- A progress bar above the prompt, toasts for level-ups and milestones, and `/momentum` for today's stats.

Colors and the backdrop draw in the desktop and mobile apps; the terminal gets the progress bar and status line.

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
