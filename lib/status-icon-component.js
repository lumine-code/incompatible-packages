const etch = require("@lumine-code/etch");
const { dom } = etch;

module.exports = class StatusIconComponent {
  constructor({ count }) {
    this.count = count;
    etch.initialize(this);
  }

  update() {}

  render() {
    return dom(
      "status-bar-tile",
      { className: "incompatible-packages-status text text-error" },
      dom("span", {
        className: `icon ${lumine.icons.classNameFor("bug")}`,
        attributes: { "aria-hidden": "true" },
      }),
      dom("span", { className: "incompatible-packages-count" }, this.count),
    );
  }
};
