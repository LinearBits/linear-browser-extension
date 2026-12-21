// Canonical DOM primitives shared by fill.js and ai-apply-page.js.
// Exported as a self-contained pageDep registrar for chrome.scripting.executeScript.
export function registerDomPrimitives() {
  const ns = (globalThis.__ljPage = globalThis.__ljPage || {});
  if (ns.setNativeElementProp) return ns;
  ns.setNativeElementProp = function setNativeElementProp(el, prop, value) {
    const proto =
      el.tagName === 'TEXTAREA'
        ? HTMLTextAreaElement.prototype
        : el.tagName === 'SELECT'
          ? HTMLSelectElement.prototype
          : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, prop)?.set;
    if (setter) setter.call(el, value);
    else el[prop] = value;
  };
  return ns;
}
registerDomPrimitives.isPageDep = true;
registerDomPrimitives.provides = '__ljPage.setNativeElementProp';

export function setNativeElementProp(el, prop, value) {
  return registerDomPrimitives().setNativeElementProp(el, prop, value);
}
