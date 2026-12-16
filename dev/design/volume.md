# Volume

Status: §1 built in 2.1.1-t2, §2 in 2.1.1-t4.

`POST /api/volume { zone_or_output_id, value? | relative? | mute? }` (`lib/routes/transport.js`) sets a zone's or an
output's volume, native first and through the official API otherwise (`native-remote.md` §14.3). This design covers
what the route sends to each output; how each output's write is sent and checked stays in §14.3.

The owner (2026-12-15), after the risk analysis of Rouen's writes to Roon listed it as its most serious gap:

> Fix the grouped zone volume

## 1. A grouped zone

Rouen's apps show one volume for a zone: its **lead** output's, the first of the zone's outputs that has a volume
(`currentVolOutput()` in `public/app.js`, `volumeOf()` in `public/shelf-volume.js`). An absolute value the apps send
for a zone is therefore on the lead's scale.

Until 2.1.1-t2 the route sent that one number to every output of the zone. In a grouped zone whose outputs sit at
different levels, every output jumped to the lead's level; and an output on another scale took a number that meant
something else on it: 30 asked on a 0–100 lead is the top of a −80..0 dB output, or its volume limit. Both APIs did
this; it predates native mode.

The rule (`lib/volume-group.js`, pure):

- **The lead** takes the value as it is.
- **Every other output with an absolute volume** (a numeric value, inside a range that is not empty) moves by the
  same share of its own range as the lead moves of its range: its target is
  `value + (asked − lead value) × (its max − its min) / (lead max − lead min)`. The target is put on the output's
  step, counted from its bottom, and kept inside its range. Each output keeps its place relative to the lead, as
  far as its range allows.
- An output that **would not move** (already at the end of its range, or the share rounds to nothing on its step)
  is not sent anything.
- An output that **only steps** (`incremental`) or **has no volume** is left alone: there is no number to give it.
- If the **lead has no scale** to read the value on (it only steps, or its range is empty), or the value is not a
  number, the lead alone takes it, as a single output would.
- A zone with **no output that has a volume** is refused (400, "This zone has no volume to set."); nothing is sent.

Each target is an absolute value, computed from the zone as the server last saw it, the lead's value and the others'
from the same view. Asking for the same value twice leaves the zone where asking once did (the second time the lead
has not moved, so neither does anything else), and §14.3's resend of a write not seen sends the same number again:
an absolute write stays safe to send twice (§14.3's `SAFE`). A step sent to each output instead would not be.

A target is only as fresh as that view. The route answers once every output's write has shown in the zone (§14.3),
and the apps send one value at a time and wait for that answer, so the next value is read against the moved zone.
Only a write that did not show in time (sent again through the official API, or not watched) can leave an output's
next target short by that write; the output then sits a little off its place relative to the lead, never past its
range.

What is unchanged:

- An **output** named on its own takes the value as it is.
- A **step** (`relative`) and **mute** go to every output of a zone, each on its own scale: a step of one is one
  step of each output.
- Each output's write is still sent, watched and, when not seen, sent again through the official API by §14.3.

Rouen keeps its one slider for a zone and moves the group with it; a slider per output is not part of this design.

## 2. A ceiling on the server

Rouen's apps keep a volume slider and its −/+ under the output's **ceiling**: Roon's volume limit for it (the soft
limit, where the output has one), else the top of its range (`volCeiling()` in `public/app.js`, `ceiling()` in
`public/shelf-volume.js`). Until 2.1.1-t4 the server kept to nothing: an old app, a second tab, or anything else that
could reach the route sent whatever it asked, and whether Roon clamps a value past the limit when it comes through
native mode, as it does through the official API, is not proven. The second gap of the risk analysis (the owner,
2026-12-15: "each other item").

The server now keeps every value it sends to the same rule (`lib/volume-group.js`, `ceilingOf()`):

- **The ceiling** is the output's soft limit when it has one inside its range, else its top. A limit outside the
  range (absent, not a number, below the bottom, at or past the top) is not one.
- **An absolute value** is kept between the output's bottom and its ceiling: the lead's before §1 shares it out, each
  other output's after, and an output named alone's. An output with no scale to read the value on takes it as it is,
  as before.
- **A step up** that would take an output with an absolute volume past its ceiling sets the ceiling instead (an
  absolute write); one already at or past it is sent nothing. A step down, and a step to an output that only steps
  (it has no value to check, and Roon keeps it to its own limit), go as asked.
- **A value or step that is not a number** is refused (400) and nothing is sent. Before, it went to native mode,
  which refused it, and then to the official API as `NaN`.

A step up with every output already at its ceiling answers `{ ok: true }` with nothing sent.

