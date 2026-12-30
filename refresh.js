'use strict';
// A single trailing refresh handles bursts. A hidden tab keeps one dirty bit.
function dashboardUpdates(draw, blocked = () => false, delay = 160) {
  let timer = null, dirty = false;
  function flush() {
    timer = null;
    if (!dirty || document.hidden || blocked()) return;
    dirty = false;
    draw();
  }
  function queue() {
    dirty = true;
    if (timer === null && !document.hidden && !blocked()) timer = setTimeout(flush, delay);
  }
  function resume() {
    if (dirty && !document.hidden && !blocked()) {
      clearTimeout(timer);
      flush();
    }
  }
  function consume() {
    clearTimeout(timer);
    timer = null;
    dirty = false;
  }
  document.addEventListener('visibilitychange', resume);
  document.addEventListener('close', resume, true);
  return {queue, consume, get pending() { return dirty; }};
}
function filterWhileTyping(draw) {
  let timer;
  return () => {
    clearTimeout(timer);
    timer = setTimeout(draw, 95);
  };
}
