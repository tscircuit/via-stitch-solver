import { expect, test } from "bun:test"
import {
  pcb_board,
  pcb_copper_pour,
  pcb_trace,
  source_trace,
} from "circuit-json"
import { ViaStitchSolver } from "../lib"

const points = [
  { x: -4, y: -4 },
  { x: 4, y: -4 },
  { x: 4, y: 4 },
  { x: -4, y: 4 },
]
const board = pcb_board.parse({
  type: "pcb_board",
  pcb_board_id: "board",
  width: 10,
  height: 10,
  center: { x: 0, y: 0 },
  num_layers: 4,
  thickness: 1.6,
})
const pours = ["top", "bottom"].map((layer) =>
  pcb_copper_pour.parse({
    type: "pcb_copper_pour",
    pcb_copper_pour_id: layer,
    shape: "brep",
    layer,
    source_net_id: "GND",
    brep_shape: { outer_ring: { vertices: points }, inner_rings: [] },
  }),
)
const signal = source_trace.parse({
  type: "source_trace",
  source_trace_id: "signal",
  connected_source_port_ids: [],
  connected_source_net_ids: ["VCC"],
})
const wire = (x: number, layer: string) => ({
  route_type: "wire",
  layer,
  x,
  y: 0,
  width: 0.2,
})
const via = {
  route_type: "via",
  x: 3,
  y: 0,
  from_layer: "top",
  to_layer: "bottom",
  outer_diameter: 0.6,
  hole_diameter: 0.3,
}
for (const { name, route } of [
  {
    name: "explicit wire contact",
    route: [
      wire(-3, "top"),
      wire(3, "top"),
      via,
      wire(3, "bottom"),
      wire(3.5, "bottom"),
    ],
  },
  {
    name: "wire to via",
    route: [wire(-3, "top"), via, wire(3, "bottom"), wire(3.5, "bottom")],
  },
  {
    name: "via to wire",
    route: [wire(3.5, "top"), wire(3, "top"), via, wire(-3, "bottom")],
  },
]) {
  test(`stitches clear a VCC segment with ${name}`, () => {
    const trace = pcb_trace.parse({
      type: "pcb_trace",
      pcb_trace_id: "track",
      source_trace_id: "signal",
      route,
    })
    const solver = new ViaStitchSolver({
      circuitJson: [board, ...pours, signal, trace],
    })
    solver.solve()
    expect(solver.solved).toBe(true)
    const { pcbVias } = solver.getOutput()
    expect(pcbVias.length).toBeGreaterThan(0)
    expect(
      pcbVias.filter((v) => v.y === 0 && Math.abs(v.x) <= 3).map((v) => v.x),
    ).toEqual([])
  })
}

test("a wire between two vias keeps its width on the inner layer", () => {
  const trace = pcb_trace.parse({
    type: "pcb_trace",
    pcb_trace_id: "inner-track",
    source_trace_id: "signal",
    route: [
      { ...via, x: -3, to_layer: "inner1" },
      { ...wire(0, "inner1"), width: 1.2 },
      { ...via, from_layer: "inner1" },
    ],
  })
  const solver = new ViaStitchSolver({
    circuitJson: [board, ...pours, signal, trace],
  })
  solver.solve()
  const { pcbVias } = solver.getOutput()
  // A 0.6 mm half-width plus 0.3 mm via radius and 0.2 mm clearance excludes y = 1.
  for (const x of [-2, 2]) {
    expect(pcbVias.some((v) => v.x === x && v.y === 1)).toBe(false)
    expect(pcbVias.some((v) => v.x === x && v.y === 2)).toBe(true)
  }
})
