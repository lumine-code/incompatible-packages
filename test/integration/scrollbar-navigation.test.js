const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
describe("incompatible package report scrollbar navigation", () => {
  let view, bind;

  beforeEach((t) => {
    bind = t.mock.method(lumine.scrollbars, "bindNavigation");
    const Component = require("../../lib/incompatible-packages-component");
    view = new Component(lumine.packages, {
      state: {
        views: new Set(),
        rebuildStatuses: new Map(),
        rebuildFailureOutputs: new Map(),
        rebuildInProgress: false,
        rebuiltPackageCount: 0,
        loaded: false,
        incompatiblePackages: [],
        populateHandle: null,
      },
    });
    globalThis.attachToDOM(view.element);
  });

  afterEach(() => view.destroy());

  it("keeps one navigation owner when loading changes to the report", async (t) => {
    const scrollport = view.element;
    view.loaded = true;
    await view.updateViews();
    assert.equal(view.element, scrollport);
    assert.deepEqual(
      bind.mock.calls.map((call) => call.arguments),
      [[scrollport, { wheel: true }]],
    );
    const reveal = t.mock.method(lumine.scrollbars, "reveal", () => {});
    lumine.commands.dispatch(scrollport, "core:page-down");
    assert.deepEqual(
      reveal.mock.calls.map((call) => call.arguments),
      [[scrollport]],
    );
    reveal.mock.resetCalls();
    await view.updateViews();
    assert.equal(reveal.mock.callCount(), 0);
  });

  it("disposes the report's commands and scoped bindings", () => {
    const binding = bind.mock.calls.at(-1).result;
    view.destroy();
    assert.equal(binding.disposed, true);
    assert.equal(view.element.hasAttribute("data-lumine-scroll-navigation"), false);
  });
});
