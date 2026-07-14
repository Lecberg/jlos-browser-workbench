import type { Analysis, Route } from "../domain/types";

// Plan coordinates are meters: x runs along the initial walking direction,
// z is the perpendicular plan axis (positive = right turn side), y is elevation.
export interface Point3 {
  x: number;
  y: number;
  z: number;
}

export interface PolylineSegment {
  index: number;
  start: Point3;
  end: Point3;
  bearingRad: number;
}

export interface Bounds3 {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
}

export interface RoutePolyline {
  points: Point3[];
  segments: PolylineSegment[];
  bounds: Bounds3;
}

export function routeTo3dPolyline(route: Route, analysis: Analysis): RoutePolyline {
  let bearing = 0;
  let x = 0;
  let z = 0;
  const startY = analysis.segments[0]?.startElevationM ?? 0;
  const points: Point3[] = [{ x: 0, y: startY, z: 0 }];
  const segments: PolylineSegment[] = [];

  analysis.segments.forEach((computed, index) => {
    bearing += ((route.segments[index]?.turnDeg ?? 0) * Math.PI) / 180;
    const start = points[points.length - 1];
    x += computed.lengthM * Math.cos(bearing);
    z += computed.lengthM * Math.sin(bearing);
    const end: Point3 = { x, y: computed.endElevationM, z };
    points.push(end);
    segments.push({ index, start, end, bearingRad: bearing });
  });

  return { points, segments, bounds: computeBounds(points) };
}

export function planPerpendicular(bearingRad: number): { x: number; z: number } {
  return { x: -Math.sin(bearingRad), z: Math.cos(bearingRad) };
}

function computeBounds(points: Point3[]): Bounds3 {
  const bounds: Bounds3 = { minX: 0, maxX: 0, minY: 0, maxY: 0, minZ: 0, maxZ: 0 };
  points.forEach((point, index) => {
    if (index === 0) {
      bounds.minX = bounds.maxX = point.x;
      bounds.minY = bounds.maxY = point.y;
      bounds.minZ = bounds.maxZ = point.z;
      return;
    }
    bounds.minX = Math.min(bounds.minX, point.x);
    bounds.maxX = Math.max(bounds.maxX, point.x);
    bounds.minY = Math.min(bounds.minY, point.y);
    bounds.maxY = Math.max(bounds.maxY, point.y);
    bounds.minZ = Math.min(bounds.minZ, point.z);
    bounds.maxZ = Math.max(bounds.maxZ, point.z);
  });
  return bounds;
}
