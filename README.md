# ux-live-testing
follow html prototypes with live heatmaps

## Prototypes

- **In this repo:** put each one in its own folder under `prototypes/` and enter its path on the dashboard, e.g. `prototypes/demo/index.html` (upper and lower case matter). No changes to the prototype are needed.
- **Hosted anywhere else** (another GitHub Pages repo, Netlify, ...): paste its full `https://` URL on the dashboard, and add this line to **every page** of the prototype, before `</body>`:

  ```html
  <script src="https://lorfas.github.io/ux-live-testing/tracker.js"></script>
  ```

  Browsers don't let one site look inside a page from another site, so without it nothing is recorded. The dashboard shows the exact line to copy and tells you whether it found it. The site must also allow being shown inside an iframe.
  Known limit: heatmap PNGs for these show the tap dots on white, not the page (the browser won't let the dashboard read another site's page).
  Step-by-step instructions, including ways to add the line without editing every page: [TRACKER-SETUP.md](TRACKER-SETUP.md).

## Sessions

- **One participant per session.** The first device to open the tester link gets the session; anyone else opening the same link is told it's already in use. The same device can reload and get back in. If the participant has to switch device, click **Let someone else join** on the dashboard: the current device is told the session was handed over and stops recording, and the next one to open the link takes it.
- **Past sessions.** Starting a new session never loses the old one: the dashboard lists every past session with taps, one table per prototype, sorted by participant. Each row shows the session's name, start time and tap count, and opens the session in a new tab with its heatmaps and data. Tick "Only sessions opened in this browser" to hide colleagues' sessions.
- **Session names.** Fill in **Project** and **Participant** at the top of the dashboard and the session is named "Project – Participant" automatically. Type in **Session name**, or click **Rename** in Past sessions, to give it any other name; after a manual rename the name no longer follows the two fields. **Start new session** keeps the project, so only the participant needs filling in.

## Downloads

- **Export raw data (CSV)**: one row per event (screen change, tap, scroll) with the session code, project, participant, session name, screen, position, whether the tap hit something tappable, the tapped element and the time. Files from several sessions can be pasted into one sheet.
- **Download all heatmaps (zip)**: every screen of the session as a PNG (the screen at the tester's device size with the taps on top) plus the session's CSV.
- **Download project (zip)**: every session with the same Project name, one folder per participant (a participant with several sessions gets a subfolder per session), each with its PNGs and CSV, plus `all-events.csv` with everything together. Each session is drawn in the background, which takes a few seconds per session.

## What the live mirror reproduces

- **Screens, taps and scrolling** (page and inner scroll areas, sideways rows): saved to the `events` table, and used for the heatmaps and stats too.
- **State**: toggles, chips and tabs (`class`, `aria-*`, `hidden`, `open`, `disabled`), inline styles (so carousels moved with `transform` follow), form values (checkboxes, typing, sliders) and short text the prototype writes ("3 selected", "12 km"). This goes over a live Supabase broadcast channel and is never stored. The mirror sets the tester's exact values, so it corrects itself if it ever drifts, and rebuilds the current state when the dashboard is reloaded.
- **Not reproduced**: whole new sections or lists the prototype's code inserts are only shown if replaying the tester's taps produces them; canvas drawings and video are never mirrored.

### One-time database setup for the session lock and names

Run this once in Supabase → SQL Editor:

```sql
alter table public.sessions
  add column if not exists tester_id text,
  add column if not exists label text,
  add column if not exists project text,
  add column if not exists participant text;
```

Without these columns everything else still works, but sessions aren't locked to one participant and can't be named or listed by participant; the dashboard says so.

### One-time database setup for tap replay by element

Taps are replayed on the same element the tester tapped (not just the same spot on screen) once the `events` table has a `sel` column. Run this once in Supabase → SQL Editor:

```sql
alter table public.events add column if not exists sel text;
```

Without it everything still works; taps are then replayed by screen position, and the live state sync corrects most resulting differences.

## Test prototypes

`prototypes/demo` is the test prototype for the live mirror. Page 1 is a long page with a sideways row and an inner scroll box, for checking scroll mirroring. Page 2 has a toggle, checkbox, filter chips with a counter, a text field, a slider and a swipe carousel moved with `transform`, for checking state mirroring. Open it from `127.0.0.1` while the dashboard runs on `localhost` to test the "hosted elsewhere" path locally.
