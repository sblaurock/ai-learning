// @ts-check
// DOM helpers shared by the chapter page and the quiz.

/**
 * Builds an element. Strings become text nodes, so curriculum text can never
 * be parsed as HTML.
 * @param {string} tag
 * @param {Record<string, string | boolean | undefined>} [attrs]
 * @param {...(Node | string | false | null | undefined)} children
 */
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs)) {
    if (value === undefined || value === false) continue;
    el.setAttribute(name, value === true ? '' : value);
  }
  for (const child of children) {
    if (child !== null && child !== undefined && child !== false) el.append(child);
  }
  return el;
}

/**
 * The one progress mark used everywhere: an empty ring, a ring filling like a
 * pie, or a filled tick. Decorative, since the text beside it says the same.
 * @param {number} done @param {number} total @param {boolean} [next]
 */
export function statusMark(done, total, next = false) {
  const state = total > 0 && done === total ? 'done' : done > 0 ? 'partial' : next ? 'next' : 'todo';
  const percent = total === 0 ? 0 : Math.round((100 * done) / total);
  return h('span', {
    class: `status ${state}`, 'aria-hidden': 'true',
    style: state === 'partial' ? `--p: ${percent}%` : undefined,
  });
}

export const srOnly = (/** @type {string} */ text) => h('span', { class: 'sr-only' }, text);

/** @param {string} iso */
export function formatDate(iso) {
  return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

/** @param {string} label @param {string | undefined} text @param {string} [className] */
export function note(label, text, className) {
  return text ? h('div', { class: className ? `note ${className}` : 'note' }, h('p', { class: 'eyebrow' }, label), h('p', {}, text)) : null;
}
