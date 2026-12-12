# Changelog

Feature highlights for public releases. Small bug fixes and internal refactors are omitted.
Compare tags on [GitHub Releases](https://github.com/kenpyfin/meido/releases).

## [1.9.0] — Headmaid (Voice & Text Coordinator)

- Floating Headmaid service maid on the desk: drag her, tap to open the tray, and read Listening / Thinking / Speaking on her name plate.
- Speak or type to a fast model that knows every persona, answers from the Service briefing and persona memory, and dispatches work without leaving the page.
- Engines: Gemini Live, OpenAI Realtime, or any Meido LLM through speech-to-text and text-to-speech.
- Spoken briefings when a persona finishes a reply, a schedule completes, or background work returns — with conversation continuity and Dismiss all in the tray.
- Plain-HTTP LAN playback for briefings and Preview voice (no secure-context audioWorklet required).

## [1.7.3] — On-demand per-turn model & style

- Composer Model and Style controls above the input box.
- Sticky per-persona browser overrides for Single turn, Cursor SDK, or Gemini ADK without mutating Persona settings.
- Plan / Rewrite / Concise / Thorough style directives for that turn.

## [1.7.0] — Interactive Canvas Rail

- Resizable side rail where personas build sandboxed HTML mini-apps with `canvas_app`.
- Two-way bridge: `window.meido.setState` and `window.meido.send` keep the app live next to the thread.
- Replaces the auto-segmented Topic Outline rail.

## [1.6.5] — Board Action pipeline

- Deploy renamed to Action; the action prompt carries on click without a separate Save.
- Stage results land in per-column note boxes.
- A pass moves the card to the next column; Auto still chains the next run.

## [1.6.3] — Lit Parlor themes

- Theme menu keeps only the six Lit Parlor rooms.
- Lit Parlor is the default material system.

## [1.6.2] — Ongoing chat desk

- Product story reframed around one conversation that does not reset.
- Focus and Transcript as two views of the same chat.
- Public desk examples can mount the real dialogs without a live Meido API.

## [1.6.0] — Multi-persona guest tagging

- Type `@Name` (one or more) to invite other personas.
- Guests answer as themselves, in tag order, on the host transcript.

## [1.5.0] – [1.5.16] — Local routes, Household Ledger, scheduled delivery

- Local delegate routing for `ollama`, `llama`, and `llamacpp`.
- Household Ledger framing for configuration dialogs and the setup wizard.
- Scheduled task output delivery options and stronger task management on the board.
