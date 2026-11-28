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

Unchecked items are not shipped. Items under **Explore** are open questions, not implementation commitments.

### Features and polish

- [ ] Let users set an emoji per channel.
- [ ] Offer a flat, monochrome emoji option.
- [ ] Send PWA notifications for regular messages.
- [ ] Redesign how links look.
- [ ] Animate outgoing messages when they’re sent.
- [ ] Animate incoming messages when they arrive.
- [ ] Rethink the header.
- [ ] Keep the channel list visible beside the conversation on desktop; reserve the full-screen channel layout for mobile.
- [ ] Place the desktop channel header at the top of the viewport and keep it visible while the conversation scrolls.
- [ ] Remove the placeholder text from empty chats.
- [ ] Reconsider the line beneath the message input.
- [ ] Add more themes.
- [ ] Make it easy to choose a model family per topic (e.g., Astra, Sol, Terra, Luna). Support equivalent family-level choices across major providers without listing individual model versions. Show only families from providers signed into Hermes.
- [ ] Let users choose a thinking level per topic, showing only levels supported by the selected model family.
- [ ] Let users send a steering message to guide an active Hermes turn without stopping it or queuing the message for the next turn.

### Explore

- [ ] Explore drag gestures to pin or discard topics, with animations.
- [ ] Consider a splash screen.
- [ ] Evaluate whether topic loading skeletons should fill the viewport or match the number of topics cached on the device.
- [ ] Research Android notification center integrations beyond standard PWA notifications.
- [ ] Explore long-pressing a topic to speak to its agent.
- [ ] Evaluate syncing with system dark mode, including whether to offer separate day and night theme selectors.
- [ ] Explore letting agents create topics.
