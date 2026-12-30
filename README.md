# @tscircuit/via-stitch-solver

Adds standard via stitching between pairs of same-net BRep copper pours on a PCB.

The solver does not create or reshape copper pours. It:

1. Finds BRep copper pours connected to the same source net on both requested
   layers.
2. Builds a deterministic via grid over their shared bounds.
3. Keeps a candidate only when the complete via annulus and requested edge
   clearance fit inside copper on both layers.
4. Checks each traversed layer for foreign copper pours (BRep, rectangular,
   or polygonal), traces, component bounds, pads, holes and other vias. A wire
   can share copper if its source trace identifies exactly one matching net.
5. Emits `pcb_via` elements connected to the stitched net.

This is the usual copper-pour stitching operation used for top and bottom GND
planes. The pours can cover the board or use fixed convex/concave polygon
outlines; vias are emitted only inside their actual overlapping copper. It also
works for any other net that already has overlapping pours.

## Install

```bash
bun add @tscircuit/via-stitch-solver
```

## Usage

```ts
import { ViaStitchSolver } from "@tscircuit/via-stitch-solver"

const solver = new ViaStitchSolver({
  circuitJson,
  options: {
    layers: ["top", "bottom"],
    viaStitchPitch: 1,
    viaHoleDiameter: 0.3,
    viaOuterDiameter: 0.6,
    pourEdgeClearance: 0.2,
    obstacleClearance: 0.2,
  },
})

solver.solve()
const { pcbVias } = solver.getOutput()
const stitchedCircuitJson = [...circuitJson, ...pcbVias]
```

Pass one board's Circuit JSON per solve. Include its `pcb_board` so the
solver can derive the through-via span from `num_layers`. By default it
considers all same-net pairs on that board. The optional `layers` pair
restricts which pours are stitched while the drill still crosses every layer.
Mixed layer counts in a single solve raise an error. Without a board record,
the solver uses the selected pair or defaults to top and bottom.

By default the grid is aligned to board-world `(0, 0)`. Set `gridOrigin` when a
different grid alignment is needed. Generated vias are tented by default.

`viaStitchPitch` is the positive, finite centre-to-centre grid spacing in
millimetres, matching the parsed board prop in core. It defaults to `1` when
omitted. Unit strings such as `"1mm"` should be parsed by the caller before
passing the numeric value to the solver. `viaStitchPitch` is the only supported
pitch option.
