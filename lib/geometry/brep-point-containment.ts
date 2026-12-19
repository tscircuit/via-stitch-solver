import type { BRepShape, Point, Ring } from "circuit-json"

const POINT_EPSILON = 1e-8
const BULGE_EPSILON = 1e-12
const MAX_ARC_STEP_RADIANS = Math.PI / 60

const flattenedRingCache = new WeakMap<Ring, Point[]>()

const flattenRing = (ring: Ring): Point[] => {
  const cached = flattenedRingCache.get(ring)
  if (cached) return cached

  const hasBulge = ring.vertices.some(
    (vertex) =>
      typeof vertex.bulge === "number" &&
      Number.isFinite(vertex.bulge) &&
      Math.abs(vertex.bulge) >= BULGE_EPSILON,
  )
  if (!hasBulge) {
    flattenedRingCache.set(ring, ring.vertices)
    return ring.vertices
  }

  const outline: Point[] = []
  for (let vertexIndex = 0; vertexIndex < ring.vertices.length; vertexIndex++) {
    const start = ring.vertices[vertexIndex]!
    const end = ring.vertices[(vertexIndex + 1) % ring.vertices.length]!
    outline.push({ x: start.x, y: start.y })

    const bulge = start.bulge ?? 0
    if (!Number.isFinite(bulge) || Math.abs(bulge) < BULGE_EPSILON) continue
    const dx = end.x - start.x
    const dy = end.y - start.y
    if (Math.hypot(dx, dy) < POINT_EPSILON) continue

    const factor = (1 - bulge * bulge) / (4 * bulge)
    const center = {
      x: (start.x + end.x) / 2 - dy * factor,
      y: (start.y + end.y) / 2 + dx * factor,
    }
    const sweep = 4 * Math.atan(bulge)
    const radius = Math.hypot(start.x - center.x, start.y - center.y)
    const startAngle = Math.atan2(start.y - center.y, start.x - center.x)
    const steps = Math.max(2, Math.ceil(Math.abs(sweep) / MAX_ARC_STEP_RADIANS))
    for (let arcIndex = 1; arcIndex < steps; arcIndex++) {
      const angle = startAngle + (sweep * arcIndex) / steps
      outline.push({
        x: center.x + radius * Math.cos(angle),
        y: center.y + radius * Math.sin(angle),
      })
    }
  }

  flattenedRingCache.set(ring, outline)
  return outline
}

const isPointOnSegment = (point: Point, start: Point, end: Point) => {
  const cross =
    (point.y - start.y) * (end.x - start.x) -
    (point.x - start.x) * (end.y - start.y)
  if (Math.abs(cross) > POINT_EPSILON) return false

  const dot =
    (point.x - start.x) * (end.x - start.x) +
    (point.y - start.y) * (end.y - start.y)
  if (dot < -POINT_EPSILON) return false

  const squaredLength = (end.x - start.x) ** 2 + (end.y - start.y) ** 2
  return dot <= squaredLength + POINT_EPSILON
}

const isPointInRing = (point: Point, ring: Ring) => {
  const vertices = flattenRing(ring)
  let isInside = false
  for (
    let currentIndex = 0, previousIndex = vertices.length - 1;
    currentIndex < vertices.length;
    previousIndex = currentIndex++
  ) {
    const current = vertices[currentIndex]!
    const previous = vertices[previousIndex]!
    if (isPointOnSegment(point, previous, current)) return true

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

const isPointInShape = (point: Point, shape: BRepShape) =>
  isPointInRing(point, shape.outer_ring) &&
  !shape.inner_rings.some((innerRing) => isPointInRing(point, innerRing))

const isPointInShapeUnion = (point: Point, shapes: BRepShape[]) =>
  shapes.some((shape) => isPointInShape(point, shape))

export const getShapeUnionBounds = (shapes: BRepShape[]) => {
  const vertices = shapes.flatMap((shape) => flattenRing(shape.outer_ring))
  if (vertices.length === 0) return undefined

  return {
    minX: Math.min(...vertices.map((vertex) => vertex.x)),
    maxX: Math.max(...vertices.map((vertex) => vertex.x)),
    minY: Math.min(...vertices.map((vertex) => vertex.y)),
    maxY: Math.max(...vertices.map((vertex) => vertex.y)),
  }
}

export const isViaAnnulusInsideShapeUnion = ({
  center,
  radius,
  shapes,
}: {
  center: Point
  radius: number
  shapes: BRepShape[]
}) => {
  const samplePoints: Point[] = [center]
  for (let sampleIndex = 0; sampleIndex < 32; sampleIndex++) {
    const angle = (sampleIndex / 32) * Math.PI * 2
    samplePoints.push({
      x: center.x + Math.cos(angle) * radius,
      y: center.y + Math.sin(angle) * radius,
    })
  }
  return samplePoints.every((samplePoint) =>
    isPointInShapeUnion(samplePoint, shapes),
  )
}
