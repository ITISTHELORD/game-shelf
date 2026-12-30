/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');

test('listing actions use the selected listing and product actions use its parent', () => {
  const source = fs.readFileSync(__dirname + '/../dashboard.js', 'utf8');
  const start = source.indexOf('const watchlistMenu=');
  const end = source.indexOf('function render(){', start);
  const calls = [];
  const element = (tag, className, textContent) => ({
    tag, className, textContent, children: [], style: {}, open: false,
    setAttribute() {},
    append(item) { this.children.push(item); },
    replaceChildren(...items) { this.children = items; },
    matches() { return this.open; },
    showPopover() { this.open = true; },
    hidePopover() { this.open = false; },
    getBoundingClientRect() { return { width: 240, height: 125 }; },
    focus() {},
  });
  const body = element('body');
  const context = vm.createContext({
    document: { body, documentElement: { clientWidth: 800, clientHeight: 600 } },
    window: { addEventListener() {} },
    el: element,
    editListing: (...ids) => calls.push(['editListing', ...ids]),
    deleteListing: id => calls.push(['deleteListing', id]),
    deleteGame: id => calls.push(['deleteGame', id]),
    manage: id => calls.push(['manage', id]),
  });
  const show = vm.runInContext(source.slice(start, end) + 'showWatchlistMenu;', context);
  const product = { id: 'product', name: 'Product', listings: [{ id: 'first' }, { id: 'second' }] };
  const dialog = element('dialog');
  const event = {
    clientX: 785, clientY: 590,
    target: { getBoundingClientRect: () => ({ left: 0, bottom: 0 }) },
    currentTarget: { closest: () => dialog },
    preventDefault() { this.prevented = true; },
    stopPropagation() { this.stopped = true; },
  };

  for (const label of ['Edit listing', 'Delete listing', 'Delete whole product…']) {
    show(event, product, 'Second listing', product.listings[1]);
    const menu = dialog.children.at(-1);
    assert.equal(menu.style.left, '552px');
    assert.equal(menu.style.top, '467px');
    menu.children.find(item => item.textContent === label).onclick();
    assert.equal(menu.open, false);
  }
  assert(event.prevented && event.stopped);
  assert.deepEqual(calls, [
    ['editListing', 'product', 'second'],
    ['deleteListing', 'second'],
    ['deleteGame', 'product'],
  ]);

  show({ ...event, currentTarget: { closest: () => null } }, product);
  const rowActions = body.children.at(-1).children.filter(item => item.tag === 'button');
  assert.deepEqual(rowActions.map(item => item.textContent), ['Edit product', 'Delete whole product…']);
});
