const { describe, beforeEach, it } = require("node:test");
const assert = require("node:assert/strict");
const { isDeepStrictEqual } = require("node:util");
const etch = require("@lumine-code/etch");
const IncompatiblePackagesComponent = require("../../lib/incompatible-packages-component");

describe("IncompatiblePackagesComponent", () => {
  let packages, etchScheduler;

  beforeEach(() => {
    etchScheduler = etch.getScheduler();

    packages = [
      {
        name: "incompatible-1",
        isCompatible() {
          return false;
        },
        rebuild: function () {
          return new Promise((resolve) => (this.resolveRebuild = resolve));
        },
        getBuildFailureOutput() {
          return null;
        },
        path: "/Users/joe/.lumine/packages/incompatible-1",
        metadata: {
          repository: "https://github.com/example/incompatible-1",
          version: "1.0.0",
        },
        incompatibleModules: [
          { name: "x", version: "1.0.0", error: "Expected version X, got Y" },
          { name: "y", version: "1.0.0", error: "Expected version X, got Z" },
        ],
      },
      {
        name: "incompatible-2",
        isCompatible() {
          return false;
        },
        rebuild() {
          return new Promise((resolve) => (this.resolveRebuild = resolve));
        },
        getBuildFailureOutput() {
          return null;
        },
        path: "/Users/joe/.lumine/packages/incompatible-2",
        metadata: {
          repository: "https://github.com/example/incompatible-2",
          version: "1.0.0",
        },
        incompatibleModules: [{ name: "z", version: "1.0.0", error: "Expected version X, got Y" }],
      },
      {
        name: "compatible",
        isCompatible() {
          return true;
        },
        rebuild() {
          throw new Error("Should not rebuild a compatible package");
        },
        getBuildFailureOutput() {
          return null;
        },
        path: "/Users/joe/.lumine/packages/b",
        metadata: {
          repository: "https://github.com/example/b",
          version: "1.0.0",
        },
        incompatibleModules: [],
      },
    ];
  });

  describe("when packages have not finished loading", () => {
    it("delays rendering incompatible packages until the end of the tick", async () => {
      let component = new IncompatiblePackagesComponent({
        getActivePackages: () => [],
        getLoadedPackages: () => packages,
      });
      let { element } = component;

      assert.deepEqual(element.querySelectorAll(".incompatible-package").length, 0);

      // A renderer frame can finish before the deferred Node package check.
      await new Promise(global.setImmediate);
      await etchScheduler.getNextUpdatePromise();

      assert.ok(element.querySelectorAll(".incompatible-package").length > 0);
    });
  });

  describe("when there are no incompatible packages", () => {
    it("does not render incompatible packages or the rebuild button", async () => {
      assert.equal(packages[2].isCompatible(), true);
      let compatiblePackages = [packages[2]];

      let component = new IncompatiblePackagesComponent({
        getActivePackages: () => compatiblePackages,
        getLoadedPackages: () => compatiblePackages,
      });
      let { element } = component;

      await etchScheduler.getNextUpdatePromise();

      assert.ok(element.querySelectorAll(".incompatible-package").length === 0);
      assert.equal(element.querySelector("button"), null);
    });
  });

  describe("when some packages previously failed to rebuild", () => {
    it("renders them with failed build status and error output", async () => {
      packages[1].getBuildFailureOutput = function () {
        return "The build failed";
      };

      let component = new IncompatiblePackagesComponent({
        getActivePackages: () => packages,
        getLoadedPackages: () => packages,
      });
      let { element } = component;

      await etchScheduler.getNextUpdatePromise();
      let packageElement = element.querySelector(".incompatible-package:nth-child(2)");

      assert.equal(packageElement.querySelector(".badge").textContent, "Rebuild Failed");
      assert.equal(packageElement.querySelector("pre").textContent, "The build failed");
    });
  });

  describe("when there are incompatible packages", () => {
    it("renders incompatible packages and the rebuild button", async () => {
      let component = new IncompatiblePackagesComponent({
        getActivePackages: () => packages,
        getLoadedPackages: () => packages,
      });
      let { element } = component;

      await etchScheduler.getNextUpdatePromise();

      assert.deepEqual(element.querySelectorAll(".incompatible-package").length, 2);
      assert.notEqual(element.querySelector("button"), null);
    });

    describe('when the "Rebuild All" button is clicked', () => {
      it("rebuilds every incompatible package, updating each package's view with status", async () => {
        let component = new IncompatiblePackagesComponent({
          getActivePackages: () => packages,
          getLoadedPackages: () => packages,
        });
        let { element } = component;
        globalThis.attachToDOM(element);

        await etchScheduler.getNextUpdatePromise();

        component.refs.rebuildButton.dispatchEvent(new CustomEvent("click", { bubbles: true }));
        await etchScheduler.getNextUpdatePromise(); // view update

        assert.equal(component.refs.rebuildButton.disabled, true);

        assert.notEqual(packages[0].resolveRebuild, undefined);

        assert.equal(
          element.querySelector(".incompatible-package:nth-child(1) .badge").textContent,
          "Rebuilding",
        );
        assert.equal(element.querySelector(".incompatible-package:nth-child(2) .badge"), null);

        packages[0].resolveRebuild({ code: 0 }); // simulate rebuild success
        await etchScheduler.getNextUpdatePromise(); // view update

        assert.notEqual(packages[1].resolveRebuild, undefined);

        assert.equal(
          element.querySelector(".incompatible-package:nth-child(1) .badge").textContent,
          "Rebuild Succeeded",
        );
        assert.equal(
          element.querySelector(".incompatible-package:nth-child(2) .badge").textContent,
          "Rebuilding",
        );

        packages[1].resolveRebuild({
          code: 12,
          stderr: "This is an error from the test!",
        }); // simulate rebuild failure
        await etchScheduler.getNextUpdatePromise(); // view update

        assert.equal(
          element.querySelector(".incompatible-package:nth-child(1) .badge").textContent,
          "Rebuild Succeeded",
        );
        assert.equal(
          element.querySelector(".incompatible-package:nth-child(2) .badge").textContent,
          "Rebuild Failed",
        );
        assert.equal(
          element.querySelector(".incompatible-package:nth-child(2) pre").textContent,
          "This is an error from the test!",
        );
      });

      it("displays a prompt to reload the editor when the packages finish rebuilding", async (t) => {
        let component = new IncompatiblePackagesComponent({
          getActivePackages: () => packages,
          getLoadedPackages: () => packages,
        });
        let { element } = component;
        globalThis.attachToDOM(element);
        await etchScheduler.getNextUpdatePromise(); // view update

        component.refs.rebuildButton.dispatchEvent(new CustomEvent("click", { bubbles: true }));
        packages[0].resolveRebuild({ code: 0 });
        await new Promise(global.setImmediate);
        packages[1].resolveRebuild({ code: 0 });

        await etchScheduler.getNextUpdatePromise(); // view update

        assert.notEqual(component.refs.reloadButton, undefined);
        assert.match(element.querySelector(".alert").textContent, /2 of 2/);

        t.mock.method(lumine.window, "reload", () => {});
        component.refs.reloadButton.dispatchEvent(new CustomEvent("click", { bubbles: true }));
        assert.ok(lumine.window.reload.mock.callCount() > 0);
      });
    });

    describe('when the "Package Settings" button is clicked', () => {
      it("opens the settings panel for the package", async (t) => {
        let component = new IncompatiblePackagesComponent({
          getActivePackages: () => packages,
          getLoadedPackages: () => packages,
        });
        let { element } = component;
        globalThis.attachToDOM(element);

        await etchScheduler.getNextUpdatePromise();

        t.mock.method(lumine.workspace, "open", () => {});
        element
          .querySelector(".incompatible-package:nth-child(2) button")
          .dispatchEvent(new CustomEvent("click", { bubbles: true }));
        assert.ok(
          lumine.workspace.open.mock.calls.some((call) =>
            isDeepStrictEqual(call.arguments, ["lumine://config/packages/incompatible-2"]),
          ),
        );
      });
    });
  });
});
