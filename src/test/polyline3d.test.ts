import { describe, expect, it } from "vitest";
import { sampleRoutes } from "../data/samples";
import { analyzeRoute } from "../domain/model";
import { routeTo3dPolyline } from "../renderer/polyline3d";

function analyzedRoute(segments: Record<string, unknown>[]) {
  return analyzeRoute({
    startLevel: "GF",
    levels: [
      { label: "GF", elevationM: 0 },
      { label: "L1", elevationM: 5 },
    ],
    origin: { type: "bus" },
    segments,
  });
}

describe("routeTo3dPolyline", () => {
  it("keeps a straight route on the initial plan axis", () => {
    const { route, analysis } = analyzedRoute([
      { lengthM: 10 },
      { lengthM: 15 },
    ]);
    const polyline = routeTo3dPolyline(route, analysis);

    expect(polyline.points).toHaveLength(3);
    const end = polyline.points[2];
    expect(end.x).toBeCloseTo(25);
    expect(end.z).toBeCloseTo(0);
  });

  it("accumulates plan bearing from turnDeg", () => {
    const { route, analysis } = analyzedRoute([
      { lengthM: 10 },
      { lengthM: 10, turnDeg: 90 },
      { lengthM: 10, turnDeg: 90 },
    ]);
    const polyline = routeTo3dPolyline(route, analysis);

    const afterTurn = polyline.points[2];
    expect(afterTurn.x).toBeCloseTo(10);
    expect(afterTurn.z).toBeCloseTo(10);

    const end = polyline.points[3];
    expect(end.x).toBeCloseTo(0);
    expect(end.z).toBeCloseTo(10);
  });

  it("takes elevations from the computed segment analysis", () => {
    const { route, analysis } = analyzedRoute([
      { lengthM: 10 },
      { lengthM: 20, targetLevel: "L1" },
      { lengthM: 5 },
    ]);
    const polyline = routeTo3dPolyline(route, analysis);

    expect(polyline.points[0].y).toBeCloseTo(0);
    expect(polyline.points[2].y).toBeCloseTo(5);
    expect(polyline.points[3].y).toBeCloseTo(5);
    expect(polyline.bounds.maxY).toBeCloseTo(5);
  });

  it("clamps out-of-range turn values during normalization", () => {
    const { route } = analyzedRoute([
      { lengthM: 10, turnDeg: 720 },
      { lengthM: 10, turnDeg: "not a number" },
    ]);
    expect(route.segments[0].turnDeg).toBe(180);
    expect(route.segments[1].turnDeg).toBe(0);
  });

  it("builds a polyline for every bundled sample route", () => {
    sampleRoutes.forEach((sample) => {
      const { route, analysis } = analyzeRoute(sample.route);
      const polyline = routeTo3dPolyline(route, analysis);
      expect(polyline.points).toHaveLength(route.segments.length + 1);
      expect(polyline.segments).toHaveLength(route.segments.length);
      expect(Number.isFinite(polyline.bounds.maxX)).toBe(true);
    });
  });
});
