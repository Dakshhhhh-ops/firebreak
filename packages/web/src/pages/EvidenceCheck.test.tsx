import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import type { Incident } from "../../../sdk/src/firebreak";
import { Evidence } from "./EvidenceCheck";

const incident = (id: number, evidence_hash?: Uint8Array) =>
  ({ id, opened_ts: 1_798_060_000n, evidence_hash }) as unknown as Incident;

test("is offered only for incidents that have a hash", () => {
  expect(renderToStaticMarkup(<Evidence engine="E" incidents={[incident(1), incident(2)]} />)).toBe("");
  const html = renderToStaticMarkup(<Evidence engine="E" incidents={[incident(3, new Uint8Array(32)), incident(2)]} />);
  expect(html).toContain("Check incident 3");
  expect(html).not.toContain("Check incident 2");
});
