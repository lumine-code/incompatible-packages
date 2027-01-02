const etch = require("@lumine-code/etch");
// Opening this small pane can be the first UI action in a fresh editor.
// Etch's direct DOM API keeps the JSX compiler off the opening path.
const { dom } = etch;
const { setImmediate: yieldToHost } = require("node:timers/promises");

const VIEW_URI = require("./view-uri");
const REBUILDING = "rebuilding";
const REBUILD_FAILED = "rebuild-failed";
const REBUILD_SUCCEEDED = "rebuild-succeeded";

const badges = new Map([
  [REBUILDING, { style: "badge-info", icon: "gear", label: "Rebuilding" }],
  [REBUILD_SUCCEEDED, { style: "badge-success", icon: "check", label: "Rebuild Succeeded" }],
  [REBUILD_FAILED, { style: "badge-error", icon: "x", label: "Rebuild Failed" }],
]);

function iconClass(name) {
  return `icon ${lumine.icons.classNameFor(name)}`;
}

function nativeLoadFailure(pack) {
  return [pack.loadError, pack.activationError].find(
    (error) => error?.code === "ERR_DLOPEN_FAILED",
  );
}

module.exports = class IncompatiblePackagesComponent {
  static singletonKey = "incompatible-packages:main";

  constructor(packageManager, { state } = {}) {
    this.state = state || {
      views: new Set(),
      rebuildStatuses: new Map(),
      rebuildFailureOutputs: new Map(),
      rebuildInProgress: false,
      rebuiltPackageCount: 0,
      loaded: false,
      incompatiblePackages: [],
      checked: 0,
      errors: [],
    };
    for (const name of [
      "rebuildStatuses",
      "rebuildFailureOutputs",
      "rebuildInProgress",
      "rebuiltPackageCount",
      "loaded",
      "incompatiblePackages",
    ]) {
      Object.defineProperty(this, name, {
        get: () => this.state[name],
        set: (value) => {
          this.state[name] = value;
        },
      });
    }
    this.state.views.add(this);
    this.packageManager = packageManager;
    etch.initialize(this);
    this.scrollbarNavigation = lumine.scrollbars.bindNavigation(this.element, { wheel: true });

    if (!state) {
      // Restored surfaces share a single diagnostic. Opening the pane should
      // never wait for the filesystem or a native binding to load.
      const report = this.state;
      report.scan = new AbortController();
      report.retired = new WeakSet();
      report.unload = packageManager.onDidUnloadPackage?.((pack) => {
        report.retired.add(pack);
        if (report.pending?.pack === pack) report.pending.controller.abort();
      });
      report.ready = this.populateIncompatiblePackages(report.scan.signal);
      this.state.ready.catch((error) => {
        if (!this.state.scan.signal.aborted)
          lumine.notifications.addError("Unable to display the package compatibility report", {
            detail: error?.message ?? String(error),
          });
      });
    }

    this.handleClick = (event) => {
      if (event.target === this.refs.rebuildButton) {
        this.rebuildIncompatiblePackages();
      } else if (event.target === this.refs.reloadButton) {
        lumine.window.reload();
      } else if (event.target.classList.contains("view-settings")) {
        lumine.workspace.open(`lumine://config/packages/${event.target.package.name}`);
      }
    };
    this.element.addEventListener("click", this.handleClick);
  }

  update() {}

  canCopy() {
    return false;
  }

  getSingletonKey() {
    return IncompatiblePackagesComponent.singletonKey;
  }

  updateViews() {
    return Promise.all(Array.from(this.state.views, (view) => etch.update(view)));
  }

  whenReady() {
    return this.state.ready ?? Promise.resolve();
  }

  destroy() {
    if (this.destroyed) return this.destructionPromise;
    this.destroyed = true;
    this.scrollbarNavigation?.dispose();
    this.state.views.delete(this);
    if (this.state.views.size === 0) {
      this.state.unload?.dispose();
      this.state.scan?.abort();
      this.state.pending?.controller.abort();
    }
    this.element?.removeEventListener("click", this.handleClick);
    this.destructionPromise = etch.destroy(this);
    return this.destructionPromise;
  }

  render() {
    const panel = {
      className: "incompatible-packages padded native-key-bindings",
      tabIndex: -1,
      attributes: { "data-scrollbar-kind": "panel" },
    };
    if (!this.loaded) {
      const { checked, total } = this.state;
      const progress = total ? ` ${checked} of ${total} packages` : "";
      return dom(
        "div",
        panel,
        dom(
          "div",
          { className: "alert alert-info", role: "status" },
          "Checking native modules…" + progress,
        ),
      );
    }
    const { errors } = this.state;
    return dom(
      "div",
      panel,
      this.renderHeading(),
      errors?.length
        ? dom(
            "div",
            { className: `alert alert-warning ${iconClass("alert")}` },
            "The compatibility check was incomplete.",
            dom(
              "ul",
              null,
              errors.map(({ name, message }) => dom("li", null, `${name} — ${message}`)),
            ),
          )
        : null,
      dom(
        "div",
        null,
        this.incompatiblePackages.map((pack) => this.renderIncompatiblePackage(pack)),
      ),
    );
  }

  renderHeading() {
    const total = this.incompatiblePackages.length;
    if (!total) {
      if (this.state.errors?.length) return null;
      return dom(
        "div",
        { className: `alert alert-success ${iconClass("check")}` },
        "None of your packages contain incompatible native modules.",
      );
    }
    if (this.rebuiltPackageCount > 0) {
      const status =
        this.rebuiltPackageCount === total
          ? `alert-success ${iconClass("check")}`
          : `alert-warning ${iconClass("bug")}`;
      return dom(
        "div",
        { className: "alert " + status },
        `${this.rebuiltPackageCount} of ${total} packages were rebuilt successfully. Reload Lumine to activate them.`,
        dom("button", { ref: "reloadButton", className: "btn pull-right" }, "Reload Lumine"),
      );
    }
    return dom(
      "div",
      { className: `alert alert-danger ${iconClass("bug")}` },
      "Some installed packages contain native modules that could not be loaded.",
      dom(
        "button",
        { ref: "rebuildButton", className: "btn pull-right", disabled: this.rebuildInProgress },
        "Rebuild Packages",
      ),
    );
  }

  renderIncompatiblePackage(pack) {
    const status = this.rebuildStatuses.get(pack);
    const badge = badges.get(status);
    return dom(
      "div",
      { className: "incompatible-package" },
      badge
        ? dom(
            "div",
            { className: `badge pull-right ${badge.style} ${iconClass(badge.icon)}` },
            badge.label,
          )
        : null,
      dom(
        "button",
        { className: `btn view-settings ${iconClass("gear")} pull-right`, package: pack },
        "Package Settings",
      ),
      dom("h4", { className: "heading" }, `${pack.name} ${pack.metadata?.version ?? ""}`),
      status === REBUILD_FAILED
        ? dom("pre", null, this.rebuildFailureOutputs.get(pack) ?? "")
        : status
          ? null
          : this.renderIncompatibleModules(pack),
    );
  }

  renderIncompatibleModules(pack) {
    const failure = nativeLoadFailure(pack);
    if (!pack.incompatibleModules?.length && failure)
      return dom("pre", null, failure.message ?? String(failure));
    return dom(
      "ul",
      null,
      (pack.incompatibleModules ?? []).map((nativeModule) =>
        dom(
          "li",
          null,
          dom(
            "div",
            { className: iconClass("file-binary") },
            `${nativeModule.name}@${nativeModule.version || "unknown"} – `,
            dom("span", { className: "text-warning" }, String(nativeModule.error)),
          ),
        ),
      ),
    );
  }

  async populateIncompatiblePackages(signal) {
    const state = this.state;
    const record = (name, error) =>
      state.errors.push({ name, message: error?.message ?? String(error) });
    try {
      // Keep the original snapshot when opening an active workspace. A
      // restored report can be created before the first packages arrive.
      const current = this.packageManager.getActivePackages().length
        ? this.packageManager.getLoadedPackages()
        : null;
      if (!current || current.some((pack) => pack.compatible == null))
        await yieldToHost(undefined, { signal });
      signal.throwIfAborted();
      const packages = current ?? this.packageManager.getLoadedPackages();
      state.total = packages.length;
      let slice = performance.now();
      let lastProgress = slice;
      for (const pack of packages) {
        signal.throwIfAborted();
        try {
          let compatible;
          if (state.retired.has(pack)) {
            throw new Error("Package unloaded before inspection.");
          } else if (typeof pack.compatible === "boolean") {
            // The synchronous API returns this in-memory answer immediately.
            // Keep a warm report from flashing progress for one frame.
            compatible = pack.isCompatible();
          } else if (pack.checkCompatibility) {
            // Unloading one package retires only that check. Never load a
            // binding from the installation that took over its directory.
            const controller = new AbortController();
            state.pending = { pack, controller };
            compatible = await pack.checkCompatibility({ signal: controller.signal });
          } else {
            // Older editors have only the synchronous API. Leave a turn
            // between inspections so the report can still be closed.
            await yieldToHost(undefined, { signal });
            signal.throwIfAborted();
            if (state.retired.has(pack)) throw new Error("Package unloaded before inspection.");
            compatible = pack.isCompatible();
          }
          if (signal.aborted) return;
          if (state.retired.has(pack)) throw new Error("Package unloaded during inspection.");
          if (!compatible || nativeLoadFailure(pack)) {
            this.incompatiblePackages.push(pack);
            const output = pack.getBuildFailureOutput();
            if (output) {
              this.rebuildStatuses.set(pack, REBUILD_FAILED);
              this.rebuildFailureOutputs.set(pack, output);
            }
          }
        } catch (error) {
          if (signal.aborted) return;
          record(
            pack?.name ?? "Package",
            state.retired.has(pack) ? "Package unloaded during inspection." : error,
          );
        } finally {
          state.pending = null;
        }
        state.checked++;
        const now = performance.now();
        if (now - lastProgress >= 100 && state.checked < state.total) {
          lastProgress = now;
          const visible = [...state.views].filter(
            (view) => view.element.isConnected && view.element.style.display !== "none",
          );
          await Promise.all(visible.map((view) => etch.update(view)));
        }
        // A warm cache can settle many promises without yielding a paint.
        if (now - slice >= 3) {
          await yieldToHost(undefined, { signal });
          slice = performance.now();
        }
      }
    } catch (error) {
      if (signal.aborted) return;
      record("Packages", error);
    }
    if (signal.aborted) return;
    this.loaded = true;
    await this.updateViews();
  }

  async rebuildIncompatiblePackages() {
    if (this.destroyed || !this.loaded || this.rebuildInProgress) return;
    this.rebuildInProgress = true;
    let rebuiltPackageCount = 0;
    try {
      for (let pack of this.incompatiblePackages) {
        if (this.state.retired?.has(pack)) {
          this.rebuildFailureOutputs.set(
            pack,
            "Package unloaded. Reopen the report to check its replacement.",
          );
          this.setPackageStatus(pack, REBUILD_FAILED);
          continue;
        }
        this.setPackageStatus(pack, REBUILDING);
        let result;
        try {
          result = await pack.rebuild();
        } catch (error) {
          this.setRebuildFailureOutput(pack, error?.message ?? String(error));
          this.setPackageStatus(pack, REBUILD_FAILED);
          continue;
        }
        if (result.code === 0) {
          this.setPackageStatus(pack, REBUILD_SUCCEEDED);
          rebuiltPackageCount++;
        } else {
          this.setRebuildFailureOutput(pack, result.stderr);
          this.setPackageStatus(pack, REBUILD_FAILED);
        }
      }
    } finally {
      this.rebuildInProgress = false;
      this.rebuiltPackageCount = rebuiltPackageCount;
      this.updateViews();
    }
  }

  setPackageStatus(pack, status) {
    this.rebuildStatuses.set(pack, status);
    this.updateViews();
  }

  setRebuildFailureOutput(pack, output) {
    this.rebuildFailureOutputs.set(pack, output);
    this.updateViews();
  }

  getTitle() {
    return "Incompatible Packages";
  }

  getURI() {
    return VIEW_URI;
  }

  getIconName() {
    return "package";
  }

  serialize() {
    return { deserializer: "IncompatiblePackagesComponent" };
  }
};
