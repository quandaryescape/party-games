// Host-only prompt editor, opened from the lobby's game options.
// Edits are saved on the server and used by every room from then on.
import { html, useState, useEffect, useRef, cx, PACK_INFO } from '../lib.js';
import { hostDo, toast } from '../net.js';
import { Modal, Spinner } from '../components.js';

const PACKS = ['classic', 'christmas', 'spicy'];
const BLANK = '_____';

// The editor works on objects; "text" prompts are stored as plain strings.
const toObj = (kind, item) => (kind === 'text' ? { q: typeof item === 'string' ? item : String(item?.q ?? '') } : { ...item });
const fromObj = (kind, item) => (kind === 'text' ? item.q : item);
const fieldName = (f) => f.label.replace(/\s*\(.*\)$/, '');

function loadPacks(kind, packs) {
  return Object.fromEntries(PACKS.map((p) => [p, (packs?.[p] || []).map((it) => toObj(kind, it))]));
}

function searchText(item) {
  return Object.values(item).flat().join(' ').toLowerCase();
}

function Summary({ kind, item }) {
  if (kind === 'fact') {
    const [before, after = ''] = item.q.split(/_{3,}/);
    return html`<span>${before}<mark class="ans">${item.a}</mark>${after}</span>
      ${item.decoys?.length ? html`<span class="tiny muted block">House lies: ${item.decoys.join(', ')}</span>` : null}`;
  }
  if (kind === 'about') {
    const parts = item.q.split(/(\{name\}|_{3,})/);
    return html`<span>${parts.map((p) => (p === '{name}' ? html`<mark class="who">Sam</mark>` : /^_{3,}$/.test(p) ? html`<span class="muted">_____</span>` : p))}</span>
      ${item.decoys?.length ? html`<span class="tiny muted block">Fake ideas: ${item.decoys.join(', ')}</span>` : null}`;
  }
  if (kind === 'topic') {
    return html`<span><b>${item.t}</b>${item.h ? html` <span class="muted">· ${item.h}</span>` : null}</span>`;
  }
  return html`<span>${item.q}</span>`;
}

function ItemForm({ kind, fields, value, isNew, onDone, onCancel }) {
  const [draft, setDraft] = useState(() => Object.fromEntries(fields.map((f) => [f.key, f.list ? (value[f.key] || []).join(', ') : value[f.key] || ''])));
  const [error, setError] = useState('');
  const firstRef = useRef(null);
  useEffect(() => firstRef.current?.focus(), []);

  const set = (key, v) => {
    setDraft((d) => ({ ...d, [key]: v }));
    setError('');
  };

  const insertAt = (token) => {
    const el = firstRef.current;
    const text = draft.q || '';
    const at = el?.selectionStart ?? text.length;
    const pad = (s, side) => (side === 'l' ? (s && !/\s$/.test(s) ? ' ' : '') : (s && !/^[\s.,!?;:']/.test(s) ? ' ' : ''));
    const before = text.slice(0, at);
    const after = text.slice(at);
    set('q', `${before}${pad(before, 'l')}${token}${pad(after, 'r')}${after}`);
    el?.focus();
  };

  const done = (e) => {
    e?.preventDefault();
    const out = {};
    for (const f of fields) {
      if (f.list) {
        const list = draft[f.key].split(',').map((s) => s.trim()).filter(Boolean);
        if (list.length || !f.optional) out[f.key] = list;
      } else {
        const v = draft[f.key].trim();
        if (!v && !f.optional) return setError(`"${fieldName(f)}" can't be empty.`);
        if (v || !f.optional) out[f.key] = v;
      }
    }
    if (kind === 'fact' || kind === 'about') {
      const blanks = (out.q.match(/_{3,}/g) || []).length;
      if (blanks !== 1) return setError(`The ${kind === 'fact' ? 'fact' : 'question'} needs exactly one _____ blank where the answer goes.`);
      if (kind === 'about' && !/\{\s*name\s*\}/i.test(out.q)) return setError("Put {name} where the player's name goes.");
      if (!out.decoys) out.decoys = [];
    }
    onDone(out);
  };

  return html`<form class="pform" onSubmit=${done}>
    ${fields.map((f, i) => html`<label class="stack tight" key=${f.key}>
      <span class="label">${f.label}</span>
      ${f.long
        ? html`<textarea ref=${i === 0 ? firstRef : null} class="input" rows="2" maxlength=${f.max} value=${draft[f.key]}
            onInput=${(e) => set(f.key, e.currentTarget.value)}
            onKeyDown=${(e) => { if (e.key === 'Enter' && !e.shiftKey) done(e); }} />`
        : html`<input ref=${i === 0 ? firstRef : null} class="input" maxlength=${f.list ? 400 : f.max} value=${draft[f.key]}
            onInput=${(e) => set(f.key, e.currentTarget.value)} />`}
    </label>
    ${i === 0 && (kind === 'fact' || kind === 'about') ? html`<div class="row wrap tight">
        ${kind === 'about' ? html`<button type="button" class="btn small ghost" onClick=${() => insertAt('{name}')}>🙂 Insert {name}</button>` : null}
        <button type="button" class="btn small ghost" onClick=${() => insertAt(BLANK)}>＿ Insert blank</button>
      </div>` : null}`)}
    ${error ? html`<div class="tiny form-error" role="alert">${error}</div>` : null}
    <div class="row">
      <button type="button" class="btn small ghost grow" onClick=${onCancel}>Cancel</button>
      <button type="submit" class="btn small primary grow">${isNew ? 'Add' : 'Done'}</button>
    </div>
  </form>`;
}

export function PromptEditor({ meta, promptSet, onClose }) {
  const { set, kind, fields } = promptSet;
  const title = `${meta.emoji} ${promptSet.label || `${meta.name} prompts`}`;
  const [data, setData] = useState(null); // { packs, edited, locked }
  const [tab, setTab] = useState('classic');
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState(null); // index, 'new' or null
  const [dirty, setDirty] = useState(false);
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(null); // 'close' | 'reset'
  const fileRef = useRef(null);

  const apply = (res) => setData({ packs: loadPacks(kind, res.packs), edited: !!res.edited, locked: !!res.locked });

  useEffect(() => {
    hostDo('prompts:get', { game: set }).then((res) => (res.ok ? apply(res) : onClose()));
  }, [set]);

  const close = () => (dirty ? setConfirm('close') : onClose());

  const changePack = (fn) => {
    setData((d) => ({ ...d, packs: { ...d.packs, [tab]: fn(d.packs[tab]) } }));
    setDirty(true);
  };

  const save = async () => {
    setBusy(true);
    const packs = Object.fromEntries(PACKS.map((p) => [p, data.packs[p].map((it) => fromObj(kind, it))]));
    const res = await hostDo('prompts:save', { game: set, packs, pin });
    setBusy(false);
    if (!res.ok) return;
    apply(res);
    setDirty(false);
    setEditing(null);
    toast('Saved! Every room uses these prompts now.', 'info');
  };

  const reset = async () => {
    setConfirm(null);
    setBusy(true);
    const res = await hostDo('prompts:reset', { game: set, pin });
    setBusy(false);
    if (!res.ok) return;
    apply(res);
    setDirty(false);
    setEditing(null);
    toast(`${promptSet.label || meta.name} is back to the built-in prompts.`, 'info');
  };

  const exportJSON = () => {
    const out = Object.fromEntries(PACKS.map((p) => [p, data.packs[p].map((it) => fromObj(kind, it))]));
    const blob = new Blob([`${JSON.stringify(out, null, 2)}\n`], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${set}-prompts.json`;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  const importJSON = async (e) => {
    const file = e.currentTarget.files?.[0];
    e.currentTarget.value = '';
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      if (!PACKS.some((p) => Array.isArray(parsed?.[p]))) throw new Error('no packs');
      const packs = loadPacks(kind, parsed);
      setData((d) => ({ ...d, packs }));
      setDirty(true);
      setEditing(null);
      const n = PACKS.reduce((sum, p) => sum + packs[p].length, 0);
      toast(`Loaded ${n} prompts from the file. Tap Save to keep them.`, 'info');
    } catch {
      toast("That file isn't a prompts file (it needs classic / christmas / spicy lists).");
    }
  };

  if (!data) {
    return html`<${Modal} title=${title} onClose=${onClose} className="editor">
      <div class="center"><${Spinner} /></div>
    </${Modal}>`;
  }

  const list = data.packs[tab];
  const q = query.trim().toLowerCase();
  const rows = list.map((item, i) => ({ item, i })).filter(({ item }) => !q || searchText(item).includes(q));
  const total = PACKS.reduce((sum, p) => sum + data.packs[p].length, 0);

  // (Confirm dialogs sit beside the editor, not inside it: the editor's animation
  // transform would otherwise trap their fixed positioning.)
  return html`<${Modal} title=${title} onClose=${close} className="editor">
    <div class="tabs" role="tablist">
      ${PACKS.map((p) => html`<button type="button" role="tab" key=${p} aria-selected=${tab === p}
          class=${cx('chip', tab === p && 'on', `pack-${p}`)} onClick=${() => { setTab(p); setEditing(null); }}>
        ${PACK_INFO[p].emoji} ${PACK_INFO[p].label} <span class="count">${data.packs[p].length}</span></button>`)}
    </div>
    ${tab === 'spicy' ? html`<div class="tiny spicy-note">🌶️ Adults-only prompts. They only show up when the host turns on Spicy 18+.</div>` : null}
    <div class="row">
      <input class="input grow" type="search" placeholder="Search prompts…" value=${query} onInput=${(e) => setQuery(e.currentTarget.value)} />
      <button class="btn small primary" disabled=${editing === 'new'} onClick=${() => { setQuery(''); setEditing('new'); }}>＋ Add</button>
    </div>

    <div class="ed-list">
      ${editing === 'new' ? html`<${ItemForm} key="new" kind=${kind} fields=${fields} value=${{}} isNew
        onDone=${(item) => { changePack((l) => [item, ...l]); setEditing(null); }} onCancel=${() => setEditing(null)} />` : null}
      ${rows.map(({ item, i }) => (editing === i
        ? html`<${ItemForm} key=${`e${i}`} kind=${kind} fields=${fields} value=${item}
            onDone=${(next) => { changePack((l) => l.map((x, j) => (j === i ? next : x))); setEditing(null); }}
            onCancel=${() => setEditing(null)} />`
        : html`<div class="prow" key=${`r${i}`}>
            <button type="button" class="ptext" onClick=${() => setEditing(i)} aria-label=${`Edit prompt ${i + 1}`}>
              <span class="num">${i + 1}</span><span class="grow"><${Summary} kind=${kind} item=${item} /></span>
            </button>
            <button type="button" class="icon-btn" aria-label=${`Delete prompt ${i + 1}`}
              onClick=${() => { changePack((l) => l.filter((_, j) => j !== i)); setEditing(null); }}>🗑️</button>
          </div>`))}
      ${!rows.length && editing !== 'new' ? html`<p class="muted center tiny">${q ? 'No prompts match your search.' : 'This pack is empty. Tap ＋ Add to write one.'}</p>` : null}
    </div>

    <div class="ed-foot">
      <div class="row wrap tight">
        <button class="btn small ghost" onClick=${exportJSON}>⬇ Export</button>
        <button class="btn small ghost" onClick=${() => fileRef.current?.click()}>⬆ Import</button>
        <input ref=${fileRef} type="file" accept="application/json,.json" hidden onChange=${importJSON} />
        ${data.edited ? html`<button class="btn small ghost" disabled=${busy} onClick=${() => setConfirm('reset')}>↺ Reset to built-in</button>` : null}
      </div>
      <div class="tiny muted">${total} prompts${data.edited ? ' · edited' : ' · built-in set'}${dirty ? ' · unsaved changes' : ''}</div>
      <div class="row">
        ${data.locked ? html`<input class="input pin" type="password" inputmode="numeric" autocomplete="off" placeholder="Edit PIN"
            aria-label="Edit PIN" value=${pin} onInput=${(e) => setPin(e.currentTarget.value)} />` : null}
        <button class="btn ghost" onClick=${close}>Close</button>
        <button class="btn primary grow" disabled=${!dirty || busy || (data.locked && !pin)} onClick=${save}>
          ${busy ? 'Saving…' : 'Save for everyone'}</button>
      </div>
    </div>

  </${Modal}>
    ${confirm === 'close' ? html`<${Modal} title="Discard your changes?" onClose=${() => setConfirm(null)}>
      <p>You have unsaved prompt changes. They'll be lost if you close the editor now.</p>
      <div class="row">
        <button class="btn ghost grow" onClick=${() => setConfirm(null)}>Keep editing</button>
        <button class="btn danger grow" onClick=${onClose}>Discard</button>
      </div>
    </${Modal}>` : null}
    ${confirm === 'reset' ? html`<${Modal} title="Reset to the built-in prompts?" onClose=${() => setConfirm(null)}>
      <p>This throws away every saved edit to ${promptSet.label || `${meta.name}'s prompts`}, for everyone. Export first if you want a copy.</p>
      ${data.locked && !pin ? html`<p class="tiny muted">Enter the edit PIN first.</p>` : null}
      <div class="row">
        <button class="btn ghost grow" onClick=${() => setConfirm(null)}>Cancel</button>
        <button class="btn danger grow" disabled=${data.locked && !pin} onClick=${reset}>Reset</button>
      </div>
    </${Modal}>` : null}
`;
}
