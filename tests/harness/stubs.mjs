/** Just enough of a browser for Foundry's client code to be imported in Node. */
import { registerHooks } from 'node:module';
import { appUrl } from './paths.mjs';

registerHooks({
  resolve(specifier, context, next) {
    if (/setup\/(_module|setup)\.mjs$/.test(specifier)) {
      return { url: 'data:text/javascript,export default class Setup {}', shortCircuit: true };
    }
    for (const scope of ['common', 'client']) {
      if (specifier.startsWith(`@${scope}/`)) return { url: appUrl(`${scope}/${specifier.slice(scope.length + 2)}`), shortCircuit: true };
    }
    return next(specifier, context);
  },
  load(url, context, next) {
    if (!url.endsWith('.pegjs')) return next(url, context);
    return { format: 'module', shortCircuit: true,
      source: 'export const parse = () => []; export const SyntaxError = Error; export default { parse };' };
  },
});

/** An object that answers to any property, call or construction. */
export function stub(name) {
  return new Proxy(function () {}, {
    get(target, key) {
      if (key === Symbol.toPrimitive) return () => name;
      if (key === Symbol.iterator) return function* () {};
      if (key === Symbol.hasInstance) return () => false;
      if (key === 'prototype') return target.prototype;
      if (key === 'then') return undefined;
      return (target[key] ??= stub(`${name}.${String(key)}`));
    },
    construct: () => ({}),
    apply: () => stub(`${name}()`),
  });
}

for (const key of ['window', 'document', 'PIXI', 'HTMLElement', 'Element', 'Node', 'navigator', 'location',
  'localStorage', 'sessionStorage', 'customElements', 'AudioContext', 'AudioWorkletNode', 'Image', 'DOMParser',
  'MutationObserver', 'ResizeObserver', 'IntersectionObserver', 'jQuery', '$', 'Handlebars', 'ClipperLib', 'io',
  'requestAnimationFrame', 'CSS', 'HTMLInputElement', 'getComputedStyle', 'screen', 'DragEvent', 'KeyboardEvent',
  'PointerEvent', 'MouseEvent', 'ElementInternals', 'CSSStyleSheet', 'CSSLayerStatementRule', 'CSSLayerBlockRule',
  'WebGL2RenderingContext', 'HandlebarsIntl', 'showdown', 'BiquadFilterNode', 'ConvolverNode', 'Worker']) {
  Object.defineProperty(globalThis, key, { value: stub(key), configurable: true, writable: true });
}
