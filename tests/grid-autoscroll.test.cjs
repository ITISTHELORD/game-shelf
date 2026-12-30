/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. */
const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const test = require('node:test');

test('middle-click lets Firefox autoscroll the page and restores the grid overflow', () => {
  const src = fs.readFileSync(__dirname + '/../dashboard.js', 'utf8');
  const css = fs.readFileSync(__dirname + '/../dashboard-layout.css', 'utf8');
  const start = src.indexOf("scrollWrap.addEventListener('mousedown'");
  assert.notEqual(start, -1);
  assert.match(css, /\.tableWrap\.pageAutoscrollTarget\{overflow-x:hidden\}/);

  let onMouseDown;
  let restoreOverflow;
  const scrollWrap = {
    classList: new Set(),
    addEventListener(type, listener) {
      assert.equal(type, 'mousedown');
      onMouseDown = listener;
    },
  };
  scrollWrap.classList.remove = scrollWrap.classList.delete;
  vm.runInNewContext(src.slice(start), {
    scrollWrap,
    requestAnimationFrame(listener) { restoreOverflow = listener; },
  });

  const mouseDown = (button, interactive = false) => onMouseDown({
    button,
    target: { closest: () => interactive },
  });

  mouseDown(0);
  mouseDown(1, true);
  assert.equal(scrollWrap.classList.size, 0);
  assert.equal(restoreOverflow, undefined);

  mouseDown(1);
  assert(scrollWrap.classList.has('pageAutoscrollTarget'));
  restoreOverflow();
  assert.equal(scrollWrap.classList.size, 0);
});
