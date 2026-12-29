# BookNest 1.2.0

A reading and learning companion for your phone. Import PDF and EPUB files you own, read them in a
calm reader, keep your place automatically, and build a reading habit with a plan, a timer, a journal and recall.
Your library stays on your device; limited anonymous usage analytics help improve BookNest. AI requests are sent to the configured AI service when you use those features.

## Run it on Android (Termux) — copy and paste

1. Install **Termux** (from F-Droid) and **Chrome**. Put `booknest.zip` in your phone's Downloads folder.
2. In Termux, paste these one at a time:

```sh
pkg update -y && pkg install -y python unzip
termux-setup-storage
```
(Tap **Allow** when Android asks for storage access.)

```sh
cd ~ && unzip -o ~/storage/downloads/booknest.zip
cd ~/booknest && sh start.sh
```

3. Open Chrome and go to **http://localhost:8080** (type exactly this).
4. Chrome menu → **Add to Home screen** (or *Install app*).

Next time: open Termux and run `cd ~/booknest && sh start.sh`, then open BookNest.

**Always use the same address, `http://localhost:8080`.** Browsers store your library per address. A different
address or port is a different, empty library.

After the first load a service worker keeps the app on your phone, so it also opens with the server stopped.
The first time you open a PDF and the first time you open an EPUB you need internet once (the readers are
downloaded and then saved for offline). *Profile → Offline reading → Download both now* does it in one go.

## Updating from an earlier version (keeps your library)

Your books and notes live in Chrome, not in this folder, so replacing the folder does not touch them.

1. In the **old** app: *Profile → Backup → Full backup (.zip)* (a safety copy; takes a few seconds).
2. Stop the server (Ctrl+C in Termux), then:

```sh
cd ~ && unzip -o ~/storage/downloads/booknest-1.2.0.zip
cd ~/booknest && sh start.sh
```
3. Open **http://localhost:8080** in Chrome and reload once. BookNest upgrades its database in place (adds one new
   table; nothing is changed or removed). *Profile* should show version 1.2.0.

## Reading sessions (PDF)

Opening a PDF starts a **reading session** automatically. The footer shows **Finish** with a green dot while it runs.

- It records which pages you were on and for how long. A page counts after about 4 seconds of reading it, so flicking
  past pages doesn't count them.
- It pauses when you stop touching the screen for 3 minutes (**idle**) and immediately when you leave the app,
  lock the screen or switch tabs. Paused time is never counted. Touch the page to resume after an idle pause.
- **Finish** shows the counted pages. Remove any you didn't really read, or add back pages you skimmed, then
  **Save session**. *Keep reading* resumes; *Discard this session* drops it.
- Leaving the reader without finishing keeps the session as **unfinished** (very short visits are dropped).
  If the browser is killed mid-session, the session is recovered as unfinished the next time BookNest opens.
- After you Finish, the button becomes **Track**: tap it to start another session on the same book.
- Study sessions are stored separately from your streak and the daily plan: they never change either.
- **Journal → Sessions** lists every saved session, newest first (book, date, time read, pages). Unfinished
  sessions carry an *Unfinished* badge and have their own filter. Tap one for its details. It is read-only.
- Not yet: EPUB sessions, and anything that uses the sessions (recall questions). Both come later.

## Your data, honestly

- Books, notes, highlights, bookmarks, positions and history live in **this browser on this device** (IndexedDB).
- There is **no sync**. To move to another phone: *Profile → Backup → Full backup (.zip)*, copy it over, then
  *Restore from a backup*. Restoring merges; it never deletes what is already there. If a restore (for example a
  .json first, then a .zip) leaves a book without its file, the .zip restore now reconnects them automatically.
- Clearing Chrome's site data, or uninstalling Chrome, deletes the library. Make a backup now and then;
  Profile reminds you after two weeks.
- Reading position is saved on every page turn (instantly to a small mirror, then to the database), so a refresh,
  crash or browser restart brings you back to the same page. A running timer is restored (paused). Unsaved
  journal text is kept as a draft.

### Anonymous usage analytics

BookNest sends a limited set of anonymous product-usage events to PostHog: app opens, feature screens visited,
reading-timer starts/completions, and AI feature categories used. A random browser/device identifier supports
return-visit and lifecycle measurement. No book titles, filenames, book contents, journal entries, notes, highlights,
voice recordings, or AI prompts/responses are sent as analytics. Analytics is best-effort and only transmits when
connectivity is available; core reading and local data remain available offline. PostHog may process basic network
information when receiving events. See [PostHog privacy information](https://posthog.com/privacy).

## What each file is, and where it goes

Everything stays in one folder, `booknest/`, exactly as in the zip:

```
booknest/index.html            app shell
booknest/manifest.json         install metadata
booknest/sw.js                 offline service worker (bump VERSION when files change)
booknest/start.sh              Termux launcher
booknest/README.md             this file
booknest/icons/*               app icons
booknest/css/tokens.css base.css components.css screens.css reader.css
booknest/js/main.js            boot, router, tab bar, mini timer
booknest/js/analytics.js        privacy-limited anonymous usage events
booknest/js/db.js store.js settings.js util.js icons.js ui.js widgets.js egg.js
booknest/js/timer.js stats.js importer.js backup.js engines.js
booknest/js/study.js           reading-session rules (pages, time, idle)
booknest/js/study-session.js   connects those rules to the reader and saves safely
booknest/js/views/study-history.js   Journal → Sessions list and detail sheet
booknest/js/reader-pdf.js reader-epub.js
booknest/js/views/*.js         home library book book-form reader plan journal recall insights profile creator onboarding study-finish
```

## Limits worth knowing

- Browsers can't wake a phone at a set time without a server. BookNest alerts you when a session ends while
  the app is open or backgrounded; for a daily reminder, Profile gives you a calendar (.ics) reminder.
- PDFs keep their own layout: no text reflow or font change (zoom and page colour only). EPUBs support size,
  typeface, spacing, margins and colours.
- PDF highlights aren't drawn on the page. You save page bookmarks and quote passages by typing them with a note.
- Password-protected or DRM-protected files can't be opened.
- Very large PDFs (hundreds of MB) work but import slowly on a phone.

## Verification checklist (do this once on your phone)

1. Import a PDF → open → turn pages → force-close Chrome → reopen: same page.
2. Import an EPUB → open → change text size/typeface/theme → select text → highlight → reload: highlight is back.
3. Start a 10-minute timer, pause for a minute, check the clock didn't move; lock the screen: it pauses.
4. Turn on airplane mode, stop the server (Ctrl+C in Termux), open BookNest from the home screen.
5. Profile → Full backup, then restore it on a second browser profile or device. Books must still open, at the same page.
5b. Open a PDF, turn a few pages, tap Finish: the pages you read are listed. Remove one, Save session.
6. Tap the BookNest logo on Home 7 times quickly: the creator page opens.
