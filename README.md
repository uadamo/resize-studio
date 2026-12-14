# Resize Studio

A browser app that resizes corset patterns, cups included, from body measurements. It keeps the outline smooth, keeps matching seams the same length, and fits the cup rim to the corset's cup bed exactly.

**Live app:** https://uadamo.github.io/resize-studio/

## Workflow

1. **Corset pattern**: create one piece for each pattern piece of one half, ordered from centre front to centre back.
   - Load a scan and enter its DPI, or calibrate it on a ruler in the scan. Then trace the outline with the pen tool, or import an SVG (each closed shape becomes a piece).
   - Check the four corners. They decide which edges are the seams.
   - Drag the reference lines into place: underbust, waist, upper hip and hip. A line that falls outside a piece gets a dashed *ghost* extension so the piece is resized in proportion.
   - Mark the cup line on the front pieces.
   - Set the grainline for each piece. The centre front piece can be cut on the fold.
2. **Cup pattern**: trace the pieces of one cup with the rim at the bottom. Mark the rim, which is the edge sewn to the cup line. Name the *common lines*, the edges that are sewn together, with the same name on every piece. Examples: a "side seam" between the two lower pieces, and a "middle seam" made of the lower pieces' top edges and the upper piece's bottom edge. Trace every piece the same way up (as on the pattern sheet, not mirrored): which ends of the edges meet then follows from the shapes, because pieces sewn together lie on opposite sides of their seam and all cup pieces lie on the same side of the rim, so the direction an edge is marked in doesn't matter. Several edges on one side follow one another into one line. The rims follow one another into one rim sewn to the corset cup line from centre front. The two sides of each line are checked for equal length, and the 3D view joins the pieces along them. You can also label the seams between cup pieces so their lengths are checked.
3. **Measurements**: enter target circumferences, vertical lengths (measured at centre front), ease, seam weights, full bust/underbust, apex-to-apex and neck-to-apex. Add a lacing gap (overall or per line) and centre back eyelets. In the live preview, *Edit curves* lets you reshape the resized edges by hand. On the cups you can also drag points; the rim and its points stay fixed.
4. **Result & export**: compare with the original, check the seam and cup report, and download a full-size PDF (A4/Letter, pieces packed onto as few pages as possible) or an SVG.
   - Seam allowance can differ for seams, top/bottom edges and centre back.
   - Notches at every reference-line crossing, grainlines, fold brackets and an optional modesty panel are included.
5. **3D view**: the resized pieces wrapped around an oval body form, with both halves, lacing, reference lines and the cup. The cup pieces are sewn along their common lines with the rim on the cup line, then the cup settles like foam-lined fabric with firm seams, filled out from inside, taking the shape its pieces make (a pointed, bullet cup comes to a point). A *Breast* switch shows a modelled breast that holds the average measured volume for the bra size in a teardrop shape (see Method); it fills the cup out wherever it reaches, so the cup never caves in there (a cup too small for the breast is stretched over it). Switched off, the cup stands on its own. The cup line is a path the cup rim is laid along at its own length, never stretched or squeezed: *anchored at CF* starts the rim at the centre front end of the cup line, so any extra runs on past the side end along the same line; *anchored at side* ends it at the side end, any extra running on past the centre front (a shorter rim leaves that end bare). A switch shows the original pattern as drawn instead, for comparison. Pointing at a piece or line (cup pieces, centre seam, middle seam, cup line, reference lines) shows its name. It shows proportions only, not fit.

Projects are saved automatically in the browser (IndexedDB). You can also save them to and load them from `.resize.json` files.

## Method

- **Width distribution.** The change in each horizontal line is spread over the seams by weight. Centre front and centre back never change. Each seam's share is split between its two pieces so that the seam sections between reference lines stay equally long on both pieces (*seam truing*). A small iteration then hits slanted lines exactly.
- **Height.** The waist is fixed. Distances from the waist to the underbust, upper hip and hip are scaled by their factors, with monotone (PCHIP) interpolation in between.
- **No new peaks.** Each piece is warped by a single C¹ field: `x' = S(y)·x + T(y)`, `y' = Y(y)`. Every Bézier anchor is moved by the field and its handles by the field's Jacobian. Collinear handles stay collinear, so smooth points stay smooth, corners stay corners and straight segments stay straight. Long curves are subdivided first. Anchors are inserted where reference lines cross seams, so line lengths are exact.
- **Cups.** The size follows EN 13402: band = underbust rounded to 5 cm, and each 2 cm of bust − underbust is one cup size (A = 12–14 cm). UK and US sizes come from the standard conversion tables. Each breast is modelled as a spherical cap:
  - root (wire) width increases about 0.6 cm per sister-size step
  - projection is solved from the bust difference.

  For the 3D view the breast instead holds the average measured volume for the size: medians of about 225 ml (A), 425 ml (B), 700 ml (C) and 950 ml (D or larger) per breast from a Lund University study of bra size and breast volume (taken as band 75; one band step counts as half a cup step). This agrees with 3D-scan data (median ≈ 515 ml). Its root follows the cup line but reaches down to the underbust line, where the breast meets the chest (where the cup line is higher, the corset front lies over the breast below it). It is shaped as a teardrop over that root: full below the nipple (which sits ~45 % up the root) and a straight slope above it.

  The cup pattern is scaled along the rim and toward the apex by the model's ratios. Its rim is then fitted exactly to the corset's cup line, whose depth is set by waist → underbust (its two outer ends stay fixed). The cup scaled by bra size alone can be shown as an overlay for comparison.

## Development

```bash
npm install
npm run dev      # local dev server
npm test         # engine tests (vitest)
npm run build    # production build in dist/
```

Built with React, TypeScript and Vite, plus [svgpath](https://github.com/fontello/svgpath), [jsPDF](https://github.com/parallax/jsPDF), [clipper-lib](https://sourceforge.net/projects/jsclipper/) (seam allowance offsetting) and [idb-keyval](https://github.com/jakearchibald/idb-keyval).

Code layout: `src/engine` holds the geometry, deformation, solver and sizing. `src/components` holds the UI, and `src/export` the PDF/SVG export.
