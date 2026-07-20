// Injected into VS Code's Markdown preview (contributes."markdown.previewScripts").
//
// On a text selection it shows a floating "Comment" button. The button is an
// anchor whose href is a `command:` URI carrying the selected text + a source-line
// hint (from VS Code's scroll-sync `data-line` attributes) + a little surrounding
// context. Clicking runs `markdown-markup.addFromPreview` in the extension host,
// which locates the text in the source and wraps it with a mark.
//
// This is how we get selection info *out* of the sandboxed preview without the
// (unavailable) postMessage channel: the command URI's arguments are the channel,
// and we fill them from window.getSelection() at selection time.
//
// Requires a trusted workspace / a preview security level that allows command links.
(function () {
  "use strict";

  var BUTTON_ID = "mm-add-comment-button";
  var CONTEXT_CHARS = 24;

  function previewSource() {
    var el = document.getElementById("vscode-markdown-preview-data");
    if (!el) {
      return undefined;
    }
    try {
      var settings = JSON.parse(el.getAttribute("data-settings") || "{}");
      return settings.source;
    } catch (e) {
      return undefined;
    }
  }

  // Nearest ancestor carrying a source-line number (VS Code adds these for sync).
  function nearestLine(node) {
    var el = node && node.nodeType === 1 ? node : node && node.parentElement;
    while (el) {
      if (el.hasAttribute && el.hasAttribute("data-line")) {
        var n = parseInt(el.getAttribute("data-line"), 10);
        return isNaN(n) ? undefined : n;
      }
      el = el.parentElement;
    }
    return undefined;
  }

  function contextAround(range) {
    var before = "";
    var after = "";
    try {
      if (range.startContainer.nodeType === 3) {
        var s = range.startContainer.textContent;
        before = s.slice(Math.max(0, range.startOffset - CONTEXT_CHARS), range.startOffset);
      }
      if (range.endContainer.nodeType === 3) {
        var e = range.endContainer.textContent;
        after = e.slice(range.endOffset, range.endOffset + CONTEXT_CHARS);
      }
    } catch (err) {
      /* best effort */
    }
    return { before: before, after: after };
  }

  function removeButton() {
    var b = document.getElementById(BUTTON_ID);
    if (b) {
      b.remove();
    }
  }

  function showButton(sel) {
    var text = sel.toString();
    if (!text || !text.trim()) {
      removeButton();
      return;
    }
    var range = sel.getRangeAt(0);
    var rect = range.getBoundingClientRect();
    var ctx = contextAround(range);
    var args = [
      {
        source: previewSource(),
        line: nearestLine(range.startContainer),
        text: text,
        before: ctx.before,
        after: ctx.after,
      },
    ];

    var a = document.getElementById(BUTTON_ID);
    if (!a) {
      a = document.createElement("a");
      a.id = BUTTON_ID;
      a.className = "mm-add-comment";
      a.textContent = "💬 Comment";
      a.title = "Add a comment on the selected text";
      // Keep the selection alive when pressing the button.
      a.addEventListener("mousedown", function (e) {
        e.preventDefault();
      });
      document.body.appendChild(a);
    }
    a.href = "command:markdown-markup.addFromPreview?" + encodeURIComponent(JSON.stringify(args));
    a.style.left = Math.round(rect.left + window.scrollX) + "px";
    a.style.top = Math.round(rect.bottom + window.scrollY + 6) + "px";
  }

  document.addEventListener("selectionchange", function () {
    var sel = window.getSelection();
    if (!sel || sel.isCollapsed || !sel.toString().trim()) {
      removeButton();
      return;
    }
    showButton(sel);
  });

  // Dismiss when clicking anywhere that isn't the button itself.
  document.addEventListener("mousedown", function (e) {
    var b = document.getElementById(BUTTON_ID);
    if (b && e.target !== b) {
      removeButton();
    }
  });
})();
