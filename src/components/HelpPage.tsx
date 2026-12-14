export function HelpPage() {
  return (
    <div className="help-page">
      <section className="card">
        <h2>How Resize Studio works</h2>
        <ol>
          <li>
            <b>Corset pattern.</b> Add one piece per pattern piece for one half of the corset, ordered from centre front to centre back.
            Load the scan (enter the scanner DPI, or use <i>Calibrate</i> on a ruler in the scan), then trace the seam line with the pen
            tool, or import an SVG traced elsewhere. Orient each piece with the top up and the centre-front side on the left. Check the
            four corners (TL/TR/BL/BR) — they decide which edges are seams. Drag the coloured reference lines (underbust, waist, upper
            hip, hip) to their place. If a piece does not reach a line, put the line where it belongs: the piece is extended as a dashed
            <i> ghost</i> so it is resized in proportion. Mark the cup line (where the cup is sewn) on the front pieces.
            Under the piece name, set the grainline (an angle from vertical, or along the left edge). The centre front piece can be
            marked <i>Cut on the fold</i>: it is then cut as one piece with no seam allowance on the fold.
            Under <b>Seams</b>, compare each edge with the neighbouring piece's edge (shown mirrored, orange dashed). <i>Match &amp;
            lock</i> makes the two edges mirror images of each other (their average shape, or one piece's shape). They are then
            equally long and every line meets at the same point. A locked seam stays that way: reshaping one edge reshapes the
            other, and both are resized together.
          </li>
          <li>
            <b>Cup pattern.</b> Add the pieces of one cup with the rim at the bottom. Mark the rim on each piece (the edges that are sewn
            to the cup line). If the rim on a piece is made of separate edges, use "Add edge as part of rim" for each extra edge. All
            rim edges of all pieces together should be as long as the corset's cup line. Under <b>Common lines</b>, name the edges that are sewn together, using the same name on
            every piece. A line can have several edges on one side. For example, "middle seam" can be the top edges of the two
            lower pieces and the bottom edge of the upper piece, and "side seam" the edge between the two lower pieces. The two
            sides of each line must be the same length (this is checked), and the 3D view joins the pieces along them. Every
            cup piece must be traced the same way up (right side of the fabric facing you, as on the pattern sheet, not mirrored).
            Which ends of the edges meet then follows from the shapes, as in garment software: two pieces sewn together lie on
            opposite sides of their seam (a seam that would put them on the same side is "twisted"), and all cup pieces lie on
            the same side of the rim, opposite the corset. So the direction an edge is marked in (dot → arrow, ⇄) doesn't matter.
            On a line with several edges on one side, those edges follow one another into one line (the middle points meet).
            The rims follow one another into one rim, sewn to the corset cup line starting at centre front. "How the cup goes together" shows the result.
          </li>
          <li>
            <b>Measurements.</b> Enter the measurements you want, plus ease (negative for reduction). The pattern's own lengths are
            shown next to them. Under <b>Centre back eyelets</b> you can add lacing eyelets to the last piece: give the number (or the
            spacing), the hole size, the rim width and the distance from the centre back edge. The eyelets are always evenly spaced;
            the leftover length goes to the top and bottom ends. A <b>lacing gap</b> makes the corset that much smaller than the body
            so the back stays open (5 cm is common; the gap can differ per line). The pattern target is body + ease − gap.
          </li>
          <li>
            <b>Result.</b> Compare with the original, check the seam table and warnings, and download a full-size PDF with the
            seam allowance you choose. Pieces are packed onto as few pages as possible and kept whole, turned if that helps. Only a
            piece too large for one page at any angle is split into parts. Each part ends at a numbered blue join line, and one of
            the two parts carries a grey 1 cm overlap strip. Cut the other part along its join line and lay it on the strip so the
            join lines and tick marks meet. The seam allowance can be set separately for the top and bottom edges (0 when they are
            bound) and for centre back. Notches mark where every reference line crosses a seam, so the pieces line up when sewing.
            Grainlines, <i>place on fold</i> brackets and an optional modesty panel (as wide as the lacing gap + 8 cm) are included.
          </li>
          <li>
            <b>3D view.</b> The resized pieces sewn together, as an approximate model: at every height the pieces are laid side by
            side around an oval body, keeping their widths and lengths. Both halves are shown with the lacing gap and laces. The
            breast's root follows the cup line but reaches down to the underbust line, where the breast meets the chest (below
            the cup line the corset front lies over it); it holds the average measured volume for the bra size (about 225 ml for 75A, 425 ml for 75B,
            700 ml for 75C, 950 ml for 75D; each band step adds half a cup step), in a teardrop shape: full and round below the nipple,
            a straight slope above it. Its projection is whatever that volume needs over its root. The cup pieces are sewn together along their
            common lines with the rim on the cup line, then the cup settles like foam-lined fabric with firm seams, filled out from inside: each piece
            keeps its pattern size and resists bending, like a foam-lined cup, so it takes the shape its pieces make. A round cup stays round; a
            pointed (bullet) cup comes to a point and may stand above the breast. <i>Breast</i> on: the breast holds the cup out
            while it takes shape, as a guide, not a mould; the fabric then settles at its own size, so a cup that is too small
            for the breast shows the breast through it. Off: the cup stands on its own. <i>Cup rim</i>: the cup line is a path the rim is laid along at its own length, never stretched or squeezed to fit. <i>Anchored at CF</i> starts the rim at the centre front end, so a longer rim runs on past the side end along the same line; <i>anchored at side</i> ends it at the side end, the extra running on past the centre front. A shorter rim leaves the other end of the cup line bare. <i>Resized / Original pattern</i> switches between the resized corset and the pattern as drawn (with the breast
            for the pattern's own cup size), so you can compare them. The girth at each line is shown below the model. Drag to turn, scroll to zoom; point at a cup piece, seam or line to see its name. Use it to check
            proportions, not fit.
          </li>
        </ol>
      </section>
      <section className="card">
        <h3>The resizing method</h3>
        <ul>
          <li>
            <b>Width.</b> For each horizontal line, the difference between target and pattern is spread over the seams (never at centre
            front or centre back), using the seam weights. Each seam's share is split between its two pieces so that their seam
            sections between reference lines stay the same length.
          </li>
          <li>
            <b>Height.</b> The waist stays in place. Waist → underbust moves only the cup: the cup line and the underbust line move
            toward or away from the waist, seams ending on the cup line stretch to meet it, and the rest of each piece keeps its
            height above the waist. Below the waist everything (upper hip, hip, bottom edge) is scaled by the waist → upper hip
            factor.
          </li>
          <li>
            <b>Smoothness.</b> Each piece is warped by one smooth (C¹) field built through the reference lines. Bézier points and their
            handles are carried through the field together, so smooth points stay smooth and corners stay corners: no new peaks.
            Straight edges stay straight between points. A straight seam that crosses a reference line can only bend there (or curve
            gently if you enable that option), and is reported.
          </li>
          <li>
            <b>Cup.</b> The bra size comes from full bust and underbust (EN 13402: band = underbust rounded to 5 cm; 2 cm bust difference
            per cup, A = 12–14 cm). The breast is modelled as a spherical cap: root (wire) width grows ~0.6 cm per sister size step, and
            the projection follows from the bust difference. The cup pattern is scaled along the rim and toward the apex by the
            model's ratios. The corset's cup line is not reshaped to fit the cup: its depth comes from waist → underbust. Along the
            rim, the cup is then fitted exactly to the cup line, whatever the shape or the number of cup pieces. Turn on the
            true-size cup overlay to compare it with the cup scaled by bra size alone.
          </li>
        </ul>
      </section>
      <section className="card">
        <h3>Shortcuts</h3>
        <p>
          <kbd>V</kbd> select · <kbd>P</kbd> pen · <kbd>M</kbd> measure · <kbd>H</kbd>/<kbd>space</kbd> pan · scroll to zoom · <kbd>S</kbd>{' '}
          toggle smooth · <kbd>Del</kbd> delete point · <kbd>Ctrl+Z</kbd>/<kbd>Ctrl+Y</kbd> undo/redo
        </p>
        <p className="muted">Projects are saved automatically in this browser. Use “Save file” to keep a copy or move it to another computer.</p>
      </section>
    </div>
  );
}
