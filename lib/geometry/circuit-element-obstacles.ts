import type {
  AnyCircuitElement,
  LayerRef,
  PcbComponent,
  PcbHole,
  PcbPlatedHole,
  PcbSmtPad,
  Point,
} from "circuit-json"

interface CircleObstacle {
  kind: "circle"
  center: Point
  radius: number
}

interface RectObstacle {
  kind: "rect"
  center: Point
  width: number
  height: number
  cornerRadius: number
  ccwRotation: number
}

interface OvalObstacle {
  kind: "oval"
  center: Point
  rx: number
  ry: number
  ccwRotation: number
}

interface PolygonObstacle {
  kind: "polygon"
  points: Point[]
}

type StitchingObstacle =
  CircleObstacle | RectObstacle | OvalObstacle | PolygonObstacle

const layerMatches = (layer: LayerRef, layers: readonly [LayerRef, LayerRef]) =>
  layers.some((candidateLayer) => String(candidateLayer) === String(layer))

const clampCornerRadius = (
  cornerRadius: number,
  width: number,
  height: number,
) => Math.min(Math.max(cornerRadius, 0), Math.min(width, height) / 2)

const toLocalCoords = (
  point: Point,
  center: Point,
  ccwRotationDegrees: number,
) => {
  const rotationRadians = (-ccwRotationDegrees * Math.PI) / 180
  const deltaX = point.x - center.x
  const deltaY = point.y - center.y
  return {
    x: deltaX * Math.cos(rotationRadians) - deltaY * Math.sin(rotationRadians),
    y: deltaX * Math.sin(rotationRadians) + deltaY * Math.cos(rotationRadians),
  }
}

const getPointToEllipseDistance = (
  localX: number,
  localY: number,
  rx: number,
  ry: number,
) => {
  if (rx <= 0 || ry <= 0) {
    const outsideX = Math.max(Math.abs(localX) - Math.max(rx, 0), 0)
    const outsideY = Math.max(Math.abs(localY) - Math.max(ry, 0), 0)
    return Math.hypot(outsideX, outsideY)
  }
  if (Math.abs(rx - ry) <= 1e-12) {
    return Math.max(0, Math.hypot(localX, localY) - rx)
  }

  const px = Math.abs(localX)
  const py = Math.abs(localY)
  if ((px / rx) ** 2 + (py / ry) ** 2 <= 1) return 0

  const rx2 = rx * rx
  const ry2 = ry * ry
  let low = 0
  let high = Math.max(rx * px, ry * py) * 2 + Math.max(rx2, ry2)

  for (let iteration = 0; iteration < 100; iteration++) {
    const mid = (low + high) / 2
    const termX = (rx * px) / (mid + rx2)
    const termY = (ry * py) / (mid + ry2)
    if (termX * termX + termY * termY - 1 > 0) {
      low = mid
    } else {
      high = mid
    }
  }

  const t = (low + high) / 2
  const closestX = (rx2 * px) / (t + rx2)
  const closestY = (ry2 * py) / (t + ry2)
  return Math.hypot(px - closestX, py - closestY)
}

const componentToObstacle = (
  component: PcbComponent,
): StitchingObstacle | undefined => {
  if (component.do_not_place || !component.obstructs_within_bounds) {
    return undefined
  }
  return {
    kind: "rect",
    center: component.center,
    width: component.width,
    height: component.height,
    cornerRadius: 0,
    ccwRotation: component.rotation ?? 0,
  }
}

const smtPadToObstacle = (smtPad: PcbSmtPad): StitchingObstacle => {
  if (smtPad.shape === "circle") {
    return {
      kind: "circle",
      center: { x: smtPad.x, y: smtPad.y },
      radius: smtPad.radius,
    }
  }
  if (smtPad.shape === "polygon") {
    return { kind: "polygon", points: smtPad.points }
  }
  const isPill = smtPad.shape === "pill" || smtPad.shape === "rotated_pill"
  const rawCornerRadius = isPill
    ? Math.min(smtPad.width, smtPad.height) / 2
    : (smtPad.corner_radius ?? smtPad.rect_border_radius ?? 0)
  return {
    kind: "rect",
    center: { x: smtPad.x, y: smtPad.y },
    width: smtPad.width,
    height: smtPad.height,
    cornerRadius: clampCornerRadius(
      rawCornerRadius,
      smtPad.width,
      smtPad.height,
    ),
    ccwRotation:
      smtPad.shape === "rotated_rect" || smtPad.shape === "rotated_pill"
        ? (smtPad.ccw_rotation ?? 0)
        : 0,
  }
}

const createHoleObstacle = ({
  center,
  shape,
  holeDiameter,
  holeWidth,
  holeHeight,
  ccwRotation,
}: {
  center: Point
  shape: "circle" | "oval" | "pill" | "rotated_pill"
  holeDiameter?: number
  holeWidth?: number
  holeHeight?: number
  ccwRotation: number
}): StitchingObstacle | undefined => {
  if (shape === "circle") {
    if (holeDiameter === undefined) return undefined
    return {
      kind: "circle",
      center,
      radius: holeDiameter / 2,
    }
  }
  if (holeWidth === undefined || holeHeight === undefined) return undefined
  if (shape === "oval") {
    return {
      kind: "oval",
      center,
      rx: holeWidth / 2,
      ry: holeHeight / 2,
      ccwRotation,
    }
  }
  return {
    kind: "rect",
    center,
    width: holeWidth,
    height: holeHeight,
    cornerRadius: Math.min(holeWidth, holeHeight) / 2,
    ccwRotation,
  }
}

const platedHoleToObstacles = (
  platedHole: PcbPlatedHole,
): StitchingObstacle[] => {
  if (platedHole.shape === "circle") {
    return [
      {
        kind: "circle",
        center: { x: platedHole.x, y: platedHole.y },
        radius: platedHole.outer_diameter / 2,
      },
    ]
  }
  if ("outer_width" in platedHole) {
    if (platedHole.shape === "oval") {
      return [
        {
          kind: "oval",
          center: { x: platedHole.x, y: platedHole.y },
          rx: platedHole.outer_width / 2,
          ry: platedHole.outer_height / 2,
          ccwRotation: platedHole.ccw_rotation ?? 0,
        },
      ]
    }
    return [
      {
        kind: "rect",
        center: { x: platedHole.x, y: platedHole.y },
        width: platedHole.outer_width,
        height: platedHole.outer_height,
        cornerRadius:
          Math.min(platedHole.outer_width, platedHole.outer_height) / 2,
        ccwRotation: platedHole.ccw_rotation ?? 0,
      },
    ]
  }
  if (platedHole.shape === "hole_with_polygon_pad") {
    const padRotation = platedHole.ccw_rotation ?? 0
    const rotationRadians = (padRotation * Math.PI) / 180
    const cosine = Math.cos(rotationRadians)
    const sine = Math.sin(rotationRadians)
    const obstacles: StitchingObstacle[] = [
      {
        kind: "polygon",
        points: platedHole.pad_outline.map((point) => ({
          x: platedHole.x + point.x * cosine - point.y * sine,
          y: platedHole.y + point.x * sine + point.y * cosine,
        })),
      },
    ]
    const holeObstacle = createHoleObstacle({
      center: {
        x: platedHole.x + (platedHole.hole_offset_x ?? 0),
        y: platedHole.y + (platedHole.hole_offset_y ?? 0),
      },
      shape: platedHole.hole_shape,
      holeDiameter: platedHole.hole_diameter,
      holeWidth: platedHole.hole_width,
      holeHeight: platedHole.hole_height,
      ccwRotation: padRotation,
    })
    if (holeObstacle) obstacles.push(holeObstacle)
    return obstacles
  }

  const obstacles: StitchingObstacle[] = [
    {
      kind: "rect",
      center: { x: platedHole.x, y: platedHole.y },
      width: platedHole.rect_pad_width,
      height: platedHole.rect_pad_height,
      cornerRadius: clampCornerRadius(
        platedHole.rect_border_radius ?? 0,
        platedHole.rect_pad_width,
        platedHole.rect_pad_height,
      ),
      ccwRotation:
        "rect_ccw_rotation" in platedHole
          ? (platedHole.rect_ccw_rotation ?? 0)
          : 0,
    },
  ]
  const holeCenter = {
    x: platedHole.x + (platedHole.hole_offset_x ?? 0),
    y: platedHole.y + (platedHole.hole_offset_y ?? 0),
  }
  const holeObstacle =
    platedHole.shape === "circular_hole_with_rect_pad"
      ? createHoleObstacle({
          center: holeCenter,
          shape: "circle",
          holeDiameter: platedHole.hole_diameter,
          ccwRotation: 0,
        })
      : createHoleObstacle({
          center: holeCenter,
          shape: platedHole.hole_shape,
          holeWidth: platedHole.hole_width,
          holeHeight: platedHole.hole_height,
          ccwRotation:
            "hole_ccw_rotation" in platedHole
              ? (platedHole.hole_ccw_rotation ?? 0)
              : 0,
        })
  if (holeObstacle) obstacles.push(holeObstacle)
  return obstacles
}

const holeToObstacle = (hole: PcbHole): StitchingObstacle => {
  if ("hole_diameter" in hole) {
    if (hole.hole_shape === "circle") {
      return {
        kind: "circle",
        center: { x: hole.x, y: hole.y },
        radius: hole.hole_diameter / 2,
      }
    }
    return {
      kind: "rect",
      center: { x: hole.x, y: hole.y },
      width: hole.hole_diameter,
      height: hole.hole_diameter,
      cornerRadius: 0,
      ccwRotation: 0,
    }
  }
  if (hole.hole_shape === "oval") {
    return {
      kind: "oval",
      center: { x: hole.x, y: hole.y },
      rx: hole.hole_width / 2,
      ry: hole.hole_height / 2,
      ccwRotation: 0,
    }
  }
  const isPill =
    hole.hole_shape === "pill" || hole.hole_shape === "rotated_pill"
  return {
    kind: "rect",
    center: { x: hole.x, y: hole.y },
    width: hole.hole_width,
    height: hole.hole_height,
    cornerRadius: isPill ? Math.min(hole.hole_width, hole.hole_height) / 2 : 0,
    ccwRotation:
      hole.hole_shape === "rotated_pill" ? (hole.ccw_rotation ?? 0) : 0,
  }
}

const getDistanceToSegment = (point: Point, start: Point, end: Point) => {
  const segmentX = end.x - start.x
  const segmentY = end.y - start.y
  const squaredLength = segmentX ** 2 + segmentY ** 2
  if (squaredLength === 0)
    return Math.hypot(point.x - start.x, point.y - start.y)
  const projection = Math.max(
    0,
    Math.min(
      1,
      ((point.x - start.x) * segmentX + (point.y - start.y) * segmentY) /
        squaredLength,
    ),
  )
  return Math.hypot(
    point.x - (start.x + projection * segmentX),
    point.y - (start.y + projection * segmentY),
  )
}

const isPointInPolygon = (point: Point, polygon: Point[]) => {
  let isInside = false
  for (
    let currentIndex = 0, previousIndex = polygon.length - 1;
    currentIndex < polygon.length;
    previousIndex = currentIndex++
  ) {
    const current = polygon[currentIndex]!
    const previous = polygon[previousIndex]!
    const crossesRay =
      current.y > point.y !== previous.y > point.y &&
      point.x <
        ((previous.x - current.x) * (point.y - current.y)) /
          (previous.y - current.y) +
          current.x
    if (crossesRay) isInside = !isInside
  }
  return isInside
}

const doesCircleIntersectObstacle = (
  center: Point,
  radius: number,
  obstacle: StitchingObstacle,
) => {
  if (obstacle.kind === "circle") {
    return (
      Math.hypot(center.x - obstacle.center.x, center.y - obstacle.center.y) <
      radius + obstacle.radius
    )
  }
  if (obstacle.kind === "polygon") {
    if (isPointInPolygon(center, obstacle.points)) return true
    return obstacle.points.some((point, pointIndex) =>
      Boolean(
        getDistanceToSegment(
          center,
          point,
          obstacle.points[(pointIndex + 1) % obstacle.points.length]!,
        ) < radius,
      ),
    )
  }

  const local = toLocalCoords(center, obstacle.center, obstacle.ccwRotation)
  if (obstacle.kind === "oval") {
    return (
      getPointToEllipseDistance(local.x, local.y, obstacle.rx, obstacle.ry) <
      radius
    )
  }

  const cornerRadius = clampCornerRadius(
    obstacle.cornerRadius,
    obstacle.width,
    obstacle.height,
  )
  const outsideX = Math.max(
    Math.abs(local.x) - (obstacle.width / 2 - cornerRadius),
    0,
  )
  const outsideY = Math.max(
    Math.abs(local.y) - (obstacle.height / 2 - cornerRadius),
    0,
  )
  return Math.hypot(outsideX, outsideY) < radius + cornerRadius
}

export const getStitchingObstacles = (
  circuitJson: AnyCircuitElement[],
  layers: readonly [LayerRef, LayerRef],
): StitchingObstacle[] =>
  circuitJson.flatMap((element) => {
    if (
      element.type === "pcb_component" &&
      layerMatches(element.layer, layers)
    ) {
      const obstacle = componentToObstacle(element)
      return obstacle ? [obstacle] : []
    }
    if (element.type === "pcb_smtpad" && layerMatches(element.layer, layers)) {
      return [smtPadToObstacle(element)]
    }
    if (
      element.type === "pcb_plated_hole" &&
      element.layers.some((layer) => layerMatches(layer, layers))
    ) {
      return platedHoleToObstacles(element)
    }
    if (element.type === "pcb_hole") return [holeToObstacle(element)]
    return []
  })

export const doesViaIntersectStitchingObstacle = ({
  center,
  radius,
  obstacles,
}: {
  center: Point
  radius: number
  obstacles: StitchingObstacle[]
}) =>
  obstacles.some((obstacle) =>
    doesCircleIntersectObstacle(center, radius, obstacle),
  )
