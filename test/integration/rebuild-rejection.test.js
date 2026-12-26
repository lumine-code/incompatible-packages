const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

describe("Incompatible Packages rejected rebuilds", () => {
  let view, directory, temporary, packs;
  beforeEach(async (t) => {
    for (const method of ["openExternal", "openPath", "showItemInFolder", "openApplication"])
      t.mock.method(lumine.shell, method, async () => {});
    t.mock.method(lumine.application, "openWindow", async () => {});
    temporary = fs.realpathSync.native(os.tmpdir());
    directory = fs.realpathSync.native(fs.mkdtempSync(path.join(temporary, "rebuild-owned-")));
    packs = [];
    for (const name of ["owned-rebuild-first", "owned-rebuild-second"]) {
      const target = path.join(directory, name);
      fs.mkdirSync(target);
      fs.writeFileSync(
        path.join(target, "package.json"),
        JSON.stringify({ name, version: "1.0.0", main: "main.js", engines: { lumine: "^1.0.0" } }),
      );
      fs.writeFileSync(path.join(target, "main.js"), "module.exports = {};\n");
      const pack = lumine.packages.loadPackage(target);
      t.mock.method(pack, "isCompatible", () => false);
      pack.incompatibleModules = [];
      t.mock.method(pack, "runRebuildProcess", (finish) =>
        finish({ code: 0, stdout: "", stderr: "" }),
      );
      packs.push(pack);
    }
    globalThis.attachToDOM(lumine.workspace.getElement());
    await lumine.packages.activatePackage("incompatible-packages");
    t.mock.method(lumine.packages, "getLoadedPackages", () => packs);
    view = await lumine.workspace.open("lumine://incompatible-packages");
    await lumine.views.getNextUpdatePromise();
  });
  afterEach(async () => {
    await view?.destroy();
    await lumine.packages.unloadPackage("incompatible-packages");
    for (const pack of packs) await lumine.packages.unloadPackage(pack.name);
    await lumine.fileWatchClient.settlePendingTeardown();
    if (
      path.dirname(fs.realpathSync.native(directory)) !== temporary ||
      !path.basename(directory).startsWith("rebuild-owned-")
    )
      throw Error("Unsafe rebuild fixture cleanup");
    fs.rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  });
  it("reports a rejected real Package rebuild and still rebuilds the next package", async () => {
    packs[0].runRebuildProcess.mock.mockImplementation(() => {
      throw new Error("Owned process construction failure");
    });
    await assert.doesNotReject(view.rebuildIncompatiblePackages());
    await require("@lumine-code/etch").update(view);
    assert.equal(packs[1].runRebuildProcess.mock.callCount(), 1);
    assert.equal(view.rebuildInProgress, false);
    assert.equal(view.rebuiltPackageCount, 1);
    assert.equal(
      view.element.querySelector(".incompatible-package .badge").textContent,
      "Rebuild Failed",
    );
    assert.ok(
      view.element
        .querySelector(".incompatible-package pre")
        .textContent.includes("Owned process construction failure"),
    );
  });
  it("allows an ordinary later retry after every first rebuild rejects", async () => {
    for (const pack of packs)
      pack.runRebuildProcess.mock.mockImplementation(() => {
        throw new Error("Owned failed attempt");
      });
    await assert.doesNotReject(view.rebuildIncompatiblePackages());
    await require("@lumine-code/etch").update(view);
    assert.equal(view.refs.rebuildButton.disabled, false);
    for (const pack of packs)
      pack.runRebuildProcess.mock.mockImplementation((finish) =>
        finish({ code: 0, stdout: "", stderr: "" }),
      );
    await view.rebuildIncompatiblePackages();
    await require("@lumine-code/etch").update(view);
    assert.equal(view.rebuiltPackageCount, 2);
    assert.ok(view.element.textContent.includes("2 of 2"));
  });
  it("keeps ordinary successful real Package rebuilds working", async () => {
    await view.rebuildIncompatiblePackages();
    await require("@lumine-code/etch").update(view);
    assert.equal(view.rebuiltPackageCount, 2);
    assert.equal(view.rebuildInProgress, false);
    assert.ok(view.element.textContent.includes("2 of 2"));
  });
});
