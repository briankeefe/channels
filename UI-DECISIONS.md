# Channels UI decisions

This is the contract for the Channels chat timeline and composer. Change it only with an explicit product decision.

## Timeline

- Treat an imported topic as an ordinary Channels conversation. Put verified Telegram text and private Channels turns in one timeline in Hermes record order, not in separate transcript panels. Older Telegram messages load on request, within the current verified segment. Web-only topics do not request Telegram history.
- No visible sender or receiver names, initials, or role labels on either side, for either source. Keep right-aligned user bubbles and unboxed assistant replies with their distinct typography. Make the author role available to assistive technology on every message.
- When showing Telegram provenance, use a quiet, source-only `Telegram` footer, visually distinct from the message body. It is not an author heading and never includes a name or role. Native Channels turns need no source badge.
- Telegram history is read-only and not used in Channels replies. Sends stay private to Channels; no two-way messaging. Keep that distinction explicit in imported topics.
- Show Channels image attachments inline on their own user or producing assistant message, with preview and a Files → Jump target. Do not render Telegram media, arbitrary file mentions or implied assistant attachments.

## Composer

- During a reply, show only three dots above the draft for progress. Idle and settled states have no visible routine status. Keep routine status available to assistive technology and leave actionable errors and recovery controls visible when needed.
- Stop belongs in **Topic actions**, not in the composer. Keep the normal send control in place during a reply.
- The image picker is a separate control, not part of the dots overlay. Preview and remove images before send; text is optional. Keep the selected images and caption on failure, without an automatic resend.
