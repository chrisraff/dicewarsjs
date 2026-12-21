// jsdom doesn't apply external CSS or compute accessible names. Approximate
// only the naming rules our controls use (WCAG 2.5.3 Label in Name).
function content(el, spoken) {
  let text = '';
  for (const node of el.childNodes) {
    if (node.nodeType === Node.TEXT_NODE) text += node.data;
    if (node.nodeType !== Node.ELEMENT_NODE || node.hidden || node.style.display === 'none')
      continue;
    if (spoken ? node.getAttribute('aria-hidden') === 'true' : node.classList.contains('sr-only'))
      continue;
    text += content(node, spoken);
  }
  return text;
}

export const visibleText = el => content(el, false);

export function accessibleName(el) {
  const labelledBy = el.getAttribute('aria-labelledby');
  if (labelledBy) {
    return labelledBy
      .split(/\s+/)
      .map(id => el.ownerDocument.getElementById(id)?.textContent ?? '')
      .join(' ');
  }
  return el.getAttribute('aria-label')?.trim() || content(el, true);
}

export function spokenWords(text) {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}
