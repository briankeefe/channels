# Product

## Register

product

## Users and purpose

Channels is the signed-in Hermes operator’s workspace for organized conversations on phone and desktop. Topics are durable bookmarks; Hermes owns execution and history.

## Personality and anti-references

Quiet, direct, and compact. Use the conversation and topic list as the primary UI, not a dashboard of technical state. Avoid routine banners, duplicate labels, and distracting motion.

## Design principles

- Preserve the operator’s place and draft when runtime state changes.
- Show errors when they need attention; keep routine progress quiet.
- Make context changes visible without implying that prior history was lost.

## Accessibility

Keep meaningful status available to screen readers, support keyboard navigation, and use static loading placeholders. The detailed interaction contract lives in `UI-DECISIONS.md`.

## Feature backlog

Checked items are implemented on `main` within the scope noted below. A merge does not establish what is deployed. **Explore** items are questions, not implementation commitments.

### Implemented on main

- [x] Let users set an emoji per channel. [#10](https://github.com/briankeefe/channels/pull/10) adds one color emoji per topic in the list and chat header.
- [x] Send PWA notifications for regular messages. [#6](https://github.com/briankeefe/channels/pull/6) adds a per-device **New replies** switch independent of **Scheduled results**. Alerts require Web Push and do not fire for the operator’s own messages.
- [x] Redesign how links look. [#2](https://github.com/briankeefe/channels/pull/2) updates assistant reply links and adds optional persistent underlines.
- [x] Animate outgoing messages when they’re sent. [#14](https://github.com/briankeefe/channels/pull/14) animates the outgoing bubble immediately on Send.
- [x] Animate incoming messages when they arrive. [#14](https://github.com/briankeefe/channels/pull/14) animates live arrivals, not loaded history or reconnect catch-up. Reduced motion disables both arrival animations.
- [x] Keep the channel list visible beside the conversation on desktop; reserve the full-screen channel layout for mobile. [#20](https://github.com/briankeefe/channels/pull/20) keeps the desktop Topics rail visible and compact Topics and Chat separate.
- [x] Place the desktop channel header at the top of the viewport and keep it visible while the conversation scrolls. [#20](https://github.com/briankeefe/channels/pull/20) aligns the headers at the top and scrolls the panes below them.
- [x] Remove the placeholder text from empty chats. [#18](https://github.com/briankeefe/channels/pull/18) leaves the timeline and message field blank while keeping the field’s accessible name.
- [x] Reconsider the line beneath the message input. [#18](https://github.com/briankeefe/channels/pull/18) removes the field’s focus underline, moving focus feedback to the composer perimeter and keeping the composer boundary.
- [x] Add more themes. [#9](https://github.com/briankeefe/channels/pull/9) adds Mist, Lilac, Citrus, and Lagoon.
- [x] Let users choose a thinking level per topic, showing only levels supported by the selected model family. [#8](https://github.com/briankeefe/channels/pull/8) adds this for the supported Codex and Claude families, with an inherited app default.
- [x] Evaluate whether topic loading skeletons should fill the viewport or match the number of topics cached on the device. [#13](https://github.com/briankeefe/channels/pull/13) uses static rows sized to the visible list, not cached topic count, on first load after a short delay.
- [x] Research Android notification center integrations beyond standard PWA notifications. [#28](https://github.com/briankeefe/channels/pull/28) adds **Mark as read** where Android Chrome or another browser exposes Web Push actions, plus Home Screen badges on iOS/iPadOS. It does not add a native Android integration; physical-device verification remains separate.
- [x] Evaluate syncing with system dark mode, including whether to offer separate day and night theme selectors. [#21](https://github.com/briankeefe/channels/pull/21) adds opt-in **Follow system appearance** with separate light and dark palettes saved in the browser.

### Partial on main

- [ ] Rethink the header. [#12](https://github.com/briankeefe/channels/pull/12) makes the compact chat title a heading and keeps one Topic actions trigger; [#20](https://github.com/briankeefe/channels/pull/20) handles desktop placement. Neither is a broader header redesign.
- [ ] Make it easy to choose a model family per topic (e.g., Astra, Sol, Terra, Luna). Support equivalent family-level choices across major providers without listing individual model versions. Show only families from providers signed into Hermes. [#8](https://github.com/briankeefe/channels/pull/8) offers family choices without version selection for signed-in Codex and Claude providers only; other providers are not covered.
- [ ] Let users send a steering message to guide an active Hermes turn without stopping it or queuing the message for the next turn. [#11](https://github.com/briankeefe/channels/pull/11) adds text-only **Steer** without stopping the turn or queuing in Channels. Stock Hermes can still run late guidance as a follow-up.

### Open feature

- [ ] Offer a flat, monochrome emoji option. [#10](https://github.com/briankeefe/channels/pull/10) implements color emoji only.

### Deferred

- [ ] Explore drag gestures to pin or discard topics, with animations. No pin swipe or discard gesture. Keep Pin/Unpin in the conversation’s **Topic actions** menu; the per-row menu in [draft #27](https://github.com/briankeefe/channels/pull/27) was closed without merging.
- [ ] Consider a splash screen. Leave the installed PWA launch as-is: no manifest changes or second splash. Revisit only with a real-device recording of a repeatable startup gap.

### Explore

- [ ] Explore long-pressing a topic to speak to its agent.
- [ ] Explore letting agents create topics.
