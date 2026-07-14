import type { Analysis, Los, Route, RouteSegment } from "../domain/types";
import { createMarkerIcon, MARKER_LABELS, TERMINAL_MARKERS } from "./markerIcons";
import { planPerpendicular, routeTo3dPolyline, type Point3, type PolylineSegment, type RoutePolyline } from "./polyline3d";
import { defaultDiagramTheme, hexToRgba, type DiagramTheme } from "./theme";

const NS = "http://www.w3.org/2000/svg";
const ISO_COS = Math.cos(Math.PI / 6);
const ISO_SIN = Math.sin(Math.PI / 6);
const RIBBON_WIDTH_PX = 16;
const SLAB_PADDING_M = 10;
const SLAB_LEVEL_TOLERANCE_M = 0.3;
const MARGIN_TOP = 190;
const MARGIN_BOTTOM = 50;
const MARGIN_LEFT = 90;
const MARGIN_RIGHT = 130;
const DEFAULT_CANVAS_PADDING_X = 140;
const DEFAULT_CANVAS_PADDING_TOP = 60;
const DEFAULT_CANVAS_PADDING_BOTTOM = 160;
const INCLINE_MARKERS = new Set(["escalator_up", "escalator_down", "stair_up", "stair_down"]);

type Point2 = [number, number];
type Projector = (point: Point3) => Point2;

interface AxonLayout {
  canvasWidth: number;
  canvasHeight: number;
  gridWidthPx: number;
  gridHeightPx: number;
  legendY: number;
  offsetX: number;
  offsetY: number;
}

interface Slab {
  elevationM: number;
  label: string;
  corners: [Point3, Point3, Point3, Point3];
}

export function renderRouteAxonSvg(route: Route, analysis: Analysis, theme: DiagramTheme = defaultDiagramTheme): SVGSVGElement {
  const polyline = routeTo3dPolyline(route, analysis);
  const project = makeProjector(route);
  const groundY = Math.min(polyline.bounds.minY, ...route.levels.filter((level) => level.label).map((level) => level.elevationM));
  const slabs = buildSlabs(route, polyline);
  const layout = buildLayout(route, polyline, slabs, project, groundY);

  const svg = el("svg");
  svg.setAttribute("width", String(layout.canvasWidth));
  svg.setAttribute("height", String(layout.canvasHeight));
  svg.setAttribute("viewBox", `0 0 ${layout.canvasWidth} ${layout.canvasHeight}`);
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", `JLOS 3D route diagram for ${route.meta.routeName}`);
  svg.append(
    title(`JLOS 3D route diagram for ${route.meta.routeName}`),
    description(`Axonometric route view, length ${route.computed.totalLengthM} meters, vertical change ${route.computed.totalVerticalM} meters, overall LOS ${route.meta.overallLos}.`),
    style(theme),
    defs(theme),
  );

  svg.appendChild(rect(0, 0, layout.canvasWidth, layout.canvasHeight, { fill: theme.background }));
  const root = group({ transform: "translate(10 10)" });
  svg.appendChild(root);

  drawGrid(root, layout.canvasWidth, layout.canvasHeight, layout.gridWidthPx, layout.gridHeightPx, theme);
  root.appendChild(rect(0, 0, layout.canvasWidth - 20, layout.canvasHeight - 20, { fill: "none", stroke: theme.frame, "stroke-width": 1.4, rx: 10 }));

  const scaleBoxX = Math.floor((layout.canvasWidth - layout.gridWidthPx - 40) / layout.gridWidthPx) * layout.gridWidthPx;
  const scaleBoxY = Math.floor(layout.legendY / layout.gridHeightPx) * layout.gridHeightPx;
  drawScaleBox(root, route, scaleBoxX, scaleBoxY, layout.gridWidthPx, layout.gridHeightPx, theme);

  if (route.meta.showLegend) {
    drawLegend(root, layout.legendY, theme);
  }

  const scene = group({ transform: `translate(${num(layout.offsetX)} ${num(layout.offsetY)})` });
  root.appendChild(scene);

  drawSlabs(scene, slabs, project, theme);
  drawShadow(scene, polyline, project, groundY, theme);
  drawDropLines(scene, polyline, project, groundY, theme);
  drawRibbons(scene, route, polyline, project, theme);
  const destinationClearance = drawMarkers(scene, route, polyline, project, theme);

  const [endX, endY] = project(polyline.points[polyline.points.length - 1]);
  drawDestinationSummary(
    root,
    route,
    layout.offsetX + endX,
    layout.offsetY + endY,
    destinationClearance,
    layout.canvasWidth,
    layout.canvasHeight,
    layout.legendY,
    scaleBoxY,
    theme,
  );

  if (route.meta.showOverallLos) {
    drawLosBadge(root, route.meta.overallLos, layout.canvasWidth - 58, 38, theme, 42);
  }

  return svg;
}

function makeProjector(route: Route): Projector {
  const hpx = route.meta.xScale;
  const vpx = route.meta.yScale;
  return (point) => [(point.x - point.z) * ISO_COS * hpx, (point.x + point.z) * ISO_SIN * hpx - point.y * vpx];
}

function buildLayout(route: Route, polyline: RoutePolyline, slabs: Slab[], project: Projector, groundY: number): AxonLayout {
  const meta = route.meta;
  const gridWidthPx = Math.max(meta.gridWidthM * meta.xScale, 50);
  const gridHeightPx = Math.max(meta.gridHeightM * meta.yScale, 50);

  const projected: Point2[] = [];
  polyline.points.forEach((point) => {
    projected.push(project(point));
    projected.push(project({ ...point, y: groundY }));
  });
  slabs.forEach((slab) => slab.corners.forEach((corner) => projected.push(project(corner))));

  let minPX = Infinity;
  let maxPX = -Infinity;
  let minPY = Infinity;
  let maxPY = -Infinity;
  projected.forEach(([x, y]) => {
    minPX = Math.min(minPX, x);
    maxPX = Math.max(maxPX, x);
    minPY = Math.min(minPY, y);
    maxPY = Math.max(maxPY, y);
  });
  if (!projected.length) {
    minPX = maxPX = minPY = maxPY = 0;
  }

  const drawingWidth = maxPX - minPX + MARGIN_LEFT + MARGIN_RIGHT;
  const drawingHeight = maxPY - minPY + MARGIN_TOP + MARGIN_BOTTOM;
  const sideReserve = Math.max(meta.canvasPaddingX || DEFAULT_CANVAS_PADDING_X, 60);
  const bottomPadding = Math.max(meta.canvasPaddingBottom || DEFAULT_CANVAS_PADDING_BOTTOM, meta.showLegend ? 160 : 90);
  let canvasWidth = Math.round(Math.max(drawingWidth + sideReserve * 2 + 20, 1000));
  let canvasHeight = Math.round(Math.max((meta.canvasPaddingTop || DEFAULT_CANVAS_PADDING_TOP) + drawingHeight + bottomPadding + 20, 420));

  if (meta.canvasRatioPreset !== "auto") {
    [canvasWidth, canvasHeight] = adjustedCanvasSizeForRatio(canvasWidth, canvasHeight, meta.canvasRatioWidth, meta.canvasRatioHeight, gridWidthPx, gridHeightPx);
  }

  const legendY = canvasHeight - 110;
  const usableBottom = route.meta.showLegend ? legendY - 20 : canvasHeight - 20 - bottomPadding / 2;
  const startX = constrain((canvasWidth - 20 - drawingWidth) / 2, sideReserve, Math.max(sideReserve, canvasWidth - 20 - sideReserve - drawingWidth));
  const startY = constrain((usableBottom - drawingHeight) / 2 + 10, 20, Math.max(20, usableBottom - drawingHeight));

  return {
    canvasWidth,
    canvasHeight,
    gridWidthPx,
    gridHeightPx,
    legendY,
    offsetX: startX + MARGIN_LEFT - minPX,
    offsetY: startY + MARGIN_TOP - minPY,
  };
}

function buildSlabs(route: Route, polyline: RoutePolyline): Slab[] {
  const slabs: Slab[] = [];
  route.levels.forEach((level) => {
    if (!level.label) return;
    const nodes = polyline.points.filter((point) => Math.abs(point.y - level.elevationM) <= SLAB_LEVEL_TOLERANCE_M);
    if (!nodes.length) return;
    const minX = Math.min(...nodes.map((point) => point.x)) - SLAB_PADDING_M;
    const maxX = Math.max(...nodes.map((point) => point.x)) + SLAB_PADDING_M;
    const minZ = Math.min(...nodes.map((point) => point.z)) - SLAB_PADDING_M;
    const maxZ = Math.max(...nodes.map((point) => point.z)) + SLAB_PADDING_M;
    slabs.push({
      elevationM: level.elevationM,
      label: level.label,
      corners: [
        { x: minX, y: level.elevationM, z: minZ },
        { x: maxX, y: level.elevationM, z: minZ },
        { x: maxX, y: level.elevationM, z: maxZ },
        { x: minX, y: level.elevationM, z: maxZ },
      ],
    });
  });
  return slabs.sort((a, b) => a.elevationM - b.elevationM);
}

function drawSlabs(parent: SVGElement, slabs: Slab[], project: Projector, theme: DiagramTheme): void {
  slabs.forEach((slab) => {
    const corners = slab.corners.map(project);
    parent.appendChild(polygon(corners, {
      fill: hexToRgba(theme.surface, 0.78),
      stroke: theme.frame,
      "stroke-width": 1.2,
      "stroke-linejoin": "round",
    }));
    // Front-left corner: below the route on screen, clear of raised marker callouts.
    const [labelX, labelY] = corners[3];
    parent.appendChild(text(slab.label, labelX - 10, labelY + 4, { "font-size": 11, "text-anchor": "end", fill: theme.muted, "font-weight": 700 }));
  });
}

function drawShadow(parent: SVGElement, polyline: RoutePolyline, project: Projector, groundY: number, theme: DiagramTheme): void {
  if (polyline.points.length < 2) return;
  const points = polyline.points.map((point) => project({ ...point, y: groundY }));
  parent.appendChild(path(pathData(points), {
    fill: "none",
    stroke: hexToRgba(theme.ink, 0.1),
    "stroke-width": RIBBON_WIDTH_PX * 1.1,
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
  }));
}

function drawDropLines(parent: SVGElement, polyline: RoutePolyline, project: Projector, groundY: number, theme: DiagramTheme): void {
  polyline.points.forEach((point) => {
    if (point.y - groundY <= SLAB_LEVEL_TOLERANCE_M) return;
    const [x1, y1] = project(point);
    const [x2, y2] = project({ ...point, y: groundY });
    parent.appendChild(line(x1, y1, x2, y2, { stroke: theme.muted, "stroke-width": 1, "stroke-dasharray": "4 4", opacity: 0.55 }));
  });
}

function drawRibbons(parent: SVGElement, route: Route, polyline: RoutePolyline, project: Projector, theme: DiagramTheme): void {
  const hpx = route.meta.xScale;
  const halfWidthM = RIBBON_WIDTH_PX / (2 * hpx);
  const ordered = [...polyline.segments].sort((a, b) => segmentDepth(a) - segmentDepth(b));

  // Layered passes so a later segment's white halo never slices the
  // color, hatch, or centerline of an adjacent segment at the junction.
  ordered.forEach((segment) => {
    const routeSegment = route.segments[segment.index];
    if (routeSegment?.weather === "air_conditioned") {
      const underlay = ribbonQuad(segment, halfWidthM * 1.7).map(project);
      parent.appendChild(polygon(underlay, { fill: hexToRgba(theme.airConditioned, 0.55), stroke: "none" }));
    }
  });

  ordered.forEach((segment) => {
    if (!route.segments[segment.index]) return;
    const quad = ribbonQuad(segment, halfWidthM).map(project);
    parent.appendChild(polygon(quad, { fill: "#FFFFFF", stroke: "#FFFFFF", "stroke-width": 6, "stroke-linejoin": "round" }));
  });

  ordered.forEach((segment) => {
    const routeSegment = route.segments[segment.index];
    if (!routeSegment) return;
    const quad = ribbonQuad(segment, halfWidthM).map(project);
    parent.appendChild(polygon(quad, {
      fill: hexToRgba(theme.los[routeSegment.los], 0.85),
      stroke: theme.los[routeSegment.los],
      "stroke-width": 1,
      "stroke-linejoin": "round",
    }));
    if (routeSegment.weather === "sheltered" || routeSegment.weather === "air_conditioned") {
      parent.appendChild(polygon(quad, { fill: "url(#shelter-hatch)", stroke: "none", opacity: 0.55 }));
    }
    drawInclineTicks(parent, routeSegment, segment, halfWidthM, project, theme);
  });

  ordered.forEach((segment) => {
    if (!route.segments[segment.index]) return;
    const [x1, y1] = project(segment.start);
    const [x2, y2] = project(segment.end);
    parent.appendChild(line(x1, y1, x2, y2, { stroke: theme.routeStroke, "stroke-width": 2.6, "stroke-linecap": "round" }));
    parent.appendChild(circle(x1, y1, 4, { fill: theme.routeStroke }));
  });

  const [endX, endY] = project(polyline.points[polyline.points.length - 1]);
  parent.appendChild(circle(endX, endY, 4, { fill: theme.routeStroke }));
}

function drawInclineTicks(parent: SVGElement, routeSegment: RouteSegment, segment: PolylineSegment, halfWidthM: number, project: Projector, theme: DiagramTheme): void {
  const inclined = routeSegment.kind === "escalator" || routeSegment.kind === "stair" || INCLINE_MARKERS.has(routeSegment.midMarker);
  if (!inclined || Math.abs(segment.end.y - segment.start.y) <= SLAB_LEVEL_TOLERANCE_M) return;
  const perp = planPerpendicular(segment.bearingRad);
  for (let step = 1; step <= 4; step += 1) {
    const t = step / 5;
    const center: Point3 = {
      x: segment.start.x + (segment.end.x - segment.start.x) * t,
      y: segment.start.y + (segment.end.y - segment.start.y) * t,
      z: segment.start.z + (segment.end.z - segment.start.z) * t,
    };
    const [x1, y1] = project({ x: center.x + perp.x * halfWidthM * 0.8, y: center.y, z: center.z + perp.z * halfWidthM * 0.8 });
    const [x2, y2] = project({ x: center.x - perp.x * halfWidthM * 0.8, y: center.y, z: center.z - perp.z * halfWidthM * 0.8 });
    parent.appendChild(line(x1, y1, x2, y2, { stroke: hexToRgba(theme.ink, 0.4), "stroke-width": 1.2 }));
  }
}

function ribbonQuad(segment: PolylineSegment, halfWidthM: number): [Point3, Point3, Point3, Point3] {
  const perp = planPerpendicular(segment.bearingRad);
  const dx = perp.x * halfWidthM;
  const dz = perp.z * halfWidthM;
  return [
    { x: segment.start.x + dx, y: segment.start.y, z: segment.start.z + dz },
    { x: segment.start.x - dx, y: segment.start.y, z: segment.start.z - dz },
    { x: segment.end.x - dx, y: segment.end.y, z: segment.end.z - dz },
    { x: segment.end.x + dx, y: segment.end.y, z: segment.end.z + dz },
  ];
}

function segmentDepth(segment: PolylineSegment): number {
  const planDepth = (segment.start.x + segment.start.z + segment.end.x + segment.end.z) / 2;
  const elevation = (segment.start.y + segment.end.y) / 2;
  return planDepth + elevation * 0.001;
}

interface CalloutRect {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

function drawMarkers(parent: SVGElement, route: Route, polyline: RoutePolyline, project: Projector, theme: DiagramTheme): number {
  const routeScreen = polyline.segments.map((segment) => {
    const [x1, y1] = project(segment.start);
    const [x2, y2] = project(segment.end);
    return [x1, y1, x2, y2] as [number, number, number, number];
  });
  const placed: CalloutRect[] = [];

  polyline.segments.forEach((segment) => {
    const routeSegment = route.segments[segment.index];
    if (!routeSegment) return;

    const startMarker = segment.index === 0 && route.origin.type ? route.origin.type : routeSegment.startMarker;
    if (startMarker && startMarker !== "none") {
      const [x, y] = project(segment.start);
      drawCallout(parent, startMarker, x, y, theme, TERMINAL_MARKERS.has(startMarker), false, routeScreen, placed);
    }

    if (routeSegment.midMarker && routeSegment.midMarker !== "none") {
      const mid: Point3 = {
        x: (segment.start.x + segment.end.x) / 2,
        y: (segment.start.y + segment.end.y) / 2,
        z: (segment.start.z + segment.end.z) / 2,
      };
      const [x, y] = project(mid);
      const iconOnly = ["escalator_up", "escalator_down", "stair_up", "stair_down", "bottleneck", "turnstiles"].includes(routeSegment.midMarker);
      drawCallout(parent, routeSegment.midMarker, x, y, theme, false, iconOnly, routeScreen, placed);
    }
  });

  const end = polyline.points[polyline.points.length - 1];
  const [endX, endY] = project(end);
  if (route.destination.type) {
    drawIcon(parent, route.destination.type, endX + 30, endY - 16, theme, 30);
    const label = MARKER_LABELS[route.destination.type];
    if (label) parent.appendChild(text(label, endX + 30, endY + 16, { "font-size": 11, "text-anchor": "middle", fill: theme.ink, "font-weight": 700 }));
    return Math.max(30 + 15, label ? 30 + textWidth(label, 11) / 2 : 0);
  }
  return 0;
}

function drawCallout(
  parent: SVGElement,
  marker: string,
  x: number,
  y: number,
  theme: DiagramTheme,
  terminal: boolean,
  iconOnly: boolean,
  routeScreen: [number, number, number, number][],
  placed: CalloutRect[],
): void {
  const iconSize = terminal ? 30 : 24;
  const label = iconOnly ? "" : MARKER_LABELS[marker] || "";
  let iconY = y - (terminal ? 48 : 40);
  for (let step = 0; step < 10; step += 1) {
    const rect = calloutRect(x, iconY, iconSize, label);
    if (!calloutCollides(rect, routeScreen, placed)) break;
    iconY -= 14;
  }
  placed.push(calloutRect(x, iconY, iconSize, label));

  parent.appendChild(line(x, y - 8, x, iconY + iconSize / 2 + 4, { stroke: theme.ink, "stroke-width": 1.3 }));
  drawIcon(parent, marker, x, iconY, theme, iconSize);
  if (!label) return;
  parent.appendChild(text(label, x, iconY - iconSize / 2 - 10, { "font-size": terminal ? 11 : 10.5, "text-anchor": "middle", fill: theme.ink, "font-weight": 700 }));
}

function calloutRect(x: number, iconY: number, iconSize: number, label: string): CalloutRect {
  const halfWidth = Math.max(iconSize / 2, label ? textWidth(label, 11) / 2 : 0) + 8;
  return {
    x1: x - halfWidth,
    y1: iconY - iconSize / 2 - (label ? 22 : 4),
    x2: x + halfWidth,
    y2: iconY + iconSize / 2 + 4,
  };
}

function calloutCollides(rect: CalloutRect, routeScreen: [number, number, number, number][], placed: CalloutRect[]): boolean {
  const clearance = RIBBON_WIDTH_PX / 2 + 4;
  const expanded: CalloutRect = { x1: rect.x1 - clearance, y1: rect.y1 - clearance, x2: rect.x2 + clearance, y2: rect.y2 + clearance };
  if (routeScreen.some(([x1, y1, x2, y2]) => segmentIntersectsRect(x1, y1, x2, y2, expanded))) return true;
  return placed.some((other) => rect.x1 < other.x2 && other.x1 < rect.x2 && rect.y1 < other.y2 && other.y1 < rect.y2);
}

function segmentIntersectsRect(x1: number, y1: number, x2: number, y2: number, rect: CalloutRect): boolean {
  const inside = (px: number, py: number) => px >= rect.x1 && px <= rect.x2 && py >= rect.y1 && py <= rect.y2;
  if (inside(x1, y1) || inside(x2, y2)) return true;
  const edges: [number, number, number, number][] = [
    [rect.x1, rect.y1, rect.x2, rect.y1],
    [rect.x2, rect.y1, rect.x2, rect.y2],
    [rect.x2, rect.y2, rect.x1, rect.y2],
    [rect.x1, rect.y2, rect.x1, rect.y1],
  ];
  return edges.some(([ex1, ey1, ex2, ey2]) => segmentsCross(x1, y1, x2, y2, ex1, ey1, ex2, ey2));
}

function segmentsCross(ax1: number, ay1: number, ax2: number, ay2: number, bx1: number, by1: number, bx2: number, by2: number): boolean {
  const orient = (px: number, py: number, qx: number, qy: number, rx: number, ry: number) =>
    Math.sign((qx - px) * (ry - py) - (qy - py) * (rx - px));
  return (
    orient(ax1, ay1, ax2, ay2, bx1, by1) !== orient(ax1, ay1, ax2, ay2, bx2, by2)
    && orient(bx1, by1, bx2, by2, ax1, ay1) !== orient(bx1, by1, bx2, by2, ax2, ay2)
  );
}

function drawDestinationSummary(parent: SVGElement, route: Route, routeEndX: number, routeEndY: number, destinationClearance: number, canvasWidth: number, canvasHeight: number, legendY: number, scaleBoxY: number, theme: DiagramTheme): void {
  const horizontalText = `H ${Math.round(route.computed.totalLengthM)}m`;
  const verticalText = `V ${Math.round(route.computed.totalVerticalM)}m`;
  const blockWidth = Math.max(textWidth(horizontalText, 12), textWidth(verticalText, 12)) + 20;
  const blockHeight = 44;
  const framePadding = 12;
  const safeRight = canvasWidth - 20 - framePadding;
  const safeBottom = Math.min(canvasHeight - 20 - framePadding, Math.min(legendY, scaleBoxY) - framePadding);
  const position = route.meta.destinationMetricLabelPosition;
  let left = routeEndX + (destinationClearance > 0 ? destinationClearance + 12 : 28);
  let top = routeEndY - blockHeight / 2;
  if (position !== "right") {
    left = routeEndX - blockWidth / 2;
    top = position === "above" ? routeEndY - 12 - blockHeight : routeEndY + 12;
  }
  left = constrain(left, framePadding, Math.max(framePadding, safeRight - blockWidth));
  top = constrain(top, framePadding, Math.max(framePadding, safeBottom - blockHeight));
  parent.appendChild(rect(left, top, blockWidth, blockHeight, { fill: "rgba(255,255,255,0.88)", stroke: theme.frame, "stroke-width": 1, rx: 8 }));
  parent.appendChild(text(horizontalText, left + 10, top + 17, { "font-size": 12, fill: theme.ink, "text-anchor": "start", "font-weight": 750 }));
  parent.appendChild(text(verticalText, left + 10, top + 33, { "font-size": 12, fill: theme.ink, "text-anchor": "start", "font-weight": 750 }));
}

function drawGrid(parent: SVGElement, canvasWidth: number, canvasHeight: number, gridWidthPx: number, gridHeightPx: number, theme: DiagramTheme): void {
  for (let x = 0; x <= canvasWidth; x += gridWidthPx) {
    parent.appendChild(line(x, 0, x, canvasHeight, { stroke: theme.grid, "stroke-width": 1 }));
  }
  for (let y = 0; y <= canvasHeight; y += gridHeightPx) {
    parent.appendChild(line(0, y, canvasWidth, y, { stroke: theme.grid, "stroke-width": 1 }));
  }
}

function drawScaleBox(parent: SVGElement, route: Route, x: number, y: number, gridW: number, gridH: number, theme: DiagramTheme): void {
  parent.appendChild(rect(x, y, gridW, gridH, { fill: "none", stroke: theme.muted, "stroke-width": 1.5, rx: 4 }));
  parent.appendChild(text(`${formatGridMeasure(route.meta.gridWidthM)}m`, x + gridW / 2, y + gridH + 12, { "font-size": 11, fill: theme.muted, "text-anchor": "middle" }));
  parent.appendChild(text(`${formatGridMeasure(route.meta.gridHeightM)}m`, x + gridW + 12, y + gridH / 2, { "font-size": 11, fill: theme.muted, "text-anchor": "start" }));
}

function drawLegend(parent: SVGElement, legendY: number, theme: DiagramTheme): void {
  const legend = group();
  parent.appendChild(legend);
  legend.appendChild(rect(90, legendY - 6, 740, 64, { fill: "rgba(255,255,255,0.92)", stroke: theme.frame, "stroke-width": 1, rx: 10 }));
  (["A", "B", "C", "D", "E", "F"] as Los[]).forEach((letter, index) => {
    const x = 122 + index * 46;
    legend.appendChild(rect(x, legendY + 16, 40, 22, { fill: theme.los[letter], rx: 5 }));
    legend.appendChild(text(letter, x + 20, legendY + 27, { "font-size": 12, fill: "#fff", "font-weight": 800, "text-anchor": "middle" }));
  });
  legend.appendChild(text("Level of service", 122, legendY + 50, { "font-size": 10, fill: theme.muted, "text-anchor": "start" }));
  legend.appendChild(rect(430, legendY + 15, 82, 10, { fill: "url(#shelter-hatch)", stroke: "none" }));
  legend.appendChild(text("Sheltered", 526, legendY + 20, { "font-size": 12, fill: theme.ink, "text-anchor": "start" }));
  legend.appendChild(rect(430, legendY + 34, 82, 12, { fill: hexToRgba(theme.airConditioned, 0.72), stroke: "none", rx: 4 }));
  legend.appendChild(text("Air-conditioned", 526, legendY + 40, { "font-size": 12, fill: theme.ink, "text-anchor": "start" }));
  drawIcon(legend, "bottleneck", 668, legendY + 20, theme, 20);
  legend.appendChild(text("Bottleneck", 690, legendY + 20, { "font-size": 12, fill: theme.ink, "text-anchor": "start" }));
  drawIcon(legend, "turnstiles", 668, legendY + 42, theme, 20);
  legend.appendChild(text("Turnstiles", 690, legendY + 42, { "font-size": 12, fill: theme.ink, "text-anchor": "start" }));
}

function drawLosBadge(parent: SVGElement, los: Los, x: number, y: number, theme: DiagramTheme, size: number): void {
  parent.appendChild(rect(x - size / 2, y - size / 2, size, size, { fill: theme.los[los], stroke: theme.ink, "stroke-width": 1.5, rx: 8 }));
  parent.appendChild(text(los, x, y + 1, { "font-size": 28, fill: "#fff", "font-weight": 800, "text-anchor": "middle" }));
}

function drawIcon(parent: SVGElement, marker: string, cx: number, cy: number, theme: DiagramTheme, size: number): void {
  const wrapper = group({ transform: `translate(${num(cx)} ${num(cy)})` });
  wrapper.appendChild(createMarkerIcon(marker, theme, size));
  parent.appendChild(wrapper);
}

function style(theme: DiagramTheme): SVGStyleElement {
  const node = el("style");
  node.textContent = `
    text { font-family: ${theme.fontFamily}; dominant-baseline: middle; letter-spacing: 0; }
    .diagram-description { fill: ${theme.muted}; }
  `;
  return node;
}

function defs(theme: DiagramTheme): SVGDefsElement {
  const node = el("defs");
  const pattern = el("pattern");
  pattern.setAttribute("id", "shelter-hatch");
  pattern.setAttribute("patternUnits", "userSpaceOnUse");
  pattern.setAttribute("width", "8");
  pattern.setAttribute("height", "8");
  pattern.appendChild(line(0, 8, 8, 0, { stroke: theme.sheltered, "stroke-width": 1.4, opacity: 0.34 }));
  node.appendChild(pattern);
  return node;
}

function el<K extends keyof SVGElementTagNameMap>(tag: K): SVGElementTagNameMap[K] {
  return document.createElementNS(NS, tag);
}

function group(attrs: Record<string, string | number> = {}): SVGGElement {
  const node = el("g");
  setAttrs(node, attrs);
  return node;
}

function rect(x: number, y: number, width: number, height: number, attrs: Record<string, string | number> = {}): SVGRectElement {
  const node = el("rect");
  setAttrs(node, { x, y, width, height, ...attrs });
  return node;
}

function line(x1: number, y1: number, x2: number, y2: number, attrs: Record<string, string | number> = {}): SVGLineElement {
  const node = el("line");
  setAttrs(node, { x1, y1, x2, y2, ...attrs });
  return node;
}

function circle(cx: number, cy: number, r: number, attrs: Record<string, string | number> = {}): SVGCircleElement {
  const node = el("circle");
  setAttrs(node, { cx, cy, r, ...attrs });
  return node;
}

function polygon(points: Point2[], attrs: Record<string, string | number> = {}): SVGPolygonElement {
  const node = el("polygon");
  setAttrs(node, { points: points.map(([x, y]) => `${num(x)},${num(y)}`).join(" "), ...attrs });
  return node;
}

function path(d: string, attrs: Record<string, string | number> = {}): SVGPathElement {
  const node = el("path");
  setAttrs(node, { d, ...attrs });
  return node;
}

function pathData(points: Point2[]): string {
  return points.map(([x, y], index) => `${index === 0 ? "M" : "L"} ${num(x)} ${num(y)}`).join(" ");
}

function text(value: string, x: number, y: number, attrs: Record<string, string | number> = {}): SVGTextElement {
  const node = el("text");
  node.textContent = value;
  setAttrs(node, { x, y, ...attrs });
  return node;
}

function title(value: string): SVGTitleElement {
  const node = el("title");
  node.textContent = value;
  return node;
}

function description(value: string): SVGDescElement {
  const node = el("desc");
  node.textContent = value;
  return node;
}

function setAttrs(node: SVGElement, attrs: Record<string, string | number>): void {
  Object.entries(attrs).forEach(([key, value]) => node.setAttribute(key, String(value)));
}

function adjustedCanvasSizeForRatio(width: number, height: number, ratioWidth: number, ratioHeight: number, gridW: number, gridH: number): [number, number] {
  if (width <= 0 || height <= 0 || ratioWidth <= 0 || ratioHeight <= 0) return [width, height];
  const targetRatio = ratioWidth / ratioHeight;
  const currentRatio = width / height;
  if (Math.abs(currentRatio - targetRatio) <= 0.001) return [width, height];
  if (currentRatio < targetRatio) return [expandedCanvasSize(width, height * targetRatio, gridW), height];
  return [width, expandedCanvasSize(height, width / targetRatio, gridH)];
}

function expandedCanvasSize(currentSize: number, desiredSize: number, gridSize: number): number {
  const neededExtra = Math.max(0, desiredSize - currentSize);
  if (neededExtra <= 0) return currentSize;
  if (gridSize <= 0) return Math.ceil(desiredSize);
  return currentSize + Math.ceil(neededExtra / gridSize) * gridSize;
}

function constrain(value: number, minValue: number, maxValue: number): number {
  return Math.min(Math.max(value, minValue), maxValue);
}

function textWidth(value: string, fontSize: number): number {
  return value.length * fontSize * 0.58;
}

function formatGridMeasure(value: number): string {
  return String(Number(value.toFixed(3)));
}

function num(value: number): string {
  const rounded = Math.round(value * 1000) / 1000;
  return (Math.abs(rounded) < 0.0005 ? 0 : rounded).toFixed(3).replace(/\.?0+$/, "");
}
