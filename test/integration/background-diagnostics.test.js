const assert = require("node:assert/strict");
const { describe, it } = require("node:test");
const Component = require("../../lib/incompatible-packages-component");

function fixture(name, checkCompatibility) {
  return {
    name,
    metadata: { version: "1.0.0" },
    incompatibleModules: [{ name: "test-binding", error: "fixture mismatch" }],
    checkCompatibility,
    getBuildFailureOutput: () => null,
    isCompatible() {
      assert.fail("Unexpected synchronous compatibility scan");
    },
  };
}

function open(t, packs, state) {
  const view = new Component(
    { getLoadedPackages: () => packs, getActivePackages: () => packs },
    { state },
  );
  t.after(() => view.destroy());
  globalThis.attachToDOM(view.element);
  return view;
}

describe("Background compatibility report", () => {
  it("uses a completed answer immediately when reopening the report", async (t) => {
    const scan = t.mock.fn();
    const pack = fixture("warm", scan);
    pack.compatible = false;
    pack.isCompatible = () => pack.compatible;
    const view = open(t, [pack]);
    assert.equal(view.loaded, true);
    await view.whenReady();
    assert.equal(scan.mock.callCount(), 0);
    assert.ok(view.element.querySelector(".incompatible-package"));
    assert.equal(view.element.querySelector('[role="status"]'), null);
  });

  it("opens before inspecting the first binding and keeps the pane usable until the last reply", async (t) => {
    const started = Promise.withResolvers();
    const gate = Promise.withResolvers();
    const check = t.mock.fn(() => {
      started.resolve();
      return gate.promise;
    });
    const pack = fixture("pending", check);
    const rebuild = (pack.rebuild = t.mock.fn());
    const view = open(t, [pack]);
    const root = view.element;
    assert.equal(check.mock.callCount(), 0);
    assert.equal(root.tabIndex, -1);
    assert.ok(root.querySelector('[role="status"]'));
    await started.promise;
    await new Promise(requestAnimationFrame);
    await view.rebuildIncompatiblePackages();
    assert.equal(rebuild.mock.callCount(), 0);
    assert.equal(view.loaded, false);
    assert.ok(!root.querySelector(".alert-success"));
    gate.resolve(false);
    await view.whenReady();
    assert.ok(view.element === root);
    assert.equal(view.loaded, true);
    assert.ok(root.querySelector(".incompatible-package"));
    assert.equal(root.querySelector('[role="status"]'), null);
  });

  it("reports failed checks without hiding incompatible packages or offering to rebuild an unchecked one", async (t) => {
    const broken = fixture("broken", async () => false);
    const unreadable = fixture("unreadable", async () => {
      throw new Error("Cannot list directory");
    });
    const fine = fixture("fine", async () => true);
    const view = open(t, [unreadable, broken, fine]);
    await view.whenReady();
    assert.equal(view.state.checked, 3);
    assert.equal(view.incompatiblePackages.length, 1);
    assert.ok(view.incompatiblePackages[0] === broken);
    assert.match(view.element.textContent, /unreadable.*Cannot list directory/);
    assert.match(view.element.textContent, /fixture mismatch/);
    const partial = open(t, [unreadable, fine]);
    await partial.whenReady();
    assert.ok(!partial.element.querySelector(".alert-success"));
    assert.ok(!partial.refs.rebuildButton);
  });

  it("keeps a native activation error even if the package has no discoverable optional bindings", async (t) => {
    const pack = fixture("known", async () => true);
    pack.activationError = Object.assign(new Error("Native startup failure"), {
      code: "ERR_DLOPEN_FAILED",
    });
    pack.incompatibleModules = [];
    const view = open(t, [pack]);
    await view.whenReady();
    assert.match(view.element.textContent, /Native startup failure/);
    assert.ok(view.incompatiblePackages[0] === pack);
  });

  it("cancels the last surface and ignores a late reply without starting the next package", async (t) => {
    const gate = Promise.withResolvers();
    const started = Promise.withResolvers();
    const check = t.mock.fn(({ signal }) => {
      started.resolve(signal);
      return gate.promise;
    });
    const next = t.mock.fn(async () => true);
    const packs = [fixture("first", check), fixture("second", next)];
    const view = open(t, packs);
    const signal = await started.promise;
    const other = open(t, packs, view.state);
    await view.destroy();
    assert.equal(signal.aborted, false);
    await other.destroy();
    assert.equal(signal.aborted, true);
    gate.resolve(false);
    await view.whenReady();
    assert.equal(check.mock.callCount(), 1);
    assert.equal(next.mock.callCount(), 0);
    assert.equal(view.incompatiblePackages.length, 0);
    assert.equal(view.loaded, false);
  });

  it("retires an unloaded package before loading its replacement and keeps checking the rest", async (t) => {
    const gate = Promise.withResolvers();
    const started = Promise.withResolvers();
    const original = fixture("original", ({ signal }) => {
      started.resolve(signal);
      return gate.promise;
    });
    const next = fixture("other", async () => false);
    const rebuild = (next.rebuild = t.mock.fn());
    const packs = [original, next];
    let unload,
      disposed = false;
    const view = new Component({
      getLoadedPackages: () => packs,
      getActivePackages: () => packs,
      onDidUnloadPackage(callback) {
        unload = callback;
        return {
          dispose() {
            disposed = true;
          },
        };
      },
    });
    t.after(() => view.destroy());
    const signal = await started.promise;
    unload(original);
    assert.equal(signal.aborted, true);
    gate.resolve(false);
    await view.whenReady();
    assert.equal(view.incompatiblePackages.length, 1);
    assert.ok(view.incompatiblePackages[0] === next);
    assert.match(view.element.textContent, /original.*unloaded/);
    unload(next);
    await view.rebuildIncompatiblePackages();
    assert.equal(rebuild.mock.callCount(), 0);
    await view.destroy();
    assert.equal(disposed, true);
  });

  it("lets a surviving surface finish the original check", async (t) => {
    const gate = Promise.withResolvers();
    const check = t.mock.fn(() => gate.promise);
    const packs = [fixture("shared", check)];
    const first = open(t, packs);
    const other = open(t, packs, first.state);
    await first.destroy();
    gate.resolve(false);
    await other.whenReady();
    assert.equal(check.mock.callCount(), 1);
    assert.ok(other.element.querySelector(".incompatible-package"));
  });

  it("yields between packages on an older editor with only the synchronous API", async (t) => {
    const order = [];
    const a = fixture("first"),
      b = fixture("second");
    a.isCompatible = () => {
      order.push("first");
      setImmediate(() => order.push("turn"));
      return true;
    };
    b.isCompatible = () => {
      order.push("second");
      return false;
    };
    const view = open(t, [a, b]);
    assert.deepEqual(order, []);
    await view.whenReady();
    assert.deepEqual(order, ["first", "turn", "second"]);
    assert.ok(view.incompatiblePackages[0] === b);
  });
});
