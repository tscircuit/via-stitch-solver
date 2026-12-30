import { BaseSolver } from "@tscircuit/solver-utils"
import type {
  LayerRef,
  BRepShape,
  PcbCopperPour,
  PcbCopperPourBRep,
  PcbTrace,
  PcbVia,
  Point,
  SourceNet,
} from "circuit-json"
import {
  getShapeUnionBounds,
  intersectsCopper,
  isViaAnnulusInsideShapeUnion,
} from "../geometry/brep-point-containment"
import {
  doesViaIntersectStitchingObstacle,
  getStitchingObstacles,
} from "../geometry/circuit-element-obstacles"
import type {
  ResolvedViaStitchSolverOptions,
  ViaStitchPcbVia,
  ViaStitchSolverInput,
  ViaStitchSolverOptions,
  ViaStitchSolverOutput,
} from "../types"

interface CopperPourPairContext {
  sourceNetId: SourceNet["source_net_id"]
  sourceNet?: SourceNet
  fromLayerPours: PcbCopperPourBRep[]
  toLayerPours: PcbCopperPourBRep[]
}

interface OccupiedVia {
  center: Point
  radius: number
}

const resolveOptions = (
  options: ViaStitchSolverOptions = {},
): ResolvedViaStitchSolverOptions => {
  const resolvedOptions: ResolvedViaStitchSolverOptions = {
    sourceNetIds: options.sourceNetIds
      ? new Set(options.sourceNetIds)
      : undefined,
    layers: options.layers ?? ["top", "bottom"],
    viaStitchPitch: options.viaStitchPitch ?? 1,
    viaHoleDiameter: options.viaHoleDiameter ?? 0.3,
    viaOuterDiameter: options.viaOuterDiameter ?? 0.6,
    pourEdgeClearance: options.pourEdgeClearance ?? 0.2,
    obstacleClearance: options.obstacleClearance ?? 0.2,
    minimumViaSeparation:
      options.minimumViaSeparation ??
      Math.max(options.viaOuterDiameter ?? 0.6, 0.8),
    gridOrigin: options.gridOrigin ?? { x: 0, y: 0 },
    isTented: options.isTented ?? true,
  }

  for (const [optionName, optionValue] of [
    ["viaStitchPitch", resolvedOptions.viaStitchPitch],
    ["viaHoleDiameter", resolvedOptions.viaHoleDiameter],
    ["viaOuterDiameter", resolvedOptions.viaOuterDiameter],
    ["minimumViaSeparation", resolvedOptions.minimumViaSeparation],
  ] as const) {
    if (!Number.isFinite(optionValue) || optionValue <= 0) {
      throw new Error(`${optionName} must be a finite number greater than zero`)
    }
  }
  if (
    !Number.isFinite(resolvedOptions.pourEdgeClearance) ||
    resolvedOptions.pourEdgeClearance < 0
  ) {
    throw new Error("pourEdgeClearance must be a finite non-negative number")
  }
  if (
    !Number.isFinite(resolvedOptions.obstacleClearance) ||
    resolvedOptions.obstacleClearance < 0
  ) {
    throw new Error("obstacleClearance must be a finite non-negative number")
  }
  if (
    !Number.isFinite(resolvedOptions.gridOrigin.x) ||
    !Number.isFinite(resolvedOptions.gridOrigin.y)
  ) {
    throw new Error("gridOrigin coordinates must be finite numbers")
  }
  if (resolvedOptions.viaHoleDiameter >= resolvedOptions.viaOuterDiameter) {
    throw new Error("viaHoleDiameter must be smaller than viaOuterDiameter")
  }
  if (String(resolvedOptions.layers[0]) === String(resolvedOptions.layers[1])) {
    throw new Error("layers must contain two distinct PCB layers")
  }

  return resolvedOptions
}

const isBrepCopperPour = (
  element: ViaStitchSolverInput["circuitJson"][number],
): element is PcbCopperPourBRep =>
  element.type === "pcb_copper_pour" && element.shape === "brep"

const getObstacleShape = (pour: PcbCopperPour): BRepShape => {
  if (pour.shape === "brep") return pour.brep_shape
  if (pour.shape === "polygon")
    return { outer_ring: { vertices: pour.points }, inner_rings: [] }
  const {
    center: { x, y },
    width,
    height,
  } = pour
  const left = x - width / 2
  const right = x + width / 2
  const bottom = y - height / 2
  const top = y + height / 2
  return {
    outer_ring: {
      vertices: [
        { x: left, y: bottom },
        { x: right, y: bottom },
        { x: right, y: top },
        { x: left, y: top },
      ],
    },
    inner_rings: [],
  }
}

const getCopperPourPairContexts = ({
  input,
  options,
  stack,
}: {
  input: ViaStitchSolverInput
  options: ResolvedViaStitchSolverOptions
  stack: readonly LayerRef[]
}): CopperPourPairContext[] => {
  const sourceNetsById = new Map(
    input.circuitJson
      .filter((element): element is SourceNet => element.type === "source_net")
      .map((sourceNet) => [sourceNet.source_net_id, sourceNet]),
  )
  const poursBySourceNetId = new Map<
    SourceNet["source_net_id"],
    PcbCopperPourBRep[]
  >()

  for (const element of input.circuitJson) {
    if (!isBrepCopperPour(element) || !element.source_net_id) continue
    if (
      options.sourceNetIds &&
      !options.sourceNetIds.has(element.source_net_id)
    ) {
      continue
    }
    const sourceNetPours = poursBySourceNetId.get(element.source_net_id) ?? []
    sourceNetPours.push(element)
    poursBySourceNetId.set(element.source_net_id, sourceNetPours)
  }

  const contexts: CopperPourPairContext[] = []
  const eligible = input.options?.layers ?? stack
  for (const [sourceNetId, pours] of poursBySourceNetId) {
    const groups = eligible
      .map((layer) => pours.filter((pour) => pour.layer === layer))
      .filter((group) => group.length)
    for (const [index, fromLayerPours] of groups.entries()) {
      for (const toLayerPours of groups.slice(index + 1)) {
        contexts.push({
          sourceNetId,
          sourceNet: sourceNetsById.get(sourceNetId),
          fromLayerPours,
          toLayerPours,
        })
      }
    }
  }

  return contexts
}

const getPcbTraceViaRadius = (
  routePoint: Extract<PcbTrace["route"][number], { route_type: "via" }>,
  fallbackRadius: number,
) => {
  const routePointWithDiameter = routePoint as typeof routePoint & {
    outer_diameter?: number
  }
  return (routePointWithDiameter.outer_diameter ?? fallbackRadius * 2) / 2
}

const isTooCloseToOccupiedVia = ({
  center,
  radius,
  occupiedVias,
  minimumViaSeparation,
}: {
  center: Point
  radius: number
  occupiedVias: OccupiedVia[]
  minimumViaSeparation: number
}) =>
  occupiedVias.some(
    (occupiedVia) =>
      (center.x - occupiedVia.center.x) ** 2 +
        (center.y - occupiedVia.center.y) ** 2 <
      Math.max(minimumViaSeparation, radius + occupiedVia.radius) ** 2,
  )

const getGridCoordinates = ({
  minimum,
  maximum,
  origin,
  pitch,
}: {
  minimum: number
  maximum: number
  origin: number
  pitch: number
}) => {
  const coordinates: number[] = []
  const firstGridIndex = Math.ceil((minimum - origin) / pitch)
  const lastGridIndex = Math.floor((maximum - origin) / pitch)
  for (
    let gridIndex = firstGridIndex;
    gridIndex <= lastGridIndex;
    gridIndex++
  ) {
    coordinates.push(origin + gridIndex * pitch)
  }
  return coordinates
}

export class ViaStitchSolver extends BaseSolver {
  private readonly options: ResolvedViaStitchSolverOptions
  private readonly copperPourPairContexts: CopperPourPairContext[]
  private readonly pcbVias: ViaStitchPcbVia[] = []
  private readonly occupiedVias: OccupiedVia[] = []
  private readonly existingPcbViaIds = new Set<string>()
  private readonly stack: readonly LayerRef[]
  private readonly pours: PcbCopperPour[]
  private readonly stitchingObstacles
  private nextCopperPourPairIndex = 0
  private nextViaId = 0

  constructor(private readonly input: ViaStitchSolverInput) {
    super()
    this.options = resolveOptions(input.options)
    const board = input.circuitJson.find(
      (element) => element.type === "pcb_board",
    )
    if (
      input.circuitJson.some(
        (element) =>
          element.type === "pcb_board" &&
          (element.num_layers ?? 2) !== (board?.num_layers ?? 2),
      )
    ) {
      throw new Error(
        "Pass one board at a time when stitching boards with different layer counts",
      )
    }
    // The requested pair selects pours. Drilling still spans the physical board.
    this.stack = board
      ? [
          "top",
          ...Array.from(
            { length: (board.num_layers ?? 2) - 2 },
            (_, i) => `inner${i + 1}` as LayerRef,
          ),
          "bottom",
        ]
      : this.options.layers
    this.pours = input.circuitJson
      .filter(
        (element): element is PcbCopperPour =>
          element.type === "pcb_copper_pour",
      )
      .filter((pour) => this.stack.includes(pour.layer))
    this.copperPourPairContexts = getCopperPourPairContexts({
      input,
      options: this.options,
      stack: this.stack,
    })
    this.stitchingObstacles = getStitchingObstacles(
      input.circuitJson,
      this.stack,
    )
    const fallbackViaRadius = this.options.viaOuterDiameter / 2

    for (const element of input.circuitJson) {
      if (element.type === "pcb_via") {
        const pcbVia = element as PcbVia
        this.existingPcbViaIds.add(pcbVia.pcb_via_id)
        this.occupiedVias.push({
          center: { x: pcbVia.x, y: pcbVia.y },
          radius: pcbVia.outer_diameter / 2,
        })
      } else if (element.type === "pcb_trace") {
        for (const routePoint of (element as PcbTrace).route) {
          if (routePoint.route_type !== "via") continue
          this.occupiedVias.push({
            center: { x: routePoint.x, y: routePoint.y },
            radius: getPcbTraceViaRadius(routePoint, fallbackViaRadius),
          })
        }
      }
    }
  }

  override _step(): void {
    const copperPourPairContext =
      this.copperPourPairContexts[this.nextCopperPourPairIndex]
    if (!copperPourPairContext) {
      this.solved = true
      this.progress = 1
      return
    }

    this.processCopperPourPair(copperPourPairContext)
    this.nextCopperPourPairIndex += 1
    this.progress =
      this.copperPourPairContexts.length === 0
        ? 1
        : this.nextCopperPourPairIndex / this.copperPourPairContexts.length
    this.solved =
      this.nextCopperPourPairIndex === this.copperPourPairContexts.length
  }

  private processCopperPourPair(context: CopperPourPairContext): void {
    const obstacles = this.stitchingObstacles.filter(
      (obstacle) =>
        obstacle.kind !== "trace" ||
        obstacle.sourceNetId !== context.sourceNetId,
    )
    const foreignCopper = this.pours
      .filter((pour) => pour.source_net_id !== context.sourceNetId)
      .map(getObstacleShape)
    const fromLayerShapes = context.fromLayerPours.map(
      (copperPour) => copperPour.brep_shape,
    )
    const toLayerShapes = context.toLayerPours.map(
      (copperPour) => copperPour.brep_shape,
    )
    const fromBounds = getShapeUnionBounds(fromLayerShapes)
    const toBounds = getShapeUnionBounds(toLayerShapes)
    if (!fromBounds || !toBounds) return

    const overlapBounds = {
      minX: Math.max(fromBounds.minX, toBounds.minX),
      maxX: Math.min(fromBounds.maxX, toBounds.maxX),
      minY: Math.max(fromBounds.minY, toBounds.minY),
      maxY: Math.min(fromBounds.maxY, toBounds.maxY),
    }
    if (
      overlapBounds.minX > overlapBounds.maxX ||
      overlapBounds.minY > overlapBounds.maxY
    ) {
      return
    }

    const viaRadius = this.options.viaOuterDiameter / 2
    const requiredCopperRadius = viaRadius + this.options.pourEdgeClearance
    const requiredObstacleRadius = viaRadius + this.options.obstacleClearance
    const xCoordinates = getGridCoordinates({
      minimum: overlapBounds.minX + requiredCopperRadius,
      maximum: overlapBounds.maxX - requiredCopperRadius,
      origin: this.options.gridOrigin.x,
      pitch: this.options.viaStitchPitch,
    })
    const yCoordinates = getGridCoordinates({
      minimum: overlapBounds.minY + requiredCopperRadius,
      maximum: overlapBounds.maxY - requiredCopperRadius,
      origin: this.options.gridOrigin.y,
      pitch: this.options.viaStitchPitch,
    })

    for (const y of yCoordinates) {
      for (const x of xCoordinates) {
        const center = { x, y }
        if (
          foreignCopper.some((shape) =>
            intersectsCopper({ center, radius: requiredObstacleRadius }, shape),
          ) ||
          isTooCloseToOccupiedVia({
            center,
            radius: requiredObstacleRadius,
            occupiedVias: this.occupiedVias,
            minimumViaSeparation: this.options.minimumViaSeparation,
          }) ||
          doesViaIntersectStitchingObstacle({
            center,
            radius: requiredObstacleRadius,
            obstacles,
          }) ||
          !isViaAnnulusInsideShapeUnion({
            center,
            radius: requiredCopperRadius,
            shapes: fromLayerShapes,
          }) ||
          !isViaAnnulusInsideShapeUnion({
            center,
            radius: requiredCopperRadius,
            shapes: toLayerShapes,
          })
        ) {
          continue
        }

        let pcbViaId = `via_stitch_via_${this.nextViaId++}`
        while (this.existingPcbViaIds.has(pcbViaId)) {
          pcbViaId = `via_stitch_via_${this.nextViaId++}`
        }
        const referencePour = context.fromLayerPours[0]!
        const pcbVia = {
          type: "pcb_via",
          pcb_via_id: pcbViaId,
          x,
          y,
          hole_diameter: this.options.viaHoleDiameter,
          outer_diameter: this.options.viaOuterDiameter,
          layers: [...this.stack],
          from_layer: this.stack[0],
          to_layer: this.stack.at(-1),
          source_net_id: context.sourceNetId,
          subcircuit_id: referencePour.subcircuit_id,
          pcb_group_id: referencePour.pcb_group_id,
          subcircuit_connectivity_map_key:
            context.sourceNet?.subcircuit_connectivity_map_key,
          is_tented: this.options.isTented,
        } as ViaStitchPcbVia
        this.pcbVias.push(pcbVia)
        this.existingPcbViaIds.add(pcbViaId)
        this.occupiedVias.push({ center, radius: viaRadius })
      }
    }
  }

  override getOutput(): ViaStitchSolverOutput {
    return {
      processedCopperPourPairCount: this.copperPourPairContexts.length,
      pcbVias: this.pcbVias,
    }
  }
}
