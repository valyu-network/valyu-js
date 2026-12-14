/** Tests conflicts, suggestions, dismissed and the task list filter. */

import { Valyu } from "../src/index";

function makeClient(data: any = { ok: true }) {
  const valyu = new Valyu("val_test");
  const res = { data, headers: {}, status: 200 };
  const get = jest.fn().mockResolvedValue(res);
  const put = jest.fn().mockResolvedValue(res);
  const post = jest.fn().mockResolvedValue(res);
  (valyu as any).client = { get, post, put, patch: jest.fn(), delete: jest.fn() };
  return { valyu, get, put, post };
}

const BASE = "https://api.valyu.ai/v1/workflows";

describe("workflows.runs.conflicts", () => {
  it("reads a page with limit, cursor and status", async () => {
    const page = { step: "check", attempt: 1, conflicts: [{ id: "c1", status: "open" }], conflict_summary: { open: 1 }, total: 1, next_cursor: "n2", conflicts_available: true };
    const { valyu, get } = makeClient(page);
    const r: any = await valyu.workflows.runs.conflicts("wfr_1", "check", { limit: 10, cursor: "n1", status: "open" });
    expect(get.mock.calls[0][0]).toBe(`${BASE}/runs/wfr_1/steps/check/conflicts?limit=10&cursor=n1&status=open`);
    expect(r.next_cursor).toBe("n2");
    expect(r.conflicts).toHaveLength(1);
  });

  it("sends no query without options", async () => {
    const { valyu, get } = makeClient({});
    await valyu.workflows.runs.conflicts("wfr_1", "check");
    expect(get.mock.calls[0][0]).toBe(`${BASE}/runs/wfr_1/steps/check/conflicts`);
  });
});

describe("workflows.definitions: dismissed", () => {
  it("sends dismissed on both layout routes and leaves it out otherwise", async () => {
    const { valyu, put } = makeClient({ name: "w", version: 1, layout: {}, dismissed: {} });
    await valyu.workflows.definitions.setLayout("w", { layout: { a: { x: 1, y: 2 } }, dismissed: { "a:verify_suggested": "k1" } });
    expect(put.mock.calls[0][1]).toEqual({ layout: { a: { x: 1, y: 2 } }, dismissed: { "a:verify_suggested": "k1" } });
    await valyu.workflows.definitions.canonical.setLayout("w", { layout: {}, dismissed: {} });
    expect(put.mock.calls[1][1]).toEqual({ layout: {}, dismissed: {} });
    await valyu.workflows.definitions.setLayout("w", { layout: {} });
    expect(put.mock.calls[2][1]).toEqual({ layout: {} });
  });
});

describe("deepresearch.list: excludeWorkflowTasks", () => {
  it("sends the filter only when set", async () => {
    const { valyu, get } = makeClient([]);
    await valyu.deepresearch.list({ limit: 5, excludeWorkflowTasks: true });
    expect(get.mock.calls[0][0]).toBe("https://api.valyu.ai/v1/deepresearch/list?limit=5&exclude_workflow_tasks=true");
    await valyu.deepresearch.list({ limit: 5 });
    expect(get.mock.calls[1][0]).toBe("https://api.valyu.ai/v1/deepresearch/list?limit=5");
  });
});
