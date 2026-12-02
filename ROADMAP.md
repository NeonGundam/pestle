# Roadmap

Ideas for later. Nothing here is built yet.

## Mock paper generator

Generate a full mock exam of a chosen type, then a matching mock markscheme.

- **Pick the paper type:** subject bank, paper (1, 1A, 1B, 2, 3), level (SL/HL), and optionally a topic mix.
- **Build it like a real paper:** pull questions that match that paper code from the bank, and aim for the real paper's total marks and time (read the marks from each question's `[N]` tags). Spread questions across topics instead of clustering them. Avoid questions marked done, and repeats from the same session.
- **Mock markscheme:** the same questions, in the same order, with their markschemes (and optionally the examiners' reports), numbered to match.
- **Output:** reuse the existing print/PDF flow. One "paper" PDF with a cover page (subject, paper, level, time allowed, total marks), plus a separate markscheme PDF. Add a "Regenerate" button for a fresh mix and a shareable seed so the same mock can be recreated.
- **Needs first:** a table per subject of real paper lengths (marks and minutes per paper and level), and a reliable way to count marks per question from the HTML.

## Other ideas

- Gzip or split the large banks (Biology old syllabus is ~100 MB uncompressed) if we ever host a copy of the data.
- Sync "done" and PDF lists across devices (export/import a small JSON file).
- Timed practice mode.
