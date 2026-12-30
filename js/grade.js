// Lenient free-text check. Case, ё/е, spaces, hyphens and punctuation do not matter.
// One substitution, insertion or deletion is allowed only when the longer
// normalized string is longer than 4 characters. Shorter answers must match exactly.

export function normalizeAnswer(value) {
  return String(value ?? '')
    .toLocaleLowerCase('ru')
    .replace(/ё/g, 'е')
    .replace(/[^\p{L}\p{N}]/gu, '');
}

export function levenshtein(a, b) {
  if (a === b) return 0;
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  if (Math.abs(m - n) > 1) return Math.abs(m - n);
  let prev = new Array(n + 1);
  let cur = new Array(n + 1);
  for (let j = 0; j <= n; j += 1) prev[j] = j;
  for (let i = 1; i <= m; i += 1) {
    cur[0] = i;
    for (let j = 1; j <= n; j += 1) {
      const cost = a.charCodeAt(i - 1) === b.charCodeAt(j - 1) ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
    }
    [prev, cur] = [cur, prev];
  }
  return prev[n];
}

export function answerMatches(input, accepted, rejected, strict = false) {
  const norm = normalizeAnswer(input);
  if (!norm) return false;
  // Ответы из списка «Не засчитывать» не проходят ни в каком написании,
  // даже если они на одну опечатку от верного.
  for (const raw of rejected || []) {
    if (norm === normalizeAnswer(raw)) return false;
  }
  for (const raw of accepted || []) {
    const candidate = normalizeAnswer(raw);
    if (!candidate) continue;
    if (norm === candidate) return true;
    if (strict) continue;
    if (Math.max(norm.length, candidate.length) <= 4) continue;
    if (levenshtein(norm, candidate) <= 1) return true;
  }
  return false;
}

export function titleFor(score, titles) {
  const sorted = [...(titles || [])].sort((a, b) => a.max - b.max);
  for (const row of sorted) {
    if (score <= row.max) return row.text;
  }
  return sorted.length ? sorted[sorted.length - 1].text : '';
}

export function didPass(score, passScore) {
  return score >= passScore;
}
