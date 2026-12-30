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

test("only traces on the stitching net allow a via at the crossing", async () => {
  const { circuitJson, vias } = await stitchBoard()
  const ground = vias[0]!.source_net_id
  const power = circuitJson.find(
    (e) => e.type === "source_net" && e.name === "V3V3",
  )
  if (power?.type !== "source_net") throw new Error("Missing V3V3 fixture net")

  const crossingSites = (connected_source_net_ids: string[]) => {
    const solver = new ViaStitchSolver({
      circuitJson: [
        ...circuitJson,
        {
          type: "source_trace",
          source_trace_id: "crossing",
          connected_source_port_ids: [],
          connected_source_net_ids,
        },
        {
          type: "pcb_trace",
          pcb_trace_id: "crossing",
          source_trace_id: "crossing",
          route: [
            { route_type: "wire", layer: "inner2", x: 2, y: -3, width: 0.2 },
            { route_type: "wire", layer: "inner2", x: 2, y: 3, width: 0.2 },
          ],
        },
      ],
    })
    solver.solve()
    expect(solver.solved).toBe(true)
    return solver.getOutput().pcbVias.filter((via) => via.x === 2)
  }

  const original = vias.filter((via) => via.x === 2)
  expect(original.length).toBeGreaterThan(0)
  expect(crossingSites([ground])).toEqual(original)
  expect(crossingSites([power.source_net_id])).toHaveLength(0)
  expect(crossingSites([])).toHaveLength(0)
  expect(crossingSites([ground, power.source_net_id])).toHaveLength(0)
})
