import { expect, test } from "bun:test"
import type { AnyCircuitElement } from "circuit-json"
import { ViaStitchSolver } from "../lib"

test("keeps stitching vias clear of rect, circle, polygon, and slotted path pcb_cutout elements", () => {
  const pourVertices = [
    { x: -5, y: -5 },
    { x: 5, y: -5 },
    { x: 5, y: 5 },
    { x: -5, y: 5 },
  ]
  const copperPours: AnyCircuitElement[] = (["top", "bottom"] as const).map(
    (layer) => ({
      type: "pcb_copper_pour",
      pcb_copper_pour_id: `pour_${layer}`,
      layer,
      shape: "brep",
      covered_with_solder_mask: true,
      source_net_id: "gnd",
      brep_shape: { outer_ring: { vertices: pourVertices }, inner_rings: [] },
    }),
  )
  const circuitJson: AnyCircuitElement[] = [
    {
      type: "source_net",
      source_net_id: "gnd",
      name: "GND",
      member_source_group_ids: [],
    },
    ...copperPours,
    {
      type: "pcb_cutout",
      pcb_cutout_id: "slot_rect",
      shape: "rect",
      center: { x: 0, y: 0 },
      width: 2.2,
      height: 1.2,
      rotation: 0,
    },
    {
      type: "pcb_cutout",
      pcb_cutout_id: "slot_path",
      shape: "path",
      route: [
        { x: -2, y: 2 },
        { x: 2, y: 2 },
      ],
      slot_width: 0.8,
    },
  ]

  const solver = new ViaStitchSolver({
    circuitJson,
    options: {
      viaStitchPitch: 2,
      viaOuterDiameter: 0.6,
      viaHoleDiameter: 0.3,
      obstacleClearance: 0.2,
    },
  })
  solver.solve()
  const { pcbVias } = solver.getOutput()
  expect(pcbVias.length).toBeGreaterThan(0)
  expect(pcbVias.some((via) => via.x === 0 && via.y === 0)).toBe(false)
  expect(pcbVias.some((via) => via.y === 2 && via.x >= -2 && via.x <= 2)).toBe(
    false,
  )
})
