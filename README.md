# Overprint

A daily reverse-layering block-printing puzzle on Reddit.

- **Play:** [r/overprint_game_dev](https://www.reddit.com/r/overprint_game_dev/)
- **Demo video:** [youtu.be/MrtaVBfsnK0](https://youtu.be/MrtaVBfsnK0)

[![Overprint demo video](https://img.youtube.com/vi/MrtaVBfsnK0/maxresdefault.jpg)](https://youtu.be/MrtaVBfsnK0)

## How to play

Each day's post shows a proof: a finished print made by pressing inked blocks onto paper. Your job is to reproduce it.

1. Read the proof. Work out which colours sit on top and which are underneath.
2. Pick a block from the tray, place it on the paper, and press. Later presses cover earlier ones, so the block that shows most fully usually went down last.
3. Keep pressing until your sheet matches the proof. Undo and a fresh sheet are free, but every press counts.

Every puzzle has a par: the fewest presses that solve it. Your grade depends on how far over par you finish:

| Over par | Grade |
| --- | --- |
| 0 | Clean Proof |
| 1 | Artist's Proof |
| 2 to 5 | Working Proof |
| 6 or more | Studio Proof |

Hints are available in three steps: which block went down last, where it goes, and the full press order. Each hint costs +1, the same as one extra press.

## The week

Each weekday has its own puzzle type and twist.

| Day | Name | Twist |
| --- | --- | --- |
| Monday | First Impression | None. Three blocks on a small sheet. |
| Tuesday | The Turning Press | Blocks can be rotated. |
| Wednesday | Hidden Cuts | Blocks have cut-away holes that let lower layers show through. |
| Thursday | Mirror Master | Blocks are carved in mirror image, so they print flipped. |
| Friday | Resist & Reveal | A resist mask keeps part of the paper free of ink. |
| Saturday | The People's Proof | The tray is built from the week's Ghost Inks. |
| Sunday | The Grand Press | The largest sheet, with rotation and cut-aways. |

## Community

- **Numbered editions.** Each finished print gets an edition number for that day, in the order players finish.
- **Ghost Ink.** The block most players pressed first. The Press Report names it, and Saturday's tray is built from the Ghost Inks of Monday to Friday.
- **Result card and Pin to wall.** After finishing, you can copy a spoiler-free result card, or pin it as a comment on the day's post.
- **Title Council and Ink Vote.** Players who have finished can propose a title for the day's print. Everyone who has printed gets one vote (their ink). The title with the most votes at 00:00 UTC wins. Moderators can remove titles.
- **Press Report.** At 00:00 UTC the daily job posts the new proof and adds a report to the previous day's post: number of prints, the count for each grade, the Ghost Ink and the winning title.
- **Archive.** Past days can be played again as practice. Practice prints are never scored.
- **Sunday Broadside.** At 00:00 UTC on Monday the daily job posts a Broadside: the past week's prints on one sheet, with each day's winning title, number of prints and share of Clean Proofs.

## For moderators

These items appear in the subreddit's moderator menu:

- **Pull today's proof.** Creates today's puzzle post and opens it.
- **Run the daily job now.** Runs the 00:00 UTC job by hand: posts today's proof if it is missing and adds yesterday's Press Report.
- **Pull a Broadside now.** Posts a Broadside for the seven days ending yesterday.

## Development

Requires Node 24.

```sh
npm install
npm run dev          # playtest on the dev subreddit set in devvit.json
npm run test:types   # type-check
npm test             # unit tests
npm run deploy       # type-check, lint and upload a new version
```

This project is not published with `npm run launch`.

## Project layout

- `src/shared/press.ts`: the press engine, solver and puzzle generator.
- `src/server`: Hono routes, the Redis store and the scheduler (daily job, Press Report, Broadside).
- `src/client`: the React board, the feed splash, the Archive and the Title Council.

## Licence

BSD-3-Clause. See `LICENSE`.
