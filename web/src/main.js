import { createScene } from './scene.js';

const $ = s => document.querySelector(s);
const scene = createScene($('.scene'));
const QUALITY = {
  mp4: [['1080', '1080p'], ['best', 'Best available'], ['720', '720p'], ['480', '480p']],
  mp3: [['192', '192 kbps'], ['320', '320 kbps'], ['128', '128 kbps']],
};
const YT = /(?:https?:\/\/)?(?:[\w-]+\.)?(?:youtube(?:-nocookie)?\.com|youtu\.be)\/[^\s,]+/gi;
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const size = b => b >= 1e9 ? (b / 1e9).toFixed(2) + ' GB' : b >= 1e6 ? (b / 1e6).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1e3)) + ' KB';

const links = $('#links'), form = $('#composer'), rows = $('#rows');
let videos = [];   // what the person added: {id, title, author, error}
let job = null;    // the running or finished batch, as the server reports it
let reading = false, starting = false, saved = false, timer = 0;

/* ---------- small helpers ---------- */
function el(tag, cls, text) { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
function note(text = '', bad = false) { $('#note').textContent = text; $('#note').classList.toggle('bad', bad); }
async function api(path, body) {
  let res;
  try { res = await fetch(path, body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); }
  catch { throw new Error('Tarik has stopped. Open its start file again, then reload this page.'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || 'Something went wrong. Reload the page and try again.'), { status: res.status });
  return data;
}
function save(url) { const a = el('a'); a.href = url; a.download = ''; document.body.append(a); a.click(); a.remove(); }
const format = () => form.elements.format.value;

/* ---------- composer ---------- */
function fillQuality() {
  $('#quality').replaceChildren(...QUALITY[format()].map(([v, t]) => new Option(t, v)));
}
function onType() {
  links.style.height = 'auto'; links.style.height = Math.min(links.scrollHeight, 210) + 'px';
  const n = new Set(links.value.match(YT) || []).size;
  $('#count').textContent = n ? plural(n, 'link') : '';
}
links.addEventListener('input', onType);
links.addEventListener('paste', () => setTimeout(() => { // put a pasted link on its own line, ready for the next
  if (links.selectionEnd === links.value.length && /\S$/.test(links.value)) { links.value += '\n'; onType(); links.scrollTop = 1e6; }
}));
links.addEventListener('keydown', e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); form.requestSubmit(); } });
form.addEventListener('change', e => { if (e.target.name === 'format') fillQuality(); render(); });

form.addEventListener('submit', async e => {
  e.preventDefault();
  if (reading || running()) return;
  if (!links.value.trim()) { note('Paste at least one YouTube link first.', true); links.focus(); return; }
  reading = true; document.body.classList.add('busy'); note('Reading your links'); render();
  try {
    const got = await api('/api/resolve', { text: links.value });
    if (job) clearBatch();
    const known = new Set(videos.map(v => v.id)), room = got.max - videos.length;
    const fresh = got.items.filter(v => !known.has(v.id));
    videos.push(...fresh.slice(0, room));
    links.value = ''; onType();
    const msg = [];
    if (got.ignored) msg.push(got.ignored === 1 ? "Skipped 1 item that isn't a YouTube link." : `Skipped ${got.ignored} items that aren't YouTube links.`);
    if (got.emptyPlaylists) msg.push("One or more playlists couldn't be opened.");
    if (got.trimmed || fresh.length > room) msg.push(`A batch holds ${got.max} videos, so the rest were left out.`);
    if (!fresh.length) msg.push('Those videos are already in your list.');
    note(msg.join(' '));
    scene.setVideos(videos.map(v => v.id));
  } catch (err) { note(err.message, true); }
  reading = false; document.body.classList.remove('busy'); render();
});

/* ---------- batch ---------- */
const running = () => starting || !!job && (job.phase === 'working' || job.phase === 'zipping');
const usable = () => videos.filter(v => !v.error);
function clearBatch() {
  if (job) api(`/api/jobs/${job.id}/cancel`, {}).catch(() => {});
  clearTimeout(timer); job = null; videos = []; saved = false; note(); scene.setVideos([]); scene.setBusy(false);
}
async function start() {
  if (running()) return;
  starting = true; saved = false; note();
  try {
    videos = usable();
    job = await api('/api/jobs', { items: videos.map(({ id, title }) => ({ id, title })), format: format(), quality: $('#quality').value });
    scene.setBusy(true); timer = setTimeout(poll, 500);
  } catch (err) { note(err.message, true); }
  starting = false; render();
}
async function poll() {
  if (!job) return;
  const id = job.id;
  try {
    const next = await api('/api/jobs/' + id);
    if (!job || job.id !== id) return;
    const was = job.phase; job = next;
    if (job.phase === 'zipping' && was !== 'zipping') scene.pack();
    if (job.phase === 'done') return finished(was);
  } catch (err) {
    if (!job || job.id !== id) return;
    if (err.status === 404) { clearBatch(); note('That batch has expired. Paste your links again.', true); return render(); }
    note(err.message, true); timer = setTimeout(poll, 3000); return;
  }
  render(); timer = setTimeout(poll, 700);
}
function finished(was) {
  scene.setBusy(false);
  if (job.zip && was !== 'zipping') scene.pack();
  render();
  const failed = job.items.some(i => i.state === 'error');
  if (!failed && !saved) { saved = true; saveAll(); } // with failures, let the person retry first
}
function saveAll() {
  if (job.zip) save(`/api/jobs/${job.id}/zip`);
  else { const n = job.items.findIndex(i => i.state === 'done'); if (n >= 0) save(`/api/jobs/${job.id}/files/${n}`); }
}
async function retry() {
  try { job = await api(`/api/jobs/${job.id}/retry`, {}); saved = false; note(); scene.setBusy(true); clearTimeout(timer); timer = setTimeout(poll, 500); }
  catch (err) { note(err.message, true); }
  render();
}

/* ---------- list ---------- */
const X = '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="m1 1 10 10M11 1 1 11" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>';
function makeRow(v) {
  const li = el('li'), img = el('img', 'thumb'), mid = el('div'), btn = el('button', 'row-btn');
  img.alt = ''; img.loading = 'lazy'; img.src = '/api/thumb/' + v.id; img.onerror = () => { img.style.visibility = 'hidden'; };
  mid.style.minWidth = 0; const title = el('div', 'title', v.title); title.title = v.title;
  const meter = el('div', 'meter'); meter.append(el('i'));
  mid.append(title, el('div', 'sub'), meter); btn.type = 'button';
  li.append(img, mid, btn); li.dataset.id = v.id; return li;
}
function paintRow(li, v, n) {
  const it = job?.items[n], sub = li.querySelector('.sub'), btn = li.querySelector('button'), meter = li.querySelector('.meter');
  const state = it?.state, active = state === 'downloading' || state === 'converting';
  const text = !it ? v.error || v.author
    : state === 'queued' ? 'Waiting'
    : state === 'downloading' ? `${Math.round(it.progress * 100)}%${it.speed ? `, ${size(it.speed)} per second` : ''}`
    : state === 'converting' ? (job.format === 'mp3' ? 'Making the MP3' : 'Finishing the MP4')
    : state === 'done' ? `Ready, ${size(it.size)}` : it.error || 'Stopped';
  if (sub.textContent !== text) sub.textContent = text;
  sub.classList.toggle('bad', !!(it ? it.error : v.error));
  li.className = state || ''; meter.hidden = !active; meter.style.setProperty('--p', it?.progress || 0);
  const mode = !job && !starting ? 'remove' : state === 'done' ? 'save' : '';
  if (btn.dataset.mode === mode) return;
  btn.dataset.mode = mode; btn.hidden = !mode;
  if (mode === 'remove') { btn.innerHTML = X; btn.setAttribute('aria-label', 'Remove ' + v.title); }
  if (mode === 'save') { btn.textContent = 'Save'; btn.setAttribute('aria-label', 'Save ' + v.title); }
}
rows.addEventListener('click', e => {
  const btn = e.target.closest('button'); if (!btn) return;
  const id = btn.closest('li').dataset.id, n = videos.findIndex(v => v.id === id);
  if (btn.dataset.mode === 'save') return save(`/api/jobs/${job.id}/files/${n}`);
  if (btn.dataset.mode === 'remove') { videos.splice(n, 1); note(); scene.setVideos(videos.map(v => v.id)); render(); }
});

let actions = {};
$('#primary').onclick = () => actions.primary?.();
$('#secondary').onclick = () => actions.secondary?.();
function button(sel, label, fn) { const b = $(sel); b.hidden = !label; if (label && b.textContent !== label) b.textContent = label; actions[sel.slice(1)] = fn; }

function render() {
  const any = videos.length > 0;
  $('#queue').hidden = !any; document.body.classList.toggle('has-queue', any);
  $('#add').disabled = reading || running();
  links.disabled = running(); form.querySelector('.switch').disabled = running(); $('#quality').disabled = running();
  if (!any) return rows.replaceChildren();

  const have = new Map([...rows.children].map(li => [li.dataset.id, li]));
  const want = videos.map(v => have.get(v.id) || makeRow(v));
  if (want.length !== rows.children.length || want.some((li, i) => rows.children[i] !== li)) rows.replaceChildren(...want);
  videos.forEach((v, i) => paintRow(want[i], v, i));

  const type = (job?.format || format()).toUpperCase(), restart = () => { clearBatch(); render(); links.focus(); };
  let total = 0;
  if (!job) {
    const n = usable().length, bad = videos.length - n;
    $('#summary').textContent = plural(n, 'video') + ' ready';
    $('#detail').textContent = bad ? `${bad} can't be downloaded and will be left out` : n > 1 ? `${type} files, packed into one ZIP` : `One ${type} file`;
    button('#secondary', 'Clear list', restart);
    button('#primary', n ? `Download ${n > 1 ? n + ' as ' : ''}${type}` : '', start);
  } else {
    const done = job.items.filter(i => i.state === 'done'), failed = job.items.filter(i => i.state === 'error').length;
    total = job.items.reduce((s, i) => s + (['done', 'error'].includes(i.state) ? 1 : i.progress), 0) / job.items.length;
    if (job.phase === 'done') {
      $('#summary').textContent = done.length ? `${plural(done.length, 'file')} ready` : 'Nothing could be downloaded';
      const bytes = done.reduce((s, i) => s + i.size, 0);
      $('#detail').textContent = [bytes ? size(bytes) + ' in total' : '', failed ? `${failed} failed` : ''].filter(Boolean).join(', ');
      if (failed) button('#secondary', `Retry ${failed} failed`, retry); else button('#secondary', 'New batch', restart);
      if (done.length) button('#primary', job.zip ? 'Save ZIP' : done.length > 1 ? '' : `Save ${type}`, saveAll); else button('#primary', 'New batch', restart);
    } else {
      $('#summary').textContent = job.phase === 'zipping' ? 'Packing the ZIP' : `Downloading ${done.length} of ${job.items.length}`;
      $('#detail').textContent = `${Math.round(total * 100)}% of the batch${failed ? `, ${failed} failed` : ''}`;
      button('#secondary', job.phase === 'working' ? 'Stop' : '', restart); button('#primary', '');
    }
  }
  const bar = $('.total'); bar.style.setProperty('--p', total); bar.setAttribute('aria-valuenow', Math.round(total * 100));
}
addEventListener('beforeunload', e => { if (running()) e.preventDefault(); });

/* ---------- pages ---------- */
function route() {
  const view = { '#features': 'features', '#guide': 'guide' }[location.hash] || 'home';
  for (const v of ['home', 'features', 'guide']) $(`#${v}-view`).hidden = v !== view;
  document.querySelectorAll('.links a').forEach(a => a.getAttribute('href') === '#' + view ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'));
  scene.setView(view); scrollTo(0, 0);
}
addEventListener('hashchange', route);
$('.cta').addEventListener('click', () => setTimeout(() => links.focus()));
fillQuality(); onType(); route(); render();
