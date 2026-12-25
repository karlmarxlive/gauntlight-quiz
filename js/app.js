import { BUILD_ID } from './build-id.js?v=7a402c0a';
import { b64ToBytes, decryptBytes, deriveKey, importAesKey, sha256Hex } from './crypto.js?v=7a402c0a';
import { answerMatches, didPass, titleFor } from './grade.js?v=7a402c0a';

const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];

const state = {
  key: null,
  pack: null,
  queue: null,
  index: 0,
  correctCount: 0,
  score: 0,
  draft: null,
  options: null,
  last: null,
  rewards: null,
  rewardError: false,
  contentKey: null,
  downloading: false,
  viewer: -1,
  finishing: false,
  answered: false,
};

function h(tag, props, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (value == null || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key.startsWith('on') && typeof value === 'function') {
      node.addEventListener(key.slice(2).toLowerCase(), value);
    } else node.setAttribute(key, value === true ? '' : String(value));
  }
  for (const child of children.flat(Infinity)) {
    if (child == null || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

function mount(node) {
  document.getElementById('screen').replaceChildren(node);
}

function focusHeading(root) {
  const heading = root.querySelector('h2');
  if (!heading) return;
  heading.setAttribute('tabindex', '-1');
  heading.focus({ preventScroll: true });
}

function formatScore(value) {
  return value < 0 ? `−${Math.abs(value)}` : String(value);
}

function shuffle(list) {
  const copy = list.slice();
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const roll = new Uint32Array(1);
    crypto.getRandomValues(roll);
    const j = roll[0] % (i + 1);
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function readToken() {
  const query = new URLSearchParams(location.search).get('p');
  if (query && query.trim()) return query.trim();
  let hash = location.hash.replace(/^#/, '');
  if (!hash) return '';
  try { hash = decodeURIComponent(hash); } catch { /* keep raw */ }
  if (hash.startsWith('p=')) return hash.slice(2).trim();
  if (!hash.includes('=')) return hash.trim();
  return '';
}

function renderLocked(extra) {
  document.title = 'Дверь заперта — Мрачный Свет';
  const door = h('div', { class: 'door-scene', 'data-screen': 'locked' }, [
    h('div', { class: 'door' }, [
      h('div', { class: 'door-bar' }),
      h('h2', { tabindex: '-1' }, 'Дверь заперта'),
      h('p', {}, 'Замок не узнаёт ключ. Зелёный свет за решёткой даже не шевельнулся.'),
      extra ? h('p', { class: 'door-note' }, extra) : null,
      h('div', { class: 'keyhole', 'aria-hidden': 'true' }),
      h('p', { class: 'door-foot' }, 'Сюда входят только по своей ссылке. Общего входа нет.'),
      h('div', { class: 'door-bar bottom' }),
    ]),
  ]);
  mount(door);
  focusHeading(door);
}

function renderStart() {
  const pack = state.pack;
  const player = pack.player;
  document.title = `${player.name} — Мрачный Свет`;
  const card = h('article', { class: 'card', 'data-screen': 'start', 'data-player': player.id }, [
    h('p', { class: 'eyebrow ink' }, pack.title),
    h('h2', {}, player.name),
    h('div', { class: 'rule', 'aria-hidden': 'true' }, [h('span')]),
    h('div', { class: 'score-badge' }, [
      h('b', {}, formatScore(player.startScore)),
      h('span', {}, 'стартовый счёт'),
    ]),
    h('p', { class: 'note' }, pack.greeting),
    h('ul', { class: 'rules' }, pack.rules.map((rule) => h('li', {}, rule))),
    h('p', { class: 'sign' }, 'маленькое Отари'),
    h('button', { class: 'btn', type: 'button', 'data-action': 'start', onClick: begin }, 'Начать квиз'),
  ]);
  mount(card);
  focusHeading(card);
}

function meta(n, total) {
  return h('div', { class: 'meta' }, [
    h('span', {}, `Вопрос ${n} из ${total}`),
    h('span', { class: 'meta-score' }, `Счёт ${formatScore(state.score)}`),
  ]);
}

function progress(n, total) {
  const width = Math.round((n / total) * 100);
  return h('div', {
    class: 'progress',
    role: 'progressbar',
    'aria-valuemin': '1',
    'aria-valuemax': String(total),
    'aria-valuenow': String(n),
  }, [h('span', { style: `width:${width}%` })]);
}

function showWarn(text) {
  const note = document.getElementById('warn');
  if (note) note.textContent = text;
  const card = document.querySelector('.card');
  if (!card) return;
  card.classList.remove('shake');
  void card.offsetWidth;
  card.classList.add('shake');
}

function selectOpt(index) {
  state.draft = index;
  document.querySelectorAll('.opt').forEach((button) => {
    button.setAttribute('aria-checked', button.dataset.i === String(index) ? 'true' : 'false');
  });
}

function renderQuestion() {
  const question = state.queue[state.index];
  const total = state.queue.length;
  const n = state.index + 1;
  state.answered = false;
  state.draft = null;
  document.title = `Вопрос ${n} — Мрачный Свет`;
  const fields = [];
  if (question.kind === 'choice') {
    state.options = shuffle(question.options.map((text, index) => ({ text, ok: index === question.correct })));
    state.options.forEach((option, index) => {
      fields.push(h('button', {
        type: 'button',
        class: 'opt',
        role: 'radio',
        'aria-checked': 'false',
        'data-i': String(index),
        onClick: () => selectOpt(index),
      }, [
        h('span', { class: 'opt-key' }, LETTERS[index] || String(index + 1)),
        h('span', { class: 'opt-text' }, option.text),
      ]));
    });
  } else {
    state.options = null;
    fields.push(h('label', { class: 'sr', for: 'answer' }, 'Ответ'));
    fields.push(h('input', {
      id: 'answer',
      class: 'blank',
      type: 'text',
      name: 'quiz-answer',
      maxlength: '80',
      autocomplete: 'off',
      autocapitalize: 'off',
      spellcheck: 'false',
      placeholder: 'ответ своими словами',
    }));
  }
  const card = h('article', {
    class: 'card',
    'data-screen': 'question',
    'data-kind': question.kind,
    'data-qid': question.id,
  }, [
    meta(n, total),
    progress(n, total),
    h('h2', { class: 'q' }, question.text),
    h('form', { onSubmit: onSubmit }, [
      fields,
      h('p', { class: 'warn', id: 'warn' }),
      h('button', { class: 'btn', type: 'submit', 'data-action': 'submit' }, 'Ответить'),
    ]),
  ]);
  mount(card);
  if (question.kind === 'text') document.getElementById('answer').focus();
  else focusHeading(card);
}

function onSubmit(event) {
  event.preventDefault();
  if (state.answered) return;
  const question = state.queue[state.index];
  if (question.kind === 'choice') {
    if (state.draft == null) {
      showWarn('Выбери вариант.');
      return;
    }
    state.answered = true;
    const option = state.options[state.draft];
    reveal(option.ok, option.text);
    return;
  }
  const value = document.getElementById('answer').value.trim();
  if (!value) {
    showWarn('Напиши хоть что-нибудь.');
    return;
  }
  state.answered = true;
  reveal(answerMatches(value, question.accepted), value);
}

function reveal(ok, given) {
  if (ok) state.correctCount += 1;
  state.score = state.pack.player.startScore + state.correctCount;
  state.last = { ok, given };
  renderFeedback();
}

function renderFeedback() {
  const question = state.queue[state.index];
  const { ok, given } = state.last;
  const total = state.queue.length;
  const n = state.index + 1;
  const last = n === total;
  document.title = `${ok ? 'Верно' : 'Мимо'} — Мрачный Свет`;
  const card = h('article', {
    class: 'card',
    'data-screen': 'feedback',
    'data-verdict': ok ? 'right' : 'wrong',
  }, [
    meta(n, total),
    progress(n, total),
    h('p', { class: ok ? 'stamp good' : 'stamp bad' }, ok ? 'Верно' : 'Мимо'),
    h('p', { class: ok ? 'given good' : 'given bad' }, [
      h('span', { class: 'k' }, question.kind === 'text' ? 'Ты написал: ' : 'Твой ответ: '),
      given,
    ]),
    !ok && question.kind === 'choice'
      ? h('p', { class: 'given good' }, [
        h('span', { class: 'k' }, 'Правильно: '),
        question.options[question.correct],
      ])
      : null,
    h('blockquote', { class: 'comment' }, question.comment),
    h('button', {
      class: 'btn',
      type: 'button',
      'data-action': 'next',
      onClick: next,
    }, last ? 'К итогам' : 'Дальше'),
  ]);
  mount(card);
  focusHeading(card);
}

let navLock = false;

function next() {
  if (navLock) return;
  navLock = true;
  state.draft = null;
  state.index += 1;
  if (state.index >= state.queue.length) {
    finish().finally(() => { navLock = false; });
  } else {
    renderQuestion();
    navLock = false;
  }
}

function begin() {
  closeViewer();
  revokeRewards();
  state.index = 0;
  state.correctCount = 0;
  state.score = state.pack.player.startScore;
  state.draft = null;
  state.finishing = false;
  state.rewardError = false;
  state.queue = shuffle(state.pack.questions);
  renderQuestion();
}

function revokeRewards() {
  for (const reward of state.rewards || []) URL.revokeObjectURL(reward.url);
  state.rewards = null;
}

function rewardKey(reward) {
  return reward.scope === 'content' ? state.contentKey : state.key;
}

async function ensureRewards() {
  if (state.rewards) return;
  const unlocked = [];
  for (const reward of state.pack.rewards) {
    const response = await fetch(new URL(reward.view.path, document.baseURI), { cache: 'no-store' });
    if (!response.ok) throw new Error('asset');
    const cipher = new Uint8Array(await response.arrayBuffer());
    const bytes = await decryptBytes(rewardKey(reward), b64ToBytes(reward.view.iv), cipher);
    unlocked.push({
      ...reward,
      url: URL.createObjectURL(new Blob([bytes], { type: reward.view.mime })),
    });
  }
  state.rewards = unlocked;
}

function formatBytes(n) {
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} МБ`;
  if (n >= 1024) return `${Math.round(n / 1024)} КБ`;
  return `${n} Б`;
}

function showProgress(title, ratio, label, loaded, total) {
  let box = document.getElementById('dl-progress');
  if (!box) {
    box = h('div', { id: 'dl-progress', class: 'dl-progress', role: 'status' });
    document.body.append(box);
  }
  const pct = Math.max(0, Math.min(100, Math.round(ratio * 100)));
  box.setAttribute('data-progress', String(pct));
  box.replaceChildren(
    h('p', { class: 'dl-label' }, label),
    h('p', { class: 'dl-title' }, title),
    h('div', { class: 'progress', 'aria-hidden': 'true' }, [h('span', { style: `width:${pct}%` })]),
    h('p', { class: 'dl-count' }, total ? `${formatBytes(loaded)} из ${formatBytes(total)}` : `${pct}%`),
  );
}

function hideProgress() {
  document.getElementById('dl-progress')?.remove();
}

function concatChunks(chunks, length) {
  const out = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

async function downloadOriginal(reward) {
  if (state.downloading) return;
  state.downloading = true;
  const totalHint = reward.file.size || 0;
  showProgress(reward.title, 0, 'Скачиваем оригинал…', 0, totalHint);
  try {
    const response = await fetch(new URL(reward.file.path, document.baseURI), { cache: 'no-store' });
    if (!response.ok || !response.body) throw new Error('asset');
    const total = Number(response.headers.get('content-length')) || totalHint;
    const reader = response.body.getReader();
    const chunks = [];
    let received = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      received += value.byteLength;
      const ratio = total ? Math.min(0.9, received / total) : 0.5;
      showProgress(reward.title, ratio, 'Скачиваем оригинал…', received, total);
    }
    showProgress(reward.title, 0.94, 'Снимаем печать…', received, total);
    await new Promise((resolve) => requestAnimationFrame(resolve));
    const bytes = await decryptBytes(rewardKey(reward), b64ToBytes(reward.file.iv), concatChunks(chunks, received));
    const blob = new Blob([bytes], { type: 'image/png' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = reward.filename;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    showProgress(reward.title, 1, 'Оригинал готов', bytes.byteLength, bytes.byteLength);
    setTimeout(hideProgress, 900);
  } catch {
    showProgress(reward.title, 0, 'Не вышло скачать. Нажми ещё раз.', 0, 0);
    setTimeout(hideProgress, 2200);
  } finally {
    state.downloading = false;
  }
}

async function finish() {
  if (state.finishing) return;
  state.finishing = true;
  const score = state.pack.player.startScore + state.correctCount;
  state.score = score;
  if (didPass(score, state.pack.passScore)) {
    mount(h('p', { class: 'loading' }, 'Проявляем картины…'));
    try {
      await ensureRewards();
    } catch {
      state.rewardError = true;
    }
  }
  renderResult();
  state.finishing = false;
}

function rewardsGrid() {
  return h('div', { class: 'rewards' }, state.rewards.map((reward, index) => h('figure', { class: reward.kind === 'coupon' ? 'reward coupon' : 'reward' }, [
    h('button', {
      class: 'shot',
      type: 'button',
      onClick: () => openViewer(index),
      'aria-label': `Открыть: ${reward.title}`,
    }, [h('img', { src: reward.url, alt: reward.title })]),
    h('figcaption', {}, reward.title),
    h('button', { class: 'dl', type: 'button', onClick: () => downloadOriginal(reward) }, 'Скачать'),
    reward.kind === 'coupon' && reward.note ? h('p', { class: 'coupon-note' }, reward.note) : null,
  ])));
}

function renderResult() {
  const pack = state.pack;
  const score = state.score;
  const pass = didPass(score, pack.passScore);
  const gained = state.correctCount;
  const start = pack.player.startScore;
  document.title = `${pass ? 'Прошёл' : 'Не прошёл'} — Мрачный Свет`;
  let detail = `Верных ответов: ${gained} из ${pack.questions.length}.`;
  if (start !== 0) detail += ` Старт ${formatScore(start)}, итог ${formatScore(score)}.`;
  const bits = [
    h('p', { class: pass ? 'ribbon pass' : 'ribbon fail' }, pass ? 'Маяк открыт' : 'Маяк погас'),
    h('p', { class: 'score-big' }, formatScore(score)),
    h('p', { class: 'score-label' }, 'итоговый счёт'),
    h('h2', { class: 'joke' }, titleFor(score, pack.titles)),
    h('p', { class: 'lede' }, detail),
    h('p', { class: 'lede' }, pass
      ? 'Мрачный Свет узнал своих.'
      : 'Можно толкнуть дверь ещё раз.'),
  ];
  if (pass && state.rewards) {
    bits.push(h('div', { class: 'rule', 'aria-hidden': 'true' }, [h('span')]));
    bits.push(h('h3', {}, 'Добыча'));
    bits.push(rewardsGrid());
    bits.push(h('p', { class: 'hint' }, 'Нажми на картину или купон — откроется целиком. «Скачать» отдаёт оригинал PNG.'));
  } else if (pass && state.rewardError) {
    bits.push(h('p', { class: 'lede' }, 'Счёт сошёлся, но картины не проявились. Попробуй обновить страницу.'));
  }
  bits.push(h('button', {
    class: pass ? 'btn ghost' : 'btn',
    type: 'button',
    'data-action': 'retake',
    onClick: retake,
  }, 'Пройти ещё раз'));
  const card = h('article', {
    class: pass ? 'card wide' : 'card',
    'data-screen': 'result',
    'data-pass': pass ? 'yes' : 'no',
    'data-score': String(score),
  }, bits);
  mount(card);
  focusHeading(card);
}

function retake() {
  closeViewer();
  revokeRewards();
  state.index = 0;
  state.correctCount = 0;
  state.score = state.pack.player.startScore;
  state.queue = null;
  state.finishing = false;
  state.rewardError = false;
  renderStart();
}

function renderViewer() {
  document.getElementById('viewer')?.remove();
  if (state.viewer < 0 || !state.rewards) {
    document.body.classList.remove('noscroll');
    return;
  }
  document.body.classList.add('noscroll');
  const reward = state.rewards[state.viewer];
  const total = state.rewards.length;
  const node = h('div', {
    id: 'viewer',
    class: 'viewer',
    role: 'dialog',
    'aria-modal': 'true',
    'aria-label': reward.title,
  }, [
    h('button', { class: 'viewer-x', type: 'button', onClick: closeViewer }, 'Закрыть'),
    h('button', {
      class: 'viewer-nav prev',
      type: 'button',
      onClick: () => stepViewer(-1),
      'aria-label': 'Предыдущая',
    }, '‹'),
    h('figure', {}, [
      h('img', { src: reward.url, alt: reward.title }),
      h('figcaption', {}, `${reward.title} · ${state.viewer + 1} / ${total}`),
      reward.kind === 'coupon' && reward.note ? h('p', { class: 'coupon-note viewer-note' }, reward.note) : null,
    ]),
    h('button', {
      class: 'viewer-nav next',
      type: 'button',
      onClick: () => stepViewer(1),
      'aria-label': 'Следующая',
    }, '›'),
    h('button', { class: 'btn viewer-dl', type: 'button', onClick: () => downloadOriginal(reward) }, 'Скачать'),
  ]);
  node.addEventListener('click', (event) => {
    if (event.target === node) closeViewer();
  });
  let startX = null;
  node.addEventListener('touchstart', (event) => {
    startX = event.changedTouches[0].clientX;
  }, { passive: true });
  node.addEventListener('touchend', (event) => {
    if (startX == null) return;
    const delta = event.changedTouches[0].clientX - startX;
    startX = null;
    if (delta > 50) stepViewer(-1);
    else if (delta < -50) stepViewer(1);
  }, { passive: true });
  document.body.append(node);
  node.querySelector('.viewer-x').focus();
}

function openViewer(index) {
  state.viewer = index;
  renderViewer();
}

function closeViewer() {
  state.viewer = -1;
  renderViewer();
}

function stepViewer(delta) {
  const total = state.rewards?.length || 0;
  if (!total) return;
  state.viewer = (state.viewer + delta + total) % total;
  renderViewer();
}

function onKey(event) {
  if (state.viewer >= 0) {
    if (event.key === 'Escape') closeViewer();
    if (event.key === 'ArrowRight') stepViewer(1);
    if (event.key === 'ArrowLeft') stepViewer(-1);
    return;
  }
  if (event.key === 'Enter' && event.target && !/^(INPUT|TEXTAREA)$/.test(event.target.tagName)) {
    const button = document.querySelector('[data-action="next"]');
    if (button) {
      event.preventDefault();
      button.click();
    }
  }
}

async function boot() {
  if (location.protocol === 'file:') {
    renderLocked('Эту дверь не открыть как файл. Нужен локальный сервер, как в README.');
    return;
  }
  const token = readToken();
  if (!token) {
    renderLocked();
    return;
  }
  mount(h('p', { class: 'loading' }, 'Ключ поворачивается…'));
  try {
    const hash = await sha256Hex(token);
    const response = await fetch(
      new URL(`bundles/${hash}.json?v=${encodeURIComponent(BUILD_ID)}`, document.baseURI),
      { cache: 'no-store' },
    );
    if (!response.ok) {
      renderLocked();
      return;
    }
    const bundle = await response.json();
    if (!bundle || bundle.v !== 1 || typeof bundle.iter !== 'number' || bundle.iter < 10000 || bundle.iter > 500000) {
      renderLocked();
      return;
    }
    const key = await deriveKey(token, b64ToBytes(bundle.salt), bundle.iter);
    const plain = await decryptBytes(key, b64ToBytes(bundle.iv), b64ToBytes(bundle.ct));
    const pack = JSON.parse(new TextDecoder().decode(plain));
    if (!pack?.player || !Array.isArray(pack.questions) || !pack.questions.length) {
      renderLocked();
      return;
    }
    state.key = key;
    state.pack = pack;
    state.contentKey = await importAesKey(b64ToBytes(pack.contentKey), ['decrypt']);
    state.score = pack.player.startScore;
    state.correctCount = 0;
    renderStart();
  } catch {
    renderLocked();
  }
}

document.addEventListener('keydown', onKey);
boot();
