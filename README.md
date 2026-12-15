# ux-live-testing
follow html prototypes with live heatmaps

## Prototypes

- **In this repo:** put each one in its own folder under `prototypes/` and enter its path on the dashboard, e.g. `prototypes/Demo/index.html` (upper and lower case matter). No changes to the prototype are needed.
- **Hosted anywhere else** (another GitHub Pages repo, Netlify, ...): paste its full `https://` URL on the dashboard, and add this line to **every page** of the prototype, before `</body>`:

  ```html
  <script src="https://lorfas.github.io/ux-live-testing/tracker.js"></script>
  ```

  Browsers don't let one site look inside a page from another site, so without it nothing is recorded. The dashboard shows the exact line to copy and tells you whether it found it. The site must also allow being shown inside an iframe.
  Known limit: "Download PNG" on a heatmap only shows the tap dots for these, not the page.

## What the live mirror reproduces

- **Screens, taps and scrolling** (page and inner scroll areas, sideways rows): saved to the `events` table, and used for the heatmaps and stats too.
- **State**: toggles, chips and tabs (`class`, `aria-*`, `hidden`, `open`, `disabled`), inline styles (so carousels moved with `transform` follow), form values (checkboxes, typing, sliders) and short text the prototype writes ("3 selected", "12 km"). This goes over a live Supabase broadcast channel and is never stored. The mirror sets the tester's exact values, so it corrects itself if it ever drifts, and rebuilds the current state when the dashboard is reloaded.
- **Not reproduced**: whole new sections or lists the prototype's code inserts are only shown if replaying the tester's taps produces them; canvas drawings and video are never mirrored.

### One-time database setup for tap replay by element

Taps are replayed on the same element the tester tapped (not just the same spot on screen) once the `events` table has a `sel` column. Run this once in Supabase → SQL Editor:

```sql
alter table public.events add column if not exists sel text;
```

Without it everything still works; taps are then replayed by screen position, and the live state sync corrects most resulting differences.

## Test prototypes

`prototypes/State Test` has a toggle, checkbox, filter chips with a counter, a text field, a slider and a swipe carousel moved with `transform`.

`prototypes/Scroll Test` is a long page with a sideways row and an inner scroll box, for checking scroll mirroring. Open it from `127.0.0.1` while the dashboard runs on `localhost` to test the "hosted elsewhere" path locally.
