const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
describe("Incompatible package rebuild owner", () => {
  let view, pack, finishes, rebuilds;
  beforeEach(async (t) => {
    globalThis.attachToDOM(lumine.views.getView(lumine.workspace));
    await lumine.packages.activatePackage("incompatible-packages");
    finishes = [];
    pack = {
      name: "controlled-native-package",
      metadata: { version: "1.0.0" },
      incompatibleModules: [],
      isCompatible: () => false,
      getBuildFailureOutput: () => null,
      rebuild: t.mock.fn(
        () =>
          new Promise((resolve) => {
            finishes.push(resolve);
          }),
      ),
    };
    const originalGetLoadedPackages = lumine.packages.getLoadedPackages;
    const loaded = t.mock.method(
      lumine.packages,
      "getLoadedPackages",
      ((value) => () => {
        return value;
      })([pack]),
    );
    view = await lumine.workspace.open("lumine://incompatible-packages");
    loaded.mock.mockImplementation(originalGetLoadedPackages);
    rebuilds = t.mock.method(view, "rebuildIncompatiblePackages");
    await lumine.views.getNextUpdatePromise();
  });
  afterEach(async () => {
    for (const finish of finishes) finish({ code: 0, stderr: "" });
    await Promise.all(rebuilds.mock.calls.map((call) => call.result));
    if (!view.destroyed) view.destroy();
    await lumine.packages.deactivatePackage("incompatible-packages");
  });
  it("settles an accepted rebuild after actual pane closure without updating a destroyed view", async () => {
    const rebuilding = view.rebuildIncompatiblePackages();
    assert.equal(pack.rebuild.mock.callCount(), 1);
    await lumine.workspace.paneForItem(view).destroyItem(view, { force: true });
    assert.equal(view.destroyed, true);
    for (const finish of finishes) finish({ code: 0, stderr: "" });
    await assert.doesNotReject(rebuilding);
  });
  it("ignores a duplicate click while the first real rebuild is still pending", async () => {
    view.refs.rebuildButton.click();
    const first = rebuilds.mock.calls.at(0).result;
    view.refs.rebuildButton.click();
    assert.equal(pack.rebuild.mock.callCount(), 1);
    for (const finish of finishes) finish({ code: 0, stderr: "" });
    await first;
    await Promise.all(rebuilds.mock.calls.map((call) => call.result));
  });
  it("still renders completion and counts for the live view", async () => {
    const rebuilding = view.rebuildIncompatiblePackages();
    for (const finish of finishes) finish({ code: 0, stderr: "" });
    await rebuilding;
    await lumine.views.getNextUpdatePromise();
    assert.equal(view.rebuiltPackageCount, 1);
    assert.equal(view.rebuildInProgress, false);
    assert.ok(view.element.textContent.includes("1 of 1 packages were rebuilt successfully"));
  });
});
