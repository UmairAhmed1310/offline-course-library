# Keyboard focus regression checks (T1.18)

These automated checks protect the existing keyboard-accessibility baseline in `index.html`.
They are static source checks: they do not prove that a real browser or assistive technology
announces content correctly.

## Automated check

The test is discovered by the existing `node --test test/unit/*.test.js` command:

```bash
node --test test/unit/t1-18-keyboard-focus.test.js
```

It checks that:

1. The skip link is the first body control, targets `#app`, and has a visible focused state.
2. Buttons and form controls have a visible `:focus-visible` outline with an offset.
3. The application `<main>` is not itself a live region; short announcements use the dedicated
   polite, atomic status region.
4. Forced-colour mode retains a non-colour cue for the current navigation item.

## Manual checks still required

Run in a real browser with keyboard only, then with a screen reader:

- Tab from the address bar: the skip link is visible when focused.
- Activate the skip link: focus moves to the main application content.
- Tab through main navigation, course navigation, buttons, links, form fields and disclosure
  summaries; every focused control has a visible indicator.
- Repeat with Windows High Contrast / forced-colours mode.
- Repeat with NVDA + Firefox or Chrome and VoiceOver + Safari where available.

Record browser and assistive-technology versions and actual outcomes. The automated test does not
replace these checks or establish WCAG 2.2 AA conformance.
