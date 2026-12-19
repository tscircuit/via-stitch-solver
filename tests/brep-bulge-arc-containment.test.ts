import { expect, test } from "bun:test"
import type { AnyCircuitElement, BRepShape } from "circuit-json"
import { ViaStitchSolver } from "../lib"

const makeCircularRing = (radius: number, bulge: number) => ({
  vertices: [
    { x: -radius, y: 0, bulge },
    { x: radius, y: 0, bulge },
  ],
})

const makePourCircuit = (shape: BRepShape): AnyCircuitElement[] => [
  {
    type: "source_net",
    source_net_id: "net_gnd",
    name: "GND",
    member_source_group_ids: [],
    is_ground: true,
  },
  {
    type: "pcb_copper_pour",
    pcb_copper_pour_id: "pour_top",
    layer: "top",
    shape: "brep",
    covered_with_solder_mask: false,
    source_net_id: "net_gnd",
    brep_shape: shape,
  },
  {
    type: "pcb_copper_pour",
    pcb_copper_pour_id: "pour_bottom",
    layer: "bottom",
    shape: "brep",
    covered_with_solder_mask: false,
    source_net_id: "net_gnd",
    brep_shape: shape,
  },
]

test("stitches inside a circular BRep copper pour represented with two bulged vertices", () => {
  const pourRadius = 4
  const solver = new ViaStitchSolver({
    circuitJson: makePourCircuit({
      outer_ring: makeCircularRing(pourRadius, -1),
      inner_rings: [],
    }),
    options: {
      viaStitchPitch: 1.5,
      viaHoleDiameter: 0.3,
      viaOuterDiameter: 0.6,
      pourEdgeClearance: 0.2,
    },
  })
  solver.solve()
  const vias = solver.getOutput().pcbVias

  expect(vias.length).toBeGreaterThan(0)
  // Must include vias off the y = 0 chord (proving full circular bounds & containment).
  expect(vias.some((via) => Math.abs(via.y) >= 1.5 - 1e-6)).toBe(true)
  // Every via plus its pourEdgeClearance must stay inside the 4 mm radius circle.
  const maxCenterRadius = pourRadius - (0.3 + 0.2)
  for (const via of vias) {
    expect(Math.hypot(via.x, via.y)).toBeLessThanOrEqual(maxCenterRadius + 1e-3)
  }
})

test("keeps stitching vias clear of a circular BRep inner_ring cutout represented with bulged vertices", () => {
  const holeRadius = 2
  const solver = new ViaStitchSolver({
    circuitJson: makePourCircuit({
      outer_ring: {
        vertices: [
          { x: -5, y: -5 },
          { x: -5, y: 5 },
          { x: 5, y: 5 },
          { x: 5, y: -5 },
        ],
      },
      inner_rings: [makeCircularRing(holeRadius, 1)],
    }),
    options: {
      viaStitchPitch: 1,
      viaHoleDiameter: 0.3,
      viaOuterDiameter: 0.6,
      pourEdgeClearance: 0.2,
    },
  })
  solver.solve()
  const vias = solver.getOutput().pcbVias

  expect(vias.length).toBeGreaterThan(0)
  const minCenterRadius = holeRadius + 0.3 + 0.2
  for (const via of vias) {
    expect(Math.hypot(via.x, via.y)).toBeGreaterThanOrEqual(
      minCenterRadius - 1e-2,
    )
  }
})
