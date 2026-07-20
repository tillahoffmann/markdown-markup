// Keeps the review-mark hover tooltip (.mm-tip) inside the preview viewport.
// The tooltip is CSS-positioned below-and-left-aligned to its mark; for a mark
// near the right (or bottom) edge that overflows off-screen. This nudges it back
// into view on hover. Purely presentational DOM work — no network, no commands.
(function () {
  "use strict";

  var MARGIN = 8; // keep this many px between the tooltip and the viewport edge

  function place(tip) {
    // Reset to the CSS default, then measure and correct.
    tip.style.left = "0px";
    tip.style.right = "auto";
    tip.style.top = "";
    tip.style.bottom = "auto";

    var rect = tip.getBoundingClientRect();
    if (!rect.width) {
      return; // not visible yet
    }

    // Horizontal: pull left if it runs past the right edge, then guard the left edge.
    var overRight = rect.right - (window.innerWidth - MARGIN);
    if (overRight > 0) {
      tip.style.left = -overRight + "px";
    }
    var afterX = tip.getBoundingClientRect();
    if (afterX.left < MARGIN) {
      tip.style.left = parseFloat(tip.style.left) + (MARGIN - afterX.left) + "px";
    }

    // Vertical: if it would spill past the bottom, flip it above the mark.
    var afterY = tip.getBoundingClientRect();
    if (afterY.bottom > window.innerHeight - MARGIN) {
      tip.style.top = "auto";
      tip.style.bottom = "1.6em";
    }
  }

  document.addEventListener("mouseover", function (e) {
    var target = e.target;
    var mark = target && target.closest ? target.closest(".mm-mark") : null;
    if (!mark) {
      return;
    }
    var tip = mark.querySelector(".mm-tip");
    if (!tip || tip.contains(target)) {
      return; // no tooltip, or we're hovering inside the tooltip itself
    }
    place(tip);
    // Run again next frame in case :hover hadn't laid the tooltip out yet.
    requestAnimationFrame(function () {
      place(tip);
    });
  });
})();
