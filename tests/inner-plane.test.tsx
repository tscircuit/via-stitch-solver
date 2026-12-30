import { Circuit } from "@tscircuit/core"
import { expect, test } from "bun:test"
import { convertCircuitJsonToPcbSvg } from "circuit-to-svg"
import { ViaStitchSolver } from "lib/index"

async function stitchBoard() {
  const circuit = new Circuit()
  circuit.add(
    <board width={10} height={6} layers={4}>
      <net name="GND" isGroundNet />
      <net name="V3V3" isPowerNet />
      <copperpour connectsTo="net.GND" layer="top" />
      <copperpour
        connectsTo="net.V3V3"
        layer="inner1"
        outline={[
          { x: -5, y: -3 },
          { x: 0, y: -3 },
          { x: 0, y: 3 },
          { x: -5, y: 3 },
        ]}
      />
      <copperpour connectsTo="net.GND" layer="bottom" />
    </board>,
  )
  await circuit.renderUntilSettled()
  const circuitJson = circuit.getCircuitJson()
  const solver = new ViaStitchSolver({ circuitJson })
  solver.solve()
  expect(solver.solved).toBe(true)
  return { circuitJson, vias: solver.getOutput().pcbVias }
}

test("inner1 view of the half-width power plane and GND stitches", async () => {
  const { circuitJson, vias } = await stitchBoard()
  expect(vias.length).toBeGreaterThan(0)
  const svg = convertCircuitJsonToPcbSvg([...circuitJson, ...vias], {
    layer: "inner1",
  })
  await expect(svg).toMatchSvgSnapshot(import.meta.path)
})

test("through stitches clear V3V3 on inner1 and span all four layers", async () => {
  const { vias } = await stitchBoard()
  for (const via of vias) {
    expect(via.x - via.outer_diameter / 2).toBeGreaterThanOrEqual(0.2)
    expect(via.layers).toEqual(["top", "inner1", "inner2", "bottom"])
  }
})

test("a selected inner pair still clears a trace on inner4 of a six-layer board", async () => {
  const { circuitJson } = await stitchBoard()
  for (const element of circuitJson) {
    if (element.type === "pcb_board") element.num_layers = 6
    if (element.type === "pcb_copper_pour" && element.layer === "top") {
      element.layer = "inner2"
    }
  }
  circuitJson.push({
    type: "pcb_trace",
    pcb_trace_id: "sense",
    source_trace_id: "sense",
    route: [
      { route_type: "wire", layer: "inner4", x: 2, y: -3, width: 0.2 },
      { route_type: "wire", layer: "inner4", x: 2, y: 3, width: 0.2 },
    ],
  })
  const solver = new ViaStitchSolver({
    circuitJson,
    options: { layers: ["inner2", "bottom"] },
  })
  solver.solve()
  const { pcbVias } = solver.getOutput()
  expect(pcbVias.length).toBeGreaterThan(0)
  for (const via of pcbVias) {
    expect(via.layers).toEqual([
      "top",
      "inner1",
      "inner2",
      "inner3",
      "inner4",
      "bottom",
    ])
    expect(Math.abs(via.x - 2)).toBeGreaterThanOrEqual(0.6)
    expect(via.x).toBeGreaterThan(0)
  }
})
