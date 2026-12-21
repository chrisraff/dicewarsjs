/**
 * WCAG 2.5.3 Label in Name checks for jsdom, which computes neither accessible
 * names nor layout. These helpers cover the subset of the accname algorithm the
 * game's controls use, and let a test hide elements the way a stylesheet would.
 */

function displayed(el) {
  return !el.hidden && el.style.display !== 'none';
}

/** Text an element shows on screen: skips `display: none` and `.sr-only`, keeps `aria-hidden`. */
export function visibleText(el) {
  let text = '';
  for (const node of el.childNodes) {
    if (node.nodeType === Node.TEXT_NODE) text += node.data;
    else if (node.nodeType === Node.ELEMENT_NODE && displayed(node)) {
      if (!node.classList.contains('sr-only')) text += visibleText(node);
    }
  }
  return text;
}

function nameFromContent(el) {
  let text = '';
  for (const node of el.childNodes) {
    if (node.nodeType === Node.TEXT_NODE) text += node.data;
    else if (
      node.nodeType === Node.ELEMENT_NODE &&
      displayed(node) &&
      node.getAttribute('aria-hidden') !== 'true'
    ) {
      text += nameFromContent(node);
    }
  }
  return text;
}

/**
 * The accessible name of a control: `aria-labelledby`, then `aria-label`, then
 * its content without hidden or `aria-hidden` descendants. Visually hidden
 * (`.sr-only`) text counts, as it does in a browser.
 */
export function accessibleName(el) {
  const labelledBy = el.getAttribute('aria-labelledby');
  if (labelledBy) {
    return labelledBy
      .split(/\s+/)
      .map(id => el.ownerDocument.getElementById(id)?.textContent ?? '')
      .join(' ');
  }
  const label = el.getAttribute('aria-label')?.trim();
  return label || nameFromContent(el);
}

/** Lower case, punctuation as spaces, whitespace collapsed: how voice control compares words. */
export function spokenWords(text) {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/**
 * Selectors that a stylesheet sets to `display: none` and that mention `scope`
 * (a class such as `.tt-group`), so a test can try every layout's hiding rules.
 */
export function hidingSelectors(css, scope) {
  const selectors = new Set();
  const rules = css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g);
  for (const [, selectorList, body] of rules) {
    if (!/display:\s*none/.test(body)) continue;
    for (const selector of selectorList.split(',')) {
      const trimmed = selector.trim();
      if (trimmed.includes(scope)) selectors.add(trimmed);
    }
  }
  return [...selectors];
}

/** Hide what `selectors` match inside `root`, as a media query would; returns an undo function. */
export function hideLike(root, selectors) {
  const hidden = selectors.flatMap(selector => [...root.querySelectorAll(selector)]);
  for (const el of hidden) el.style.display = 'none';
  return () => {
    for (const el of hidden) el.style.display = '';
  };
}
