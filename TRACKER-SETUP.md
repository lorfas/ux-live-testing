# Testing a prototype that's hosted somewhere else

Use this when your prototype is **not** in this repo's `prototypes/` folder, for example on your own GitHub Pages, Netlify or Vercel, or exported by an AI tool.

## Why one line is needed

The tester's page shows your prototype inside a frame. Browsers don't let a page look inside a frame from another website. This is a safety rule that can't be switched off. So the prototype itself has to report the taps, scrolls and screen changes, and that's what this line does:

```html
<script src="https://lorfas.github.io/ux-live-testing/tracker.js"></script>
```

The line can't be put in the tester link: only the prototype's own pages can load it.

It's harmless outside a test. When the prototype is opened on its own (not inside a frame), the script stops straight away and sends nothing.

## Step by step

1. **Add the line to every page of the prototype**, just before `</body>`:

   ```html
       ...
       <script src="https://lorfas.github.io/ux-live-testing/tracker.js"></script>
     </body>
   </html>
   ```

   "Every page" means every separate HTML file a tester can reach. A single-page app (one `index.html` that changes screens itself) only needs it once.

2. **Publish the prototype again** so the hosted version has the line.

3. **Open the dashboard** (https://lorfas.github.io/ux-live-testing/watch.html), paste the prototype's full `https://` address into *Entry file* and click **Use this prototype**.

4. **Check the status under the field.** After a few seconds it should say **✓ tracker.js found on this prototype.** If it says it couldn't find it:
   - make sure the new version is published (reload the prototype in your browser and view its source),
   - make sure the address you pasted is a page that has the line,
   - make sure the site allows being shown in a frame (see below).

5. **Share the tester link** from the dashboard with the participant as usual.

## Ways to avoid editing every page

- **Shared template or layout.** If the pages come from one template (a layout file, a header/footer include), add the line there once.
- **Netlify:** *Site configuration → Build & deploy → Post processing → Snippet injection → Add snippet*, choose "Before `</body>`" and paste the line. Netlify adds it to every page; no file changes needed.
- **AI prototyping tools** (Claude, v0, Lovable, Bolt...): ask it to *"add `<script src="https://lorfas.github.io/ux-live-testing/tracker.js"></script>` just before `</body>` on every page"*.
- **Copy the prototype into this repo** instead: put the files in their own folder under `prototypes/` and use that path on the dashboard. Prototypes in this repo need no extra line.

## If the prototype doesn't show at all

Some hosts block their pages from being shown inside a frame on another site. The tester then sees an empty or error frame. Check the host's settings for `X-Frame-Options` or `Content-Security-Policy: frame-ancestors` and allow `https://lorfas.github.io`, or copy the prototype into this repo.

## Known limits

- "Download PNG" on a heatmap shows the tap dots only, not the page underneath.
- Canvas drawings and video aren't mirrored live.
