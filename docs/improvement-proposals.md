# Resize Studio: proposed improvements from corset- and bra-making practice

This is a review of common corsetry and bra-making techniques, compared with what Resize Studio does today. None of these
things exist in the software yet: lacing gap, grainline, notches, boning, busk, springs and mockup feedback.

Each proposal lists **why** it matters (the technique), **what** the software would do, and a rough **effort**
(S = small, M = medium, L = large).

---

## A. Corset fit

### A1. Lacing gap at centre back (effort: S) — highest priority
**Technique:** a corset is not made to close at the back. Makers subtract a lacing gap from *every* horizontal
measurement, not only the waist, so the back edges stay apart. One drafter took 6" off the waist: 2" for the gap and
4" for reduction. Gaps of 2–3" are common for a first fitting, and some makers say no more than 4–5"
([Offbeat Wed][ow1], [Offbeat Wed][ow2], [Sidney Eileen][se1], [Lucy's Corsetry][lc-gap]).
A gap that is too small can be widened, but if the pattern is too big the back edges touch and the corset can't be tightened.

**Today:** the Measurement column is the finished pattern size. The user has to subtract the gap in their head.

**Proposal:**
- **Gap input:** a "Lacing gap" field, as one width, or per line (underbust / waist / upper hip / hip) for a deliberately
  shaped gap.
- **Pattern target:** the target becomes body measurement + ease − gap, so the user can type the measurements taken
  on the body.
- **Readouts:** the Measurements tab shows both "body" and "corset closed" sizes.
- **Export:** an optional modesty-panel piece, as long as the centre back, as wide as the gap plus its overlap.

### A2. Rib spring, hip spring and reduction readouts (effort: S)
**Technique:** makers describe corset shape as *rib spring* (underbust − waist) and *hip spring* (hip − waist). These
are measured at stated distances from the waist, and the same corset can give different springs depending on where you
measure. About 10% waist reduction is a common first-corset suggestion. Reductions over about 5" need roomier
underbust and hip measurements for displaced tissue ([Timeless Trends][tt], [Lucy's Corsetry][lc-gem],
[Sidney Eileen][se1], [Offbeat Wed][ow1]).

**Proposal:**
- **Measurements tab:** show the springs for body, pattern and result, the waist reduction in cm and %, and the
  distance from the waist each spring is measured at.
- **Warnings:**
  - reduction over about 10–15% on a first corset;
  - a large reduction combined with zero or negative ease at underbust or hip;
  - hip spring tighter than the body, which can pinch over the pelvic bone ([Sidney Eileen][se-measure]).

### A3. Mockup feedback: "the gap is V-shaped" (effort: M) — high value
**Technique:** after a mockup, makers read the lacing gap and correct the pattern:
- **Gap shape:** aim for a parallel gap. A V-shaped gap means adding width at the top and removing it at the hip.
- **Spreading changes:** small changes are spread over many seams. 1/8" on one seam changes the full width by 1/2".
([Lucy's Corsetry][lc-gap], [Offbeat Wed][ow2], [Dark Garden][dg], [The Lingerie Addict][tla-gap]).

**Proposal:** a "Mockup fitting" panel.
1. **Enter what you saw:** the gap width at each reference line (and optionally at the top and bottom edges), and
   whether the mockup was laced to the intended gap.
2. **Corrections:** the software turns the difference from the intended gap into circumference corrections, applied
   as ease on the next solve. It spreads them over the seams with the existing seam weights, and keeps a history so
   fittings can be compared.
3. **Local problems** (pinching, gaping at the ribs): mark the piece and line. The software moves that line's
   allowance onto the seams next to it.

### A4. Side and back length checks (effort: S)
**Technique:** corsets are specified by centre-front, side and centre-back lengths. One commercial overbust lists
CF 15.5", side 13", CB 15.5". Busk length must be checked sitting down
([The Lingerie Addict][tla-vert], [Farthingales][farth-busk]).

**Proposal:**
- **Lengths:** report the finished CF, side seam and CB lengths, top to bottom and above/below the waist.
- **Optional targets:** "side length" and "back length" targets. These would only move the top and bottom edges of
  the pieces, never the reference lines, in the same spirit as the cup-line rule.
- **Seated check:** a warning when the length below the waist at CF is longer than an entered "seated" limit
  (waist to lap).

---

## B. Construction details on the pattern

### B1. Grainline and "cut on fold" (effort: S) — important now that print rotates pieces
**Technique:** each piece is cut with its grainline parallel to the warp. The CF panel is often cut on the fold, and the
other panels follow their grainlines ([Mood Fabrics][mood], [Make][make1]).

**Today:** the PDF turns pieces to fit the page, so without a grainline arrow you can't see which way they go.

**Proposal:**
- **Grainline per piece:** default perpendicular to the waist line, with options: parallel to CF, along a chosen edge,
  or a custom angle.
- **Shown everywhere:** drawn in the editor, the preview and the exports.
- **Cut on fold:** an option on the first piece. It is drawn with a fold symbol and the note says "Cut 1 on fold"
  (no seam allowance on that edge).
- **Bias pieces:** a 45° option for gores.

### B2. Notches / balance marks (effort: S–M)
**Technique:** panels are put together by matching notches, and the waistline is marked on all sewing lines
([Make][make1], [Valentina pattern][val]).

**Proposal:**
- **Automatic notches:** placed on the cutting line where each reference line crosses a seam (waist always;
  underbust, upper hip and hip optional).
- **Numbering:** double notches for the back pieces, as is common.
- **Extra marks:** optional evenly spaced marks along long seams.
- **Locked seams:** because locked and trued seams already match section by section, the notches on the two edges are
  guaranteed to line up.

### B3. Seam allowance per edge (effort: S)
**Technique:** top and bottom edges are usually bound, so they need no allowance or a different one from the seams.
Cup and cradle seams use about 0.5–1.0 cm ([TCF standard][tcf]).

**Proposal:**
- **Separate allowances:** one for seams, one for top/bottom edges (0 when bound), one for CB (busk and grommet
  facings) and one for cup seams.
- **Corners:** square or mitred, so the seam allowances line up when sewing.

### B4. Boning plan and bone lengths (effort: M)
**Technique:** bones are placed along seams, often on both sides, and at the CB lacing. A bone is cut shorter than its
channel. Makers use 1/4"–1/2" shorter, and you have to know whether the reference is the seam line, the binding or the
finished edge ([Mood][mood-bone], [Make part 2][make2], [DEO][deo]).
Spiral steel is used on curved channels and flat steel on straight ones (CB, beside the busk).

**Proposal:**
- **Channels:** per seam, choose one side, both sides, or none, plus extra channels in the middle of a piece.
- **Bone list:** each channel's length on the *resized* pattern, minus a chosen clearance (default 6 mm each end, from
  the finished edge). Lengths are rounded down to a chosen step (e.g. 1/4" or 0.5 cm). The export prints a cutting
  list ("6 × 28.5 cm spiral, 4 × 30.0 cm flat").
- **Steel type:** the software detects how curved a channel is and suggests spiral or flat steel.
- **CB:** flat bones on both sides of the eyelets. The eyelet layout already exists, so the channels can be checked
  against it.

### B5. Busk (effort: S)
**Technique:** busk length is the key decision. Busks come in 8"–17" lengths. A busk is usually shorter than the CF
(e.g. a 12.5" busk on a 14" CF), and a pattern's suggested length may not suit the wearer
([Farthingales][farth-busk], [Farthingales 1860s][farth-1860]).

**Proposal:**
- **Recommendation:** show the finished CF length and the recommended busk: the CF length minus a set clearance,
  rounded down to a stocked length.
- **Hooks:** an option to space busk loops and studs evenly, like the eyelets, and mark them on the pattern.

### B6. Waist tape (effort: S)
**Technique:** a waist tape stops the waist stretching. One published pattern cuts it to half the waist circumference
plus the widths of the end panels at the waist, so it can be anchored inside them ([Valentina pattern][val]).

**Proposal:** print the waist-tape length. It is half the finished waist from the resized pattern, plus a chosen
extension into the end panels.

---

## C. Cups

### C1. Use a measured breast root (wire trace) instead of only the bra-size model (effort: S–M)
**Technique:** bra makers measure the breast root directly. They mould a flexible ruler under the breast and compare
it with a wire chart. Wire width and wire height grow together, so some makers prefer to match the height
([Cashmerette][cash], [Lilypad][lily-trace], [Hugs for your jugs][hfyj]).
Sister sizes on a diagonal share a wire ([Cloth Habit][ch-wire]).

**Today:** the root width comes from a spherical-cap model (11.4 cm at 70B, +0.6 cm per sister step).

**Proposal:**
- **Measured root:** optional "measured breast root width" and "root height" inputs. When given, they replace the
  model's root width, and the rim scale comes from them.
- **Readouts:** the sister sizes that share the wire, and a note when the measured root and the bra size disagree
  (a narrow or wide root).

### C2. Underwire play and channel check (effort: S)
**Technique:** the cradle seam should be the wire length plus about 16 mm (5/8"), which gives about 8 mm of play at each
end ([Cloth Habit][ch-cut], [TCF standard][tcf]).

**Proposal:** if the cups are underwired, enter the wire length (or pick it from C1). The software checks the cup line
on the corset against wire + 16 mm and says how much is missing or left over.

### C3. Cup seam matching like the corset seams (effort: S)
**Technique:** cup seams are compared with the seams they join. Any difference is spread over several seams
(e.g. 1.5 cm over 6 seams = 0.25 cm each) ([Bernina blog][bern]).

**Proposal:**
- **Match and lock:** use the same match-and-lock tool on cup-seam pairs that share a label. These are not mirror
  images: equal lengths are locked and shapes are compared.
- **Ease:** an optional deliberate ease amount for a seam.

### C4. Apex mark and cup-grading limits (effort: S)
**Technique:** commercial cups are graded by roughly 1–1.2 cm per cup size along a seam, and one grade book only
covers grading up to a C cup; larger cups need different splits ([Laurie van Jonsson][ljv]).

**Proposal:**
- **Apex:** mark the apex on cup pieces and in the exports.
- **Warnings:** warn when the size step from the pattern's cup is large (e.g. more than 3 cup sizes). The
  spherical-cap scaling gets less reliable there, so a fitting is advised.

---

## D. Output and workflow

### D1. Fabric layout and yardage (effort: M)
**Proposal:**
- **Layout:** pack the pieces onto a fabric width you enter, with grainlines kept parallel to the selvedge
  (rotating 180° only).
- **Quantities:** report the fabric length needed for each layer (fashion fabric, strength layer such as coutil,
  lining).
- **Reuse:** this uses the same packing code as the print layout.

### D2. Layers and cut counts (effort: S)
**Proposal:**
- **Cut counts:** per piece, "cut 2 mirrored × N layers" (fashion fabric, coutil, lining, interlining), and "cut 1 on
  fold" for a folded CF.
- **On the pattern:** shown on the pieces and in a cutting table on the PDF cover page.

### D3. Size comparison overlay (effort: S)
**Proposal:** overlay saved fittings or earlier versions of the pattern, as a "size nest", to see how a fitting changed
the pattern. This builds on the existing original-vs-result preview.

---

## Suggested order

| # | Proposal | Why first | Effort |
|---|----------|-----------|--------|
| 1 | A1 Lacing gap | Everyone needs it, and today it's easy to get wrong | S |
| 2 | B1 Grainline + cut on fold | Needed now that the PDF rotates pieces | S |
| 3 | B2 Notches | Uses existing line crossings; makes sewing locked seams easy | S–M |
| 4 | B4 + B5 + B6 Boning list, busk, waist tape | Shopping and cutting lists straight from the resized pattern | M |
| 5 | A2 Springs and reduction checks | Cheap readouts that catch fit mistakes early | S |
| 6 | A3 Mockup feedback | Biggest fitting payoff | M |
| 7 | B3 Seam allowance per edge | Accurate cutting for bound edges and busk/CB facings | S |
| 8 | C1–C4 Cup refinements | Measured root, wire play, cup seam locks, apex | S–M |
| 9 | A4, D1–D3 | Nice to have | S–M |

## Sources
[ow1]: https://offbeatwed.com/diy-corset-pattern/
[ow2]: https://offbeatwed.com/?p=93773
[se1]: https://sidneyeileen.com/sewing-2/sewing/corset-drafting/draft-underbust-scale/
[se-measure]: https://sidneyeileen.com/sewing-2/sewing/info/measure-corset
[lc-gap]: https://lucycorsetry.com/2017/05/12/corset-lacing-gap-how-wide-should-it-be/
[lc-gem]: https://lucycorsetry.com/2023/07/24/changes-to-the-gemini-corset-size-chart/
[tt]: https://timeless-trends.com/pages/how-to-use-hip-and-rib-springs
[dg]: https://www.darkgarden.com/personalized-fit.html
[tla-gap]: https://www.thelingerieaddict.com/2014/04/corset-talk-lacing-back-gap.html
[tla-vert]: https://www.thelingerieaddict.com/2015/02/corset-fit-2-bust-fit-vertical-measurements.html
[farth-busk]: https://www.farthingalescorsetmakingsupplies.com/blogs/tips-tricks/corset-busks-explained-how-to-choose-the-right-front-closure
[farth-1860]: https://farthingalescorsetmakingsupplies.com/blogs/tips-tricks/information-for-mantua-makers-corset-of-1860s-1870s
[mood]: https://blog.moodfabrics.com/?p=53107
[mood-bone]: https://www.moodfabrics.com/blog/?p=53107
[make1]: https://makezine.com/projects/crafting-a-corset
[make2]: https://makezine.com/article/craft/yarncraft/crafting_a_corset_part_2_assem
[deo]: https://deofsf.com/13-Corsets/09-Corsets-Week-Five.html
[val]: https://sewing-patterns.trueelena.org/historical_womenswear/underwear/single_layer_midbust_corset/index.html
[tcf]: https://www.scribd.com/document/840502824/TCF-Standard-Making
[cash]: https://blog.cashmerette.com/2022/07/how-to-adjust-the-wire-size-of-a-bra.html
[lily-trace]: https://lilypadesigns.squarespace.com/breast-root-trace
[hfyj]: https://hugsforyourjugs.blogspot.com/2022/08/are-you-overfitting-your-wires.html
[ch-wire]: https://clothhabit.com/bra-tips-fitting-an-underwire/
[ch-cut]: https://clothhabit.com/?p=4633
[bern]: https://blog.bernina.com/en/?p=31793
[ljv]: https://laurie-vanjonsson.squarespace.com/blog/2021/10/21/grading-a-triangle-bra
