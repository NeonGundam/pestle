# Pestle

> **Unmaintained. Don't use this, don't contribute to it.**
> No updates, no support, no issues, no pull requests: they will be ignored or closed. If it breaks, it stays broken.
> Use the original at **[pirateib.sh](https://pirateib.sh/)**, and help the pirateIB team in any way you can instead of spending time here.

A mobile-friendly AI slopped fork of Mortar & Pestle by [pirateIB](https://pirateib.sh/): practise IB exam-style questions by topic, check markschemes and examiners' reports, and print your own tests. For the grind.

This repo contains only the app. Question banks are downloaded straight from pirateIB's asset server and cached on the user's device.

## What's different from the original

- **Fast with big banks:** a Web Worker downloads and parses the bank, so the page never freezes. Only the questions on screen are rendered, a few at a time as you scroll. Markschemes and reports are built only when you open them.
- **Cached properly:** banks are stored with the Cache API, open instantly after the first download, work offline, and show a note when pirateIB publishes a newer version.
- **Mobile first:** filter drawer, bottom-sheet markschemes, touch-sized buttons, installable as an app.
- **Better filters:** topics with nested subtopics, multiple papers and levels, an exam-session year range, full-text search, shuffle, "mark done" and hide-done.
- **Print/PDF builder:** pick questions, optionally add markschemes and examiners' reports, print once.
- **Mock paper generator:** choose a paper and level, and it builds a full mock that aims for the real paper's total marks. Questions are spread across topics with shorter ones first, and it skips questions you've done. Print the paper (with a cover page) and a matching markscheme. A seed lets you recreate the same mock.
- Plain HTML/CSS/JS modules: no dependencies, no build step.

## Run locally

Any static server works (the worker needs http, not `file://`):

```bash
python3 -m http.server 8000
```

Then open http://localhost:8000.

## Deploy

Push to GitHub and enable **Settings → Pages → Deploy from branch → `main` / root**.

## Credits

Original app and all question data: [pirateIB](https://pirateib.sh/).
