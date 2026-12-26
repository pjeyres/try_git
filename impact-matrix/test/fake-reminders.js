// A stand-in for the parts of Reminders' scripting dictionary the sync script uses.
export function fakeReminders(initial = {}) {
  let n = 0;
  const lists = Object.entries(initial).map(([name, rows]) => ({ id: 'list-' + name, name, rows: rows.map(row) }));
  function row(p) { return { id: 'x-apple-reminder://' + ++n, name: '', body: null, completed: false, dueDate: null, ...p }; }
  const access = (get, o) => new Proxy(() => {}, {
    apply: () => o,
    get: (_, k) => () => get()[k],
    set: (_, k, v) => { const r = get(); if (k === 'alldayDueDate') r.dueDate = v; else r[k] = v; return true; },
  });
  const collection = (arr, wrap, add) => new Proxy({}, {
    get: (_, k) => {
      if (k === 'byId') return (id) => wrap(() => { const x = arr().find((r) => r.id === id); if (!x) throw new Error("Can't get object."); return x; });
      if (k === 'push') return add;
      return () => arr().map((r) => r[k]);
    },
  });
  const wrapRow = (get) => { const a = access(get); return new Proxy(a, { get: (t, k) => (k === '__row' ? get : a[k]) }); };
  const draft = (props) => { const d = { props, id: () => d.made.id }; return d; };
  const wrapList = (get) => ({
    name: () => get().name,
    reminders: collection(() => get().rows, wrapRow, (d) => { d.made = row(d.props); get().rows.push(d.made); }),
  });
  const app = {
    lists: collection(() => lists, wrapList, (d) => { d.made = { id: 'list-' + d.props.name, name: d.props.name, rows: [] }; lists.push(d.made); }),
    List: draft,
    Reminder: draft,
    delete: (r) => { const x = r.__row(); for (const l of lists) l.rows = l.rows.filter((y) => y !== x); },
  };
  return { lists, Application: () => app };
}
