'use strict';
(() => {
  const element = (tag, text) => {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const button = element('button', 'Check issues');
  button.type = 'button';
  button.id = 'review-checks';
  button.title = 'Review saved errors and warnings without running a check';
  document.getElementById('check').after(button);
  const panel = element('dialog');
  panel.id = 'check-report';
  panel.setAttribute('aria-labelledby', 'report-heading');
  const heading = element('h2', 'Checks needing attention');
  heading.id = 'report-heading';
  const close = element('button', 'Close');
  close.type = 'button';
  close.onclick = () => panel.close();
  const top = element('div');
  top.append(heading, close);
  const note = element('p');
  const list = element('ul');
  panel.append(top, note, list);
  document.body.append(panel);
  button.onclick = async () => {
    list.replaceChildren();
    note.textContent = 'Reading saved results…';
    panel.showModal();
    try {
      const result = await browser.runtime.sendMessage({type:'state'});
      if (result?.error) throw Error(result.error);
      if (!panel.open) return;
      const s = result.state || result;
      const entries = [];
      const add = (title, problem, time) => {
        if (problem) entries.push({title, problem, time:Number(time) || 0});
      };
      const names = new Map(Shelf.visibleStores(s).map(store => [store.id,store.name]));
      for (const g of s.games) for (const l of g.listings) {
        const recentStock=l.stockCheck?.at>=(l.lastAttempt||0);
        if(recentStock&&l.stockCheck.message&&['error','blocked','unknown'].includes(l.stockCheck.status)){
          add(g.name+' · '+(names.get(l.store)||l.store)+' · Stock check',l.stockCheck.message,l.stockCheck.at);
        }
        if (['error','blocked','unavailable'].includes(l.status)&&!(l.status==='unavailable'&&l.stockState==='in')) {
          const label = names.get(l.store) || l.store;
          const i = g.listings.filter(other => other.store === l.store).indexOf(l);
          add(g.name + ' · ' + label + ' · ' + Shelf.listingLabel(l,i),
              l.error || ({blocked:'Verification needed',unavailable:'Currently unavailable',error:'Price check failed'})[l.status], l.lastAttempt || l.checkedAt);
        }
      }
      entries.sort((a,b) => b.time - a.time || a.title.localeCompare(b.title));
      for (const {title, problem, time} of entries) {
        const row = element('li');
        row.append(element('strong', title), element('div', problem));
        if (time) row.append(element('small', new Date(time).toLocaleString()));
        list.append(row);
      }
      note.textContent = (entries.length ? entries.length + (entries.length === 1 ? ' warning' : ' warnings') + ' in saved results.' : 'No warnings in saved results.') +
        ' This snapshot does not start a check.';
    } catch (e) { note.textContent = 'Could not load results. ' + e.message; }
  };
})();
