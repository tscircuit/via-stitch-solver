import { expect, test } from "bun:test"
import type { AnyCircuitElement } from "circuit-json"
import {
  doesViaIntersectStitchingObstacle,
  getStitchingObstacles,
} from "../lib/geometry/circuit-element-obstacles"

test("uses exact rounded pill, rounded-rect and oval geometry instead of sharp bounding boxes", () => {
  const layers = ["top", "bottom"] as const
  const elements: AnyCircuitElement[] = [
    {
      type: "pcb_smtpad",
      pcb_smtpad_id: "pill_pad",
      layer: "top",
      shape: "pill",
      x: 0,
      y: 0,
      width: 4,
      height: 2,
      radius: 1,
    },
    {
      type: "pcb_smtpad",
      pcb_smtpad_id: "rounded_rect",
      layer: "top",
      shape: "rect",
      x: 10,
      y: 0,
      width: 4,
      height: 2,
      corner_radius: 0.8,
    },
    {
      type: "pcb_plated_hole",
      pcb_plated_hole_id: "oval_ph",
      shape: "oval",
      layers: ["top", "bottom"],
      x: 20,
      y: 0,
      outer_width: 4,
      outer_height: 2,
      hole_width: 2,
      hole_height: 1,
      ccw_rotation: 0,
    },
    {
      type: "pcb_hole",
      pcb_hole_id: "oval_hole",
      hole_shape: "oval",
      x: 30,
      y: 0,
      hole_width: 4,
      hole_height: 2,
    },
    {
      type: "pcb_smtpad",
      pcb_smtpad_id: "rot_pill",
      layer: "top",
      shape: "rotated_pill",
      x: 40,
      y: 0,
      width: 4,
      height: 2,
      radius: 1,
      ccw_rotation: 90,
    },
  ]

  const obstacles = getStitchingObstacles(elements, layers)

  // Pill centered at (0, 0), w=4, h=2, r=1: semicircle centered at (1, 0).
  // Corner (1.9, 0.9) is distance sqrt(0.9^2 + 0.9^2) - 1 = 0.2728 mm outside the pill,
  // so a 0.2 mm radius via clears the rounded end even though it sits inside the sharp rect.
  expect(
    doesViaIntersectStitchingObstacle({
      center: { x: 1.9, y: 0.9 },
      radius: 0.2,
      obstacles,
    }),
  ).toBe(false)
  // A 0.3 mm radius via intersects the curved pill edge.
  expect(
    doesViaIntersectStitchingObstacle({
      center: { x: 1.9, y: 0.9 },
      radius: 0.3,
      obstacles,
    }),
  ).toBe(true)

  // Rounded rect at (10, 0), w=4, h=2, corner_radius=0.8:
  // arc center is (11.2, 0.2), so point (11.9, 0.9) is distance 0.1899 mm outside.
  expect(
    doesViaIntersectStitchingObstacle({
      center: { x: 11.9, y: 0.9 },
      radius: 0.15,
      obstacles,
    }),
  ).toBe(false)
  expect(
    doesViaIntersectStitchingObstacle({
      center: { x: 11.9, y: 0.9 },
      radius: 0.25,
      obstacles,
    }),
  ).toBe(true)

  // Oval plated hole at (20, 0), rx=2, ry=1:
  // point (21.9, 0.9) lies strictly outside the ellipse (1.9^2/4 + 0.9^2/1 = 1.7125 > 1).
  expect(
    doesViaIntersectStitchingObstacle({
      center: { x: 21.9, y: 0.9 },
      radius: 0.1,
      obstacles,
    }),
  ).toBe(false)
  expect(
    doesViaIntersectStitchingObstacle({
      center: { x: 21.5, y: 0.5 },
      radius: 0.1,
      obstacles,
    }),
  ).toBe(true)

  // Oval board hole at (30, 0), rx=2, ry=1.
  expect(
    doesViaIntersectStitchingObstacle({
      center: { x: 31.9, y: 0.9 },
      radius: 0.1,
      obstacles,
    }),
  ).toBe(false)
  expect(
    doesViaIntersectStitchingObstacle({
      center: { x: 31.0, y: 0.8 },
      radius: 0.1,
      obstacles,
    }),
  ).toBe(true)

  // 90-degree rotated pill at (40, 0): extends vertically to y=±2, horizontally to x=±1.
  expect(
    doesViaIntersectStitchingObstacle({
      center: { x: 40.9, y: 1.9 },
      radius: 0.2,
      obstacles,
    }),
  ).toBe(false)
  expect(
    doesViaIntersectStitchingObstacle({
      center: { x: 40.9, y: 1.9 },
      radius: 0.3,
      obstacles,
    }),
  ).toBe(true)
})

test("omitted runtime rotations default to 0 instead of producing NaN and disabling blocking", () => {
  const layers = ["top", "bottom"] as const
  const elements = [
    {
      type: "pcb_plated_hole",
      pcb_plated_hole_id: "oval_no_rot",
      shape: "oval",
      layers: ["top", "bottom"],
      x: 0,
      y: 0,
      outer_width: 4,
      outer_height: 2,
      hole_width: 2,
      hole_height: 1,
    },
    {
      type: "pcb_plated_hole",
      pcb_plated_hole_id: "pill_no_rot",
      shape: "pill",
      layers: ["top", "bottom"],
      x: 10,
      y: 0,
      outer_width: 4,
      outer_height: 2,
      hole_width: 2,
      hole_height: 1,
    },
    {
      type: "pcb_component",
      pcb_component_id: "comp_no_rot",
      source_component_id: "src_1",
      center: { x: 20, y: 0 },
      layer: "top",
      width: 4,
      height: 2,
      obstructs_within_bounds: true,
    },
  ] as unknown as AnyCircuitElement[]

  const obstacles = getStitchingObstacles(elements, layers)

  expect(
    doesViaIntersectStitchingObstacle({
      center: { x: 0, y: 0 },
      radius: 0.2,
      obstacles,
    }),
  ).toBe(true)
  expect(
    doesViaIntersectStitchingObstacle({
      center: { x: 10, y: 0 },
      radius: 0.2,
      obstacles,
    }),
  ).toBe(true)
  expect(
    doesViaIntersectStitchingObstacle({
      center: { x: 20, y: 0 },
      radius: 0.2,
      obstacles,
    }),
  ).toBe(true)
})

test("blocks vias near offset drills on rect-pad and polygon-pad plated holes", () => {
  const layers = ["top", "bottom"] as const
  const elements: AnyCircuitElement[] = [
    {
      type: "pcb_plated_hole",
      pcb_plated_hole_id: "offset_circle_rect",
      shape: "circular_hole_with_rect_pad",
      hole_shape: "circle",
      pad_shape: "rect",
      layers: ["top", "bottom"],
      x: 0,
      y: 0,
      hole_diameter: 2,
      rect_pad_width: 2,
      rect_pad_height: 2,
      hole_offset_x: 3,
      hole_offset_y: 0,
    },
    {
      type: "pcb_plated_hole",
      pcb_plated_hole_id: "offset_rot_pill_rect",
      shape: "rotated_pill_hole_with_rect_pad",
      hole_shape: "rotated_pill",
      pad_shape: "rect",
      layers: ["top", "bottom"],
      x: 10,
      y: 0,
      hole_width: 3,
      hole_height: 1,
      hole_ccw_rotation: 90,
      rect_pad_width: 2,
      rect_pad_height: 2,
      rect_ccw_rotation: 0,
      hole_offset_x: 0,
      hole_offset_y: 3,
    },
    {
      type: "pcb_plated_hole",
      pcb_plated_hole_id: "offset_poly",
      shape: "hole_with_polygon_pad",
      hole_shape: "circle",
      hole_diameter: 1.6,
      layers: ["top", "bottom"],
      x: 20,
      y: 0,
      pad_outline: [
        { x: -1, y: -1 },
        { x: 1, y: -1 },
        { x: 1, y: 1 },
        { x: -1, y: 1 },
      ],
      hole_offset_x: 3,
      hole_offset_y: 0,
    },
  ]

  const obstacles = getStitchingObstacles(elements, layers)

  // Offset circular drill centered at (3, 0) outside the rect pad at (0, 0).
  expect(
    doesViaIntersectStitchingObstacle({
      center: { x: 3.5, y: 0 },
      radius: 0.2,
      obstacles,
    }),
  ).toBe(true)
  expect(
    doesViaIntersectStitchingObstacle({
      center: { x: 5, y: 0 },
      radius: 0.2,
      obstacles,
    }),
  ).toBe(false)

  // Offset 90-deg rotated pill drill centered at (10, 3), extending to y=4.5.
  expect(
    doesViaIntersectStitchingObstacle({
      center: { x: 10, y: 4.3 },
      radius: 0.2,
      obstacles,
    }),
  ).toBe(true)
  expect(
    doesViaIntersectStitchingObstacle({
      center: { x: 11.4, y: 3 },
      radius: 0.2,
      obstacles,
    }),
  ).toBe(false)

  // Offset circular drill on polygon pad centered at (23, 0).
  expect(
    doesViaIntersectStitchingObstacle({
      center: { x: 23.4, y: 0 },
      radius: 0.2,
      obstacles,
    }),
  ).toBe(true)
})
