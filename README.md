# Resize Studio

A browser app that resizes corset patterns, cups included, from body measurements. It keeps the outline smooth, keeps matching seams the same length, and fits the cup rim to the corset's cup bed exactly.

**Live app:** https://uadamo.github.io/resize-studio/

## Workflow

1. **Corset pattern**: create one piece for each pattern piece of one half, ordered from centre front to centre back.
   - Load a scan and enter its DPI, or calibrate it on a ruler in the scan. Then trace the outline with the pen tool, or import an SVG (each closed shape becomes a piece).
   - Check the four corners. They decide which edges are the seams.
   - Drag the reference lines into place: underbust, waist, upper hip and hip. A line that falls outside a piece gets a dashed *ghost* extension so the piece is resized in proportion.
   - Mark the cup line on the front pieces.
2. **Cup pattern**: trace the pieces of one cup with the rim at the bottom. Mark the rim, which is the edge sewn to the cup line. You can also label the seams between cup pieces so their lengths are checked.
3. **Measurements**: enter target circumferences, vertical lengths (measured at centre front), ease, seam weights, full bust/underbust, apex-to-apex and neck-to-apex.
4. **Result & export**: compare with the original, check the seam and cup report, and download a 1:1 tiled PDF (A4/Letter) or an SVG with the seam allowance you choose.

Projects are saved automatically in the browser (IndexedDB). You can also save them to and load them from `.resize.json` files.

## Method

- **Width distribution.** The change in each horizontal line is spread over the seams by weight. Centre front and centre back never change. Each seam's share is split between its two pieces so that the seam sections between reference lines stay equally long on both pieces (*seam truing*). A small iteration then hits slanted lines exactly.
- **Height.** The waist is fixed. Distances from the waist to the underbust, upper hip and hip are scaled by their factors, with monotone (PCHIP) interpolation in between.
- **No new peaks.** Each piece is warped by a single C¹ field: `x' = S(y)·x + T(y)`, `y' = Y(y)`. Every Bézier anchor is moved by the field and its handles by the field's Jacobian. Collinear handles stay collinear, so smooth points stay smooth, corners stay corners and straight segments stay straight. Long curves are subdivided first. Anchors are inserted where reference lines cross seams, so line lengths are exact.
- **Cups.** The size follows EN 13402: band = underbust rounded to 5 cm, and each 2 cm of bust − underbust is one cup size (A = 12–14 cm). UK and US sizes come from the standard conversion tables. Each breast is modelled as a spherical cap:
  - root (wire) width increases about 0.6 cm per sister-size step
  - projection is solved from the bust difference.

  The cup pattern is scaled along the rim and toward the apex by the model's ratios. Its rim is then fitted exactly to the cup bed. By default the cup size sets the rim length, and the corset's cup line is deepened or flattened to match, with its end points fixed so the seams are unaffected.

## Development

```bash
npm install
npm run dev      # local dev server
npm test         # engine tests (vitest)
npm run build    # production build in dist/
```

Built with React, TypeScript and Vite, plus [svgpath](https://github.com/fontello/svgpath), [jsPDF](https://github.com/parallax/jsPDF), [clipper-lib](https://sourceforge.net/projects/jsclipper/) (seam allowance offsetting) and [idb-keyval](https://github.com/jakearchibald/idb-keyval).

Code layout: `src/engine` holds the geometry, deformation, solver and sizing. `src/components` holds the UI, and `src/export` the PDF/SVG export.
