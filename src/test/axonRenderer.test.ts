import { describe, expect, it } from "vitest";
import { sampleRoutes } from "../data/samples";
import { analyzeRoute } from "../domain/model";
import { renderRouteAxonSvg } from "../renderer/axonRenderer";

describe("axonometric SVG renderer", () => {
  it("renders an inline 3D SVG diagram for the default sample", () => {
    const { route, analysis } = analyzeRoute(sampleRoutes[0].route);
    const svg = renderRouteAxonSvg(route, analysis);
    const serialized = new XMLSerializer().serializeToString(svg);

    expect(svg.tagName.toLowerCase()).toBe("svg");
    expect(Number(svg.getAttribute("width"))).toBeGreaterThan(900);
    expect(serialized).toContain("JLOS 3D route diagram");
    expect(serialized).toContain("shelter-hatch");
    expect(serialized).not.toContain("data:image/png;base64");
  });

  it("renders every bundled sample without throwing", () => {
    sampleRoutes.forEach((sample) => {
      const { route, analysis } = analyzeRoute(sample.route);
      expect(() => renderRouteAxonSvg(route, analysis)).not.toThrow();
    });
  });
});
