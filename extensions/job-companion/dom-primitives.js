// Canonical DOM primitives shared by fill.js and ai-apply-page.js.
// Injected functions cannot import, so scripts/field-engine.mjs inlines this
// module between `// <inline ...>` markers. Edit here, then run `npm run build`.

export function setNativeElementProp(el, prop, value) {
  const proto =
    el.tagName === 'TEXTAREA'
      ? HTMLTextAreaElement.prototype
      : el.tagName === 'SELECT'
        ? HTMLSelectElement.prototype
        : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, prop)?.set;
  if (setter) setter.call(el, value);
  else el[prop] = value;
}
