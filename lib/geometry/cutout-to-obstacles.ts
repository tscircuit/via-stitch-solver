import type { PcbCutout } from "circuit-json"
import type { StitchingObstacle } from "./circuit-element-obstacles"

export const cutoutToObstacles = (cutout: PcbCutout): StitchingObstacle[] => {
  if (cutout.shape === "circle") {
    return [{ kind: "circle", center: cutout.center, radius: cutout.radius }]
  }
  if (cutout.shape === "rect") {
    return [
      {
        kind: "rect",
        center: cutout.center,
        width: cutout.width,
        height: cutout.height,
        ccwRotation: cutout.rotation ?? 0,
      },
    ]
  }
  if (cutout.shape === "polygon") {
    return cutout.points.length >= 3
      ? [{ kind: "polygon", points: cutout.points }]
      : []
  }

  const slotRadius = cutout.slot_width / 2
  const obstacles: StitchingObstacle[] = cutout.route.map((point) => ({
    kind: "circle",
    center: point,
    radius: slotRadius,
  }))
  for (let index = 1; index < cutout.route.length; index++) {
    const start = cutout.route[index - 1]
    const end = cutout.route[index]
    if (!start || !end) continue
    const segmentLength = Math.hypot(end.x - start.x, end.y - start.y)
    if (segmentLength <= 0) continue
    obstacles.push({
      kind: "rect",
      center: { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 },
      width: segmentLength,
      height: cutout.slot_width,
      ccwRotation:
        (Math.atan2(end.y - start.y, end.x - start.x) * 180) / Math.PI,
    })
  }
  return obstacles
}
