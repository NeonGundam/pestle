# Pestle

A faster, mobile-friendly fork of **[Mortar & Pestle](https://pestle.pirateib.su/)** by pirateIB: practise IB exam-style questions by topic, check markschemes and examiners' reports, and print your own tests.

This repo contains only the app. Question banks are downloaded straight from pirateIB's asset server and cached on the user's device.

## What's different from the original

- **Fast with big banks:** a Web Worker downloads and parses the bank, so the page never freezes. Only the questions on screen are rendered, a few at a time as you scroll. Markschemes and reports are built only when you open them.
- **Cached properly:** banks are stored with the Cache API, open instantly after the first download, work offline, and show a note when pirateIB publishes a newer version.
- **Mobile first:** filter drawer, bottom-sheet markschemes, touch-sized buttons, installable as an app.
- **Better filters:** topics with nested subtopics, multiple papers and levels, an exam-session year range, full-text search, shuffle, "mark done" and hide-done.
- **Print/PDF builder:** reorderable list, optional markschemes and examiners' reports, all in one print.
- **No dependencies, no build step, no trackers.** Plain HTML/CSS/JS modules.

## Run locally

Any static server works (the worker needs http, not `file://`):

```bash
python3 -m http.server 8000
```

Then open http://localhost:8000.

## Deploy

Push to GitHub and enable **Settings → Pages → Deploy from branch → `main` / root**.

## Credits

Original app and all question data: [pirateIB](https://pirateib.sh) — Mortar & Pestle. See [ROADMAP.md](ROADMAP.md) for planned features.
