# WatchTogether Romantic Popup Note

Date: 2026-12-23

## Intent

Make the extension feel like a small reminder that a long-distance movie night is shared time, and that she is on his mind.

## Goals

- Add a personal, affectionate moment to the extension popup.
- Show the same message to both people on both installs.
- Keep the controls and room status quick to scan.

## Non-goals

- Add chat, editable messages, per-device settings, or a new sync feature.
- Put romantic copy over the video or change playback, connection, or relay behavior.
- Redesign the extension or its toolbar icon.

## Constraints

- Preserve the existing dark cinema look and pink-violet brand family.
- Keep the popup compact and readable in its 280px layout.
- Use the existing plain HTML/CSS extension structure.

## Approaches considered

1. **Quiet closeness:** a small paired-playhead detail with “Still here, watching with you.” This is less overt, but does not express the user's chosen sentiment as directly.
2. **A note from you (chosen):** a small warm note card with a restrained rose accent and outline heart. This makes the reassurance explicit while remaining contained in the popup.

## Design

Place a keepsake-style note card beneath the WatchTogether heading and above the popup's site and room controls. Display it in both the join and connected views, on both people's installs, with the text: “I'm thinking of you, my love.” Keep the existing dark surfaces; use a warm cream card, a single outline heart, and a solid rose Join button as shown in the selected mockup.

The note stays in the popup and does not appear over the movie. Room controls and all synchronization behavior remain unchanged. The message is static and shared; it is not editable or device-specific.

## Left to implementation

- Fit the card into the popup without making the join flow or connected room view awkwardly tall.
- Keep text contrast clear and ensure the message wraps cleanly at the popup width.
