import { BUILD_ID } from './build-id.js?v=39a231e8';
import { b64ToBytes, decryptBytes, decryptStreamToBlob, deriveKey, importAesKey, sha256Hex } from './crypto.js?v=39a231e8';
import { answerMatches, didPass, titleFor } from './grade.js?v=39a231e8';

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
  thumbCipher: null,
  rewardError: false,
  contentKey: null,
  downloading: false,
  viewer: -1,
  finishing: false,
  answered: false,
  saveKey: null,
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
  if (window.scrollY > 0) window.scrollTo(0, 0);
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
  document.title = 'Ссылка не подходит — Мрачный Свет';
  const door = h('div', { class: 'door-scene', 'data-screen': 'locked' }, [
    h('div', { class: 'door' }, [
      h('div', { class: 'door-bar' }),
      h('h2', { tabindex: '-1' }, 'Ссылка не подходит'),
      h('p', {}, 'Открой квиз по своей личной ссылке.'),
      extra ? h('p', { class: 'door-note' }, extra) : null,
      h('div', { class: 'keyhole', 'aria-hidden': 'true' }),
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
    player.id === 'andrey'
      ? h('div', { class: 'start-penalty' }, [
        h('div', { class: 'score-badge' }, [
          h('b', {}, formatScore(player.startScore)),
          h('span', {}, 'стартовый счёт'),
        ]),
        h('p', { class: 'note' }, pack.greeting),
      ])
      : pack.greeting ? h('p', { class: 'note start-greeting' }, pack.greeting) : null,
    h('ul', { class: 'rules' }, pack.rules.map((rule) => h('li', {}, rule))),
    bestSaved()
      ? h('div', { class: 'result-actions' }, [
        h('button', { class: 'btn', type: 'button', 'data-action': 'start', onClick: begin }, 'Начать'),
        savedRewardsButton(),
      ])
      : h('button', { class: 'btn', type: 'button', 'data-action': 'start', onClick: begin }, 'Начать'),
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
  const card = buildQuestionCard(question, n, total, true);
  mount(card);
  fitCard(card);
  if (question.kind === 'text') document.getElementById('answer').focus();
  else focusHeading(card);
}

function buildQuestionCard(question, n, total, live) {
  const fields = [];
  let options = null;
  if (question.kind === 'choice') {
    options = live
      ? shuffle(question.options.map((text, index) => ({ text, ok: index === question.correct })))
      : question.options.map((text) => ({ text }));
    if (live) state.options = options;
    options.forEach((option, index) => {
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
    if (live) state.options = null;
    fields.push(h('label', { class: 'sr', for: 'answer' }, 'Ответ'));
    fields.push(h('input', {
      id: live ? 'answer' : null,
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
  return h('article', {
    class: 'card fixed',
    'data-screen': 'question',
    'data-kind': question.kind,
    'data-qid': question.id,
  }, [
    meta(n, total),
    progress(n, total),
    h('form', { onSubmit: live ? onSubmit : null }, [
      h('div', { class: 'fill' }, [
        h('h2', { class: 'q' }, question.text),
        fields,
        h('p', { class: 'warn', id: live ? 'warn' : null }),
      ]),
      h('button', { class: 'btn', type: 'submit', 'data-action': live ? 'submit' : null }, 'Ответить'),
    ]),
  ]);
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
  reveal(answerMatches(value, question.accepted, question.rejected, question.strict), value);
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
  document.title = `${ok ? 'Верно' : 'Неверно'} — Мрачный Свет`;
  const card = buildFeedbackCard(question, ok, given, n, total, true);
  mount(card);
  fitCard(card);
  focusHeading(card);
}

function buildFeedbackCard(question, ok, given, n, total, live) {
  const last = n === total;
  return h('article', {
    class: 'card fixed',
    'data-screen': 'feedback',
    'data-verdict': ok ? 'right' : 'wrong',
  }, [
    meta(n, total),
    progress(n, total),
    h('div', { class: 'fill' }, [
      h('p', { class: ok ? 'stamp good' : 'stamp bad' }, ok ? 'Верно' : 'Неверно'),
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
    ]),
    h('button', {
      class: 'btn',
      type: 'button',
      'data-action': live ? 'next' : null,
      onClick: live ? next : null,
    }, last ? 'К итогам' : 'Дальше'),
  ]);
}

// Одна высота карточки для всех экранов вопросов и ответа. Меряем по самому
// длинному случаю из пула (вопрос с вариантами, неверный ответ с «Правильно:» и
// комментарием) в живой ширине и на живых шрифтах; пересчитываем при ресайзе.
let cardMin = 0;
let cardMinKey = '';

function measureCardMin() {
  const pack = state.pack;
  if (!pack) return 0;
  const total = state.queue?.length || pack.quizLength || 15;
  const ghost = h('div', { class: 'screen measure', 'aria-hidden': 'true', inert: true });
  document.body.append(ghost);
  let max = 0;
  const probe = (card) => {
    ghost.replaceChildren(card);
    max = Math.max(max, card.getBoundingClientRect().height);
  };
  const longText = 'Очень длинный неверный ответ, который занимает почти все восемьдесят знаков';
  for (const question of [...pack.pool, pack.final]) {
    probe(buildQuestionCard(question, total, total, false));
    if (question.kind === 'choice') {
      const longest = question.options.reduce((a, b) => (b.length > a.length ? b : a), '');
      probe(buildFeedbackCard(question, false, longest, total, total, false));
    } else {
      probe(buildFeedbackCard(question, false, longText, total, total, false));
    }
  }
  ghost.remove();
  return Math.ceil(max);
}

function fitCard(card) {
  const key = String(document.documentElement.clientWidth);
  if (!cardMin || key !== cardMinKey) {
    cardMin = measureCardMin();
    cardMinKey = key;
  }
  card.style.minHeight = `${cardMin}px`;
  // Шрифты с font-display: swap могут дойти позже: тогда меряем заново.
  if (document.fonts?.status === 'loading' && !fontsWatch) {
    fontsWatch = true;
    document.fonts.ready.then(() => {
      fontsWatch = false;
      cardMin = 0;
      const live = document.querySelector('.card.fixed');
      if (live) fitCard(live);
    });
  }
}

let fontsWatch = false;

let resizeTimer = 0;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    const card = document.querySelector('.card.fixed');
    if (!card) return;
    cardMin = 0;
    fitCard(card);
  }, 150);
});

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

// Каждое прохождение и каждая пересдача: drawCount случайных вопросов из общего
// пула без повторов, затем обязательный финальный вопрос.
function drawQueue() {
  const pack = state.pack;
  const draw = Math.min(pack.drawCount ?? pack.quizLength - 1, pack.pool.length);
  return [...shuffle(pack.pool).slice(0, draw), pack.final];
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
  state.queue = drawQueue();
  renderQuestion();
  prefetchThumbs();
}

function revokeRewards() {
  for (const reward of state.rewards || []) {
    URL.revokeObjectURL(reward.thumbUrl);
    if (reward.fullUrl) URL.revokeObjectURL(reward.fullUrl);
  }
  state.rewards = null;
}

function rewardKey(reward) {
  return reward.scope === 'content' ? state.contentKey : state.key;
}

async function fetchCipher(part) {
  // Имена файлов случайны на каждую сборку, поэтому обычный HTTP-кэш безопасен.
  const response = await fetch(new URL(part.path, document.baseURI));
  if (!response.ok) throw new Error('asset');
  return new Uint8Array(await response.arrayBuffer());
}

// Миниатюры лёгкие (около 35 КБ каждая): тянем их заранее, пока человек отвечает,
// чтобы экран итогов не ждал сеть. Расшифровываем только тем, кто прошёл.
function prefetchThumbs() {
  if (state.thumbCipher) return;
  const start = () => {
    if (state.thumbCipher) return;
    state.thumbCipher = Promise.all(state.pack.rewards.map((reward) => fetchCipher(reward.thumb)));
    state.thumbCipher.catch(() => { state.thumbCipher = null; });
  };
  if ('requestIdleCallback' in window) requestIdleCallback(start, { timeout: 2000 });
  else setTimeout(start, 800);
}

async function ensureRewards() {
  if (state.rewards) return;
  if (!state.thumbCipher) {
    state.thumbCipher = Promise.all(state.pack.rewards.map((reward) => fetchCipher(reward.thumb)));
  }
  let ciphers;
  try {
    ciphers = await state.thumbCipher;
  } catch (error) {
    state.thumbCipher = null;
    throw error;
  }
  state.rewards = await Promise.all(state.pack.rewards.map(async (reward, index) => {
    const bytes = await decryptBytes(rewardKey(reward), b64ToBytes(reward.thumb.iv), ciphers[index]);
    return {
      ...reward,
      thumbUrl: URL.createObjectURL(new Blob([bytes], { type: reward.thumb.mime })),
      fullUrl: null,
      fullPromise: null,
    };
  }));
}

// Крупное превью (1200–1600 px) нужно только в полноэкранном просмотре.
function ensureFull(reward) {
  if (reward.fullUrl) return Promise.resolve(reward.fullUrl);
  reward.fullPromise ??= (async () => {
    const cipher = await fetchCipher(reward.view);
    const bytes = await decryptBytes(rewardKey(reward), b64ToBytes(reward.view.iv), cipher);
    reward.fullUrl = URL.createObjectURL(new Blob([bytes], { type: reward.view.mime }));
    return reward.fullUrl;
  })().catch((error) => {
    reward.fullPromise = null;
    throw error;
  });
  return reward.fullPromise;
}

function formatBytes(n) {
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} МБ`;
  if (n >= 1024) return `${Math.round(n / 1024)} КБ`;
  return `${n} Б`;
}

// Окно загрузки собирается один раз; дальше меняются только числа и scaleX.
function showProgress(title, ratio, label, loaded, total) {
  let box = document.getElementById('dl-progress');
  if (!box) {
    box = h('div', { id: 'dl-progress', class: 'dl-progress', role: 'status' }, [
      h('p', { class: 'dl-label' }),
      h('p', { class: 'dl-title' }),
      h('div', { class: 'progress', 'aria-hidden': 'true' }, [h('span')]),
      h('p', { class: 'dl-count' }),
    ]);
    document.body.append(box);
  }
  const pct = Math.max(0, Math.min(100, Math.round(ratio * 100)));
  box.setAttribute('data-progress', String(pct));
  box.querySelector('.dl-label').textContent = label;
  box.querySelector('.dl-title').textContent = title;
  box.querySelector('.progress > span').style.transform = `scaleX(${pct / 100})`;
  box.querySelector('.dl-count').textContent = total ? `${formatBytes(loaded)} из ${formatBytes(total)}` : `${pct}%`;
}

function hideProgress() {
  document.getElementById('dl-progress')?.remove();
}

// Скачивание и расшифровка оригинала идут в Web Worker, куском по 1 МБ:
// ни шифртекст, ни результат целиком в куче JS не лежат, main thread свободен.
function runDownload(reward, onProgress) {
  const url = new URL(reward.file.path, document.baseURI).href;
  const iv = b64ToBytes(reward.file.iv);
  const key = rewardKey(reward);
  const size = reward.file.size;
  const inline = async () => {
    const response = await fetch(url);
    if (!response.ok || !response.body) throw new Error('asset');
    return decryptStreamToBlob(key, iv, response.body, size, 'image/png', onProgress);
  };
  if (typeof Worker === 'undefined') return inline();
  return new Promise((resolve, reject) => {
    let worker;
    try {
      worker = new Worker(new URL('./dl-worker.js?v=39a231e8', import.meta.url), { type: 'module' });
    } catch {
      inline().then(resolve, reject);
      return;
    }
    let started = false;
    worker.onmessage = ({ data }) => {
      started = true;
      if (data.type === 'progress') onProgress(data.bytes, data.ratio);
      else if (data.type === 'done') { worker.terminate(); resolve(data.blob); }
      else { worker.terminate(); reject(new Error('worker')); }
    };
    worker.onerror = () => {
      worker.terminate();
      if (started) reject(new Error('worker'));
      else inline().then(resolve, reject);
    };
    worker.postMessage({ url, key, iv, size });
  });
}

async function downloadOriginal(reward) {
  if (state.downloading) return;
  state.downloading = true;
  const total = reward.file.size || 0;
  showProgress(reward.title, 0, 'Скачиваем оригинал…', 0, total);
  try {
    const blob = await runDownload(reward, (bytes, ratio) => {
      showProgress(reward.title, ratio, ratio < 1 ? 'Скачиваем оригинал…' : 'Снимаем печать…', Math.min(bytes, total), total);
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = reward.filename;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    showProgress(reward.title, 1, 'Готово', total, total);
    setTimeout(hideProgress, 900);
  } catch {
    showProgress(reward.title, 0, 'Не вышло скачать. Нажми ещё раз.', 0, 0);
    setTimeout(hideProgress, 2200);
  } finally {
    state.downloading = false;
  }
}

// Ключи и имена файлов наград меняются при каждой сборке. Сохраняем факт
// открытия наград, а сами награды берём из текущего личного зашифрованного пакета.
function validSaved(saved) {
  const pack = state.pack;
  return Boolean(saved && saved.v === 1 && saved.rewardsUnlocked === true
    && Number.isInteger(saved.correctCount)
    && saved.correctCount >= 0
    && saved.correctCount <= (pack.quizLength ?? 15)
    && saved.score === pack.player.startScore + saved.correctCount
    && didPass(saved.score, pack.passScore)
    && typeof saved.title === 'string');
}

function bestSaved() {
  let best = validSaved(state.pack.priorResult) ? state.pack.priorResult : null;
  try {
    const raw = window.localStorage.getItem(state.saveKey);
    const local = raw ? JSON.parse(raw) : null;
    if (validSaved(local) && (!best || local.score > best.score)) best = local;
  } catch { /* Хранилище недоступно или запись повреждена. */ }
  return best;
}

function saveResult(score) {
  const pack = state.pack;
  if (!didPass(score, pack.passScore)) return;
  const previous = bestSaved();
  if (previous && previous.score >= score) return;
  const saved = {
    v: 1,
    score,
    correctCount: state.correctCount,
    title: titleFor(score, pack.titles),
    rewardsUnlocked: true,
  };
  try {
    window.localStorage.setItem(state.saveKey, JSON.stringify(saved));
  } catch { /* Без хранилища сайт работает как обычно. */ }
}

async function renderSavedResult() {
  const saved = bestSaved();
  if (!saved) {
    renderStart();
    return;
  }
  closeViewer();
  state.score = saved.score;
  state.correctCount = saved.correctCount;
  state.rewardError = false;
  if (!state.rewards) {
    mount(h('p', { class: 'loading' }, 'Загружаем награды…'));
    try {
      await ensureRewards();
    } catch {
      state.rewardError = true;
    }
  }
  renderResult(saved, false);
}

function savedRewardsButton() {
  return h('button', {
    class: 'btn ghost',
    type: 'button',
    'data-action': 'saved-rewards',
    onClick: renderSavedResult,
  }, 'К наградам');
}

async function finish() {
  if (state.finishing) return;
  state.finishing = true;
  const score = state.pack.player.startScore + state.correctCount;
  state.score = score;
  const hadSaved = Boolean(bestSaved());
  if (didPass(score, state.pack.passScore)) {
    mount(h('p', { class: 'loading' }, 'Загружаем награды…'));
    try {
      await ensureRewards();
    } catch {
      state.rewardError = true;
    }
    saveResult(score);
  }
  renderResult(null, hadSaved);
  state.finishing = false;
}

function rewardsGrid() {
  return h('div', { class: 'rewards' }, state.rewards.map((reward, index) => h('figure', { class: reward.kind === 'coupon' ? 'reward coupon' : 'reward' }, [
    h('button', {
      class: 'shot',
      type: 'button',
      onClick: () => openViewer(index),
      'aria-label': `Открыть: ${reward.title}`,
    }, [h('img', { src: reward.thumbUrl, alt: reward.title, decoding: 'async' })]),
    h('figcaption', {}, reward.title),
    h('button', { class: 'dl', type: 'button', onClick: () => downloadOriginal(reward) }, 'Скачать'),
    reward.kind === 'coupon' && reward.note ? h('p', { class: 'coupon-note' }, reward.note) : null,
  ])));
}

function renderResult(saved = null, offerSaved = false) {
  const pack = state.pack;
  const score = state.score;
  const pass = didPass(score, pack.passScore);
  const gained = state.correctCount;
  const start = pack.player.startScore;
  document.title = `${pass ? 'Прошёл' : 'Не прошёл'} — Мрачный Свет`;
  let detail = `Верных ответов: ${gained} из ${pack.quizLength ?? state.queue?.length ?? 15}.`;
  if (start !== 0) detail += ` Старт ${formatScore(start)}, итог ${formatScore(score)}.`;
  const bits = [
    h('p', { class: pass ? 'ribbon pass' : 'ribbon fail' }, pass ? 'Успех' : 'Провал'),
    h('p', { class: 'score-big' }, formatScore(score)),
    h('p', { class: 'score-label' }, 'итоговый счёт'),
    h('h2', { class: 'joke' }, saved ? saved.title : titleFor(score, pack.titles)),
    h('p', { class: 'lede' }, detail),
    pass ? null : h('p', { class: 'lede' }, 'Можно попробовать ещё раз.'),
  ];
  if (pass && state.rewards) {
    bits.push(h('div', { class: 'rule', 'aria-hidden': 'true' }, [h('span')]));
    bits.push(h('h3', {}, 'Добыча'));
    bits.push(rewardsGrid());
    bits.push(h('p', { class: 'hint' }, 'Нажми на картину или купон — откроется целиком. «Скачать» отдаёт оригинал PNG.'));
  } else if (pass && state.rewardError) {
    bits.push(h('p', { class: 'lede' }, 'Награды не загрузились, обнови страницу.'));
  }
  if (saved) {
    bits.push(h('button', {
      class: 'btn ghost',
      type: 'button',
      'data-action': 'restart',
      onClick: begin,
    }, 'Пройти заново'));
  } else {
    const again = h('button', {
      class: pass ? 'btn ghost' : 'btn',
      type: 'button',
      'data-action': 'retake',
      onClick: retake,
    }, 'Пройти ещё раз');
    if (offerSaved && bestSaved()) bits.push(h('div', { class: 'result-actions' }, [again, savedRewardsButton()]));
    else bits.push(again);
  }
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
      h('img', { src: reward.fullUrl || reward.thumbUrl, alt: reward.title, decoding: 'async', class: reward.fullUrl ? 'full' : null }),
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
  upgradeViewerImage(reward);
  // Соседние картины подгружаем заранее: листание не ждёт сети.
  for (const delta of [1, -1]) {
    const neighbour = state.rewards[(state.viewer + delta + total) % total];
    ensureFull(neighbour).catch(() => {});
  }
}

// Сначала мгновенно показываем миниатюру, потом подменяем её крупным превью.
function upgradeViewerImage(reward) {
  if (reward.fullUrl) return;
  ensureFull(reward).then(async (url) => {
    const img = document.querySelector('#viewer img');
    if (!img || state.rewards?.[state.viewer] !== reward) return;
    const next = new Image();
    next.src = url;
    await next.decode().catch(() => {});
    if (state.rewards?.[state.viewer] === reward && document.querySelector('#viewer img') === img) {
      img.src = url;
      img.classList.add('full');
    }
  }).catch(() => {});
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
    if (!pack?.player || !Array.isArray(pack.pool) || !pack.pool.length || !pack.final) {
      renderLocked();
      return;
    }
    state.key = key;
    state.pack = pack;
    state.contentKey = await importAesKey(b64ToBytes(pack.contentKey), ['decrypt']);
    state.score = pack.player.startScore;
    state.correctCount = 0;
    state.saveKey = 'quiz-result-v1:' + await sha256Hex('quiz-result-v1:' + token);
    if (bestSaved()) await renderSavedResult();
    else renderStart();
  } catch {
    renderLocked();
  }
}

document.addEventListener('keydown', onKey);
boot();
