const { describe, beforeEach, it } = require("node:test");
const assert = require("node:assert/strict");
const { isDeepStrictEqual } = require("node:util");
const path = require("path");
const { createRequire } = require("node:module");
let IncompatiblePackagesComponent, StatusIconComponent;

// Falls back to the bottom panels when no footer panel holds the status bar.
function findStatusBar() {
  if (typeof lumine.workspace.getFooterPanels === "function") {
    const footerPanels = lumine.workspace.getFooterPanels();
    if (footerPanels.length > 0) {
      return footerPanels[0].getItem();
    }
  }

  return lumine.workspace.getBottomPanels()[0].getItem();
}

function findStatusBarIcon(statusBar) {
  return statusBar
    .getRightTiles()
    .map((tile) => tile.getItem())
    .find((item) => item.element?.classList.contains("incompatible-packages-status"));
}

describe("Incompatible packages", () => {
  let statusBar;

  beforeEach(async () => {
    lumine.views.getView(lumine.workspace);

    await lumine.packages.activatePackage("status-bar");

    statusBar = findStatusBar();
  });

  describe("when there are packages with incompatible native modules", () => {
    beforeEach(async (t) => {
      let incompatiblePackage = lumine.packages.loadPackage(
        path.join(__dirname, "../fixtures", "incompatible-package"),
      );
      t.mock.method(incompatiblePackage, "isCompatible", () => false);
      incompatiblePackage.compatible = false;
      incompatiblePackage.incompatibleModules = [];
      const pack = await lumine.packages.activatePackage("incompatible-packages");
      const requireActive = createRequire(path.join(pack.path, "package.json"));
      IncompatiblePackagesComponent = requireActive("./lib/incompatible-packages-component");
      StatusIconComponent = requireActive("./lib/status-icon-component");

      await conditionPromise(() => findStatusBarIcon(statusBar));
    });

    it("adds an icon to the status bar", () => {
      const statusBarIcon = findStatusBarIcon(statusBar);
      assert.equal(statusBarIcon.constructor, StatusIconComponent);
    });

    it("exposes the report in the context menu and leaves right-click free", (t) => {
      const element = findStatusBarIcon(statusBar).element;
      const menu = lumine.contextMenu.templateForElement(element);
      assert.deepEqual(
        menu.map((item) => item.command),
        ["incompatible-packages:view"],
      );
      const [tooltip] = lumine.tooltips.findTooltips(element);
      assert.equal(tooltip.options.keyBindingCommand, "incompatible-packages:view");
      assert.equal(tooltip.options.keyBindingExtra, undefined);
      assert.ok(tooltip.getTitle().includes("Click to view the report."));
      const dispatch = t.mock.method(lumine.commands, "dispatch", () => {});
      element.dispatchEvent(new MouseEvent("click", { button: 2 }));
      assert.equal(dispatch.mock.callCount(), 0);
      element.click();
      assert.ok(
        ((calls, expected) => calls.some((call) => isDeepStrictEqual(call.arguments, expected)))(
          dispatch.mock.calls,
          [element, menu[0].command],
        ),
      );
    });

    describe("clicking the icon", () => {
      it("displays the incompatible packages view in a pane", async () => {
        const statusBarIcon = findStatusBarIcon(statusBar);
        statusBarIcon.element.dispatchEvent(new MouseEvent("click"));

        let activePaneItem;
        await conditionPromise(() => (activePaneItem = lumine.workspace.getActivePaneItem()));

        assert.equal(activePaneItem.constructor, IncompatiblePackagesComponent);
      });

      it("closes the view when the package is deactivated", async () => {
        const statusBarIcon = findStatusBarIcon(statusBar);
        statusBarIcon.element.dispatchEvent(new MouseEvent("click"));
        let item;
        await conditionPromise(() => {
          item = lumine.workspace.getActivePaneItem();
          return item instanceof IncompatiblePackagesComponent;
        });

        await lumine.packages.deactivatePackage("incompatible-packages");

        assert.equal(lumine.workspace.paneForItem(item), undefined);
      });
    });
  });

  describe("when there are no packages with incompatible native modules", () => {
    beforeEach(async () => {
      await lumine.packages.activatePackage("incompatible-packages");
    });

    it("does not add an icon to the status bar", () => {
      let statusBarItemClasses = statusBar.getRightTiles().map((tile) => tile.getItem().className);

      assert.ok(!statusBarItemClasses.includes("incompatible-packages"));
    });
  });
});
