/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');

test('a late recovery tick runs each due schedule once', async () => {
  const due = new Date(2026, 11, 9, 22).getTime();
  let now = due - 60_000;
  let onAlarm;
  let onMessage;
  class Clock extends Date {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return now; }
  }
  const alarms = new Map();
  const disk = {};
  const ignoredEvent = { addListener() {} };
  const browser = {
    permissions: { contains: async () => true },
    storage: { local: {
      async get(key) { return { [key]: structuredClone(disk[key]) }; },
      async set(value) { Object.assign(disk, structuredClone(value)); },
    } },
    runtime: {
      getURL: name => 'moz-extension://test/' + name,
      getManifest: () => ({ version: '1.0.28' }),
      onMessage: { addListener(callback) { onMessage = callback; } },
    },
    alarms: {
      create: (key, options) => alarms.set(key, options),
      clear: async key => alarms.delete(key),
      onAlarm: { addListener(callback) { onAlarm = callback; } },
    },
    notifications: { onClicked: ignoredEvent },
    windows: { onRemoved: ignoredEvent },
    tabs: { query: async () => [] },
  };
  const context = vm.createContext({ browser, Date: Clock, Intl, URL, crypto, AbortController, setTimeout, clearTimeout });
  const flush = () => new Promise(resolve => setImmediate(resolve));
  const send = message => onMessage(message, { url: browser.runtime.getURL('dashboard.html') });
  vm.runInContext(fs.readFileSync(__dirname + '/../core.js', 'utf8'), context);
  disk.shelf = structuredClone(vm.runInContext('Shelf.fresh()', context));
  disk.shelf.fxMode = 'manual';
  vm.runInContext(fs.readFileSync(__dirname + '/../background.js', 'utf8'), context);
  await flush();
  assert.equal(alarms.get('shelf-schedule').when, due);
  assert.equal(alarms.get('shelf-schedule-recovery').periodInMinutes, 2);

  const tick = name => onAlarm({ name });
  tick('daily-watch');
  tick('shelf-schedule-recovery');
  await flush();
  assert.equal(disk.shelf.lastRun, null);

  now = due + 60_000;
  tick('shelf-schedule-recovery');
  tick('shelf-schedule');
  tick('shelf-schedule-recovery');
  await flush();
  assert.equal(disk.shelf.scanStats.full.startedAt, now);
  assert.equal(disk.shelf.scanJournal.filter(run => run.kind === 'full').length, 1);
  assert(disk.shelf.nextDue > now);
  assert.equal(alarms.get('shelf-schedule').when, disk.shelf.nextDue);

  const setPlan = (stockOnly, mode) => send({ type: 'scheduleSettings', stockOnly, plan: { mode, times: mode === 'manual' ? [] : ['22:05'] } });
  assert((await setPlan(false, 'manual')).ok);
  assert((await setPlan(true, 'daily')).ok);
  now = disk.shelf.nextStockDue + 60_000;
  tick('shelf-schedule-recovery');
  await flush();
  assert.equal(disk.shelf.scanStats.stock.startedAt, now);
  assert.equal(disk.shelf.nextDue, null);
  assert.equal(disk.shelf.scanJournal.filter(run => run.kind === 'full').length, 1);
});
