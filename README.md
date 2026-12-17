# ux-live-testing
follow html prototypes with live heatmaps

## Prototypes

- **Upload from the dashboard (easiest):** in any prototype dropdown choose **⤒ Upload a prototype…**, give it a name and drop the prototype's `.html` file, or its folder (with `index.html` and its images, styles and scripts). It's listed under "Uploaded" straight away, for everyone, and works like a prototype in this repo (live mirror, full heatmap screenshots, no tracker line needed). Links between its pages work; a page that changes address from its own JavaScript doesn't.
  Uploaded prototypes are public, like the rest of the tool, so nothing confidential. They can't be replaced (so nobody can break someone else's): upload a new version under a new name. In the dropdown, **Manage uploads…** lists them:
  - **Hide** takes one out of the dropdowns. Its files stay, so past heatmaps keep their pictures, and it can be restored from the Hidden list there. Saved as small marker files in the bucket's `.hidden/` folder; the newest one per prototype wins.
  - **Delete** removes the files for good, for mistakes. Only offered in the first 24 hours after uploading and only if no session used the prototype (Supabase itself enforces the 24 hours; the dashboard checks the sessions). Older ones: Supabase → Storage → `prototypes`. Files are stored in Supabase Storage (bucket `prototypes`, one folder per prototype) and shown by `upload.html?p=<name>`; see "One-time setup for uploads" below.
- **In this repo:** put each one in its own folder under `prototypes/` and enter its path on the dashboard, e.g. `prototypes/demo/index.html` (upper and lower case matter). No changes to the prototype are needed.
- **Hosted anywhere else** (another GitHub Pages repo, Netlify, ...): paste its full `https://` URL on the dashboard, and add this line to **every page** of the prototype, before `</body>`:

  ```html
  <script src="https://lorfas.github.io/ux-live-testing/tracker.js"></script>
  ```

  Browsers don't let one site look inside a page from another site, so without it nothing is recorded. The dashboard shows the exact line to copy and tells you whether it found it. The site must also allow being shown inside an iframe.
  Known limit: heatmap PNGs for these show the tap dots on white, not the page (the browser won't let the dashboard read another site's page).
  Step-by-step instructions, including ways to add the line without editing every page: [TRACKER-SETUP.md](TRACKER-SETUP.md).

## Running a test

1. Open the dashboard (`watch.html`). Pick a project, or create one with its name, the first participant and the prototype.
2. **Share → Participant link** (or its QR code) goes to the participant. **Preview as participant** shows you what they'll see without taking the session or recording anything.
3. Watch the live mirror in the middle; stats and heatmaps build up on the right. Switch prototype or **Restart prototype** from the top bar.
4. **+ Next participant** (sidebar) starts the next session in the same project with the same prototype. Each participant gets their own link.

The dashboard: a top bar (participant name, status, prototype, restart, Share, settings), the project's participants on the left, the live mirror in the middle (always visible, sized to the participant's phone) and stats plus heatmaps on the right (the only part that scrolls; sort them first-to-latest or latest-first). Click a past participant to review their stats and heatmaps in a popup without leaving the live session. On narrow windows the sidebar folds behind the ☰ button.

## Sessions and projects

- **Every session belongs to a project.** Sessions from before projects existed are under "Sessions before projects" in the project picker; open one and use **Move to project** to file it.
- **Names.** A session is named after its participant. Click the name in the top bar (or **Rename** in a past session's popup) to change it.
- **One participant per session.** The first device to open the participant link gets the session; anyone else is told it's in use. The same device can reload and get back in, but a second tab on that device is turned away (it would record every tap twice). If the participant has to switch device, or gets "someone else is already taking part", click **Reset connection** next to the status at the top, then they open the link again.
- **End session** (sidebar) closes the session without starting a new one: the participant's screen shows "Session ended" and nobody can join with that link any more. **Reopen session** lets someone in again.
- **Watching vs. running.** A dashboard opened on a session it didn't start shows it as "Watching": the prototype, restart, end and participant controls are off, so a colleague opening the project can't change the test by accident. **I'm running this session** turns them on in that browser.
- **Delete participant** (rename dialog, or the review popup) hides a participant from the project, lists and downloads, with a reason (no-show, test session, other) and an optional note. They're listed under **Deleted** at the bottom of the participant list, where they can be restored (see the database setup below).
- **Observers.** **Share → Observer link** opens a view-only dashboard (mirror, stats, heatmaps; no prototype switching, restart, renaming or handing over). For a project it follows along to each new participant automatically. Any number of people can watch. It isn't access control: there's no login, so anyone with a link can open the full dashboard.
- **Several dashboards at once.** If another dashboard changes the prototype or restarts it, everyone watching sees a short notice.

## Downloads

- **CSV** (heatmaps header): one row per event (screen change, tap, scroll) with the session code, project, participant, session name, screen, position, whether the tap hit something tappable, the tapped element and the time. Files from several sessions can be pasted into one sheet.
- **Download zip** (heatmaps header): every screen of the session as a PNG (the screen at the participant's device size with the taps on top) plus the CSV.
- **Project zip** (⤓ next to Participants): every session of the project, one folder per participant (several sessions for one participant get a subfolder each), each with its PNGs and CSV, plus `all-events.csv` with everything together. Each session is drawn in the background, a few seconds each.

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

### One-time database setup for deleting participants

"Delete participant" (in the rename dialog and the review popup) hides a session from every list, project and download, but keeps its data, so a mistake can be undone: use **Restore** under "Deleted" in the participant list. Run this once in Supabase → SQL Editor:

```sql
alter table public.sessions
  add column if not exists deleted_at timestamptz,
  add column if not exists deleted_reason text;
```

Without it everything else still works; Delete then says the database needs this update.

### One-time setup for uploads

Run this once in Supabase → SQL Editor. It creates a public bucket (25 MB per file) that the dashboard can add files to and list, but not overwrite, and delete only in the first 24 hours after upload:

```sql
insert into storage.buckets (id, name, public, file_size_limit)
values ('prototypes', 'prototypes', true, 26214400)
on conflict (id) do nothing;
create policy "uxlt prototypes read" on storage.objects for select to anon, authenticated using (bucket_id = 'prototypes');
create policy "uxlt prototypes upload" on storage.objects for insert to anon, authenticated with check (bucket_id = 'prototypes');
create policy "uxlt prototypes delete fresh" on storage.objects for delete to anon, authenticated
using (bucket_id = 'prototypes' and created_at > now() - interval '24 hours' and name not like '.hidden/%');
```

Uploaded prototypes are downloaded from Supabase, so they count toward its free plan's 5 GB of traffic a month: every heatmap thumbnail loads the whole prototype, so keep them light (compress big images).

## Test prototypes

`prototypes/demo` is the test prototype for the live mirror. Page 1 is a long page with a sideways row and an inner scroll box, for checking scroll mirroring. Page 2 has a toggle, checkbox, filter chips with a counter, a text field, a slider and a swipe carousel moved with `transform`, for checking state mirroring. Open it from `127.0.0.1` while the dashboard runs on `localhost` to test the "hosted elsewhere" path locally.
