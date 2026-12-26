// Lightweight Declarative Virtual-DOM + Hooks Engine (HTML & SVG native support)

const SVG_NS = 'http://www.w3.org/2000/svg';
export const Fragment = Symbol('Fragment');

export function h(type, props, ...children) {
  const flat = [];
  flattenChildren(children, flat);
  return {
    type,
    props: props || {},
    children: flat,
    key: props && props.key != null ? String(props.key) : null,
  };
}

function flattenChildren(items, out) {
  for (let i = 0; i < items.length; i++) {
    const c = items[i];
    if (c === null || c === undefined || c === false || c === true) continue;
    if (Array.isArray(c)) {
      flattenChildren(c, out);
    } else if (typeof c === 'object' && c.type !== undefined) {
      if (c.type === Fragment) {
        flattenChildren(c.children, out);
      } else {
        out.push(c);
      }
    } else {
      out.push({ type: '#text', props: { nodeValue: String(c) }, children: [], key: null });
    }
  }
}

let currentInstance = null;
let currentHookIndex = 0;

export function useState(initial) {
  const inst = currentInstance;
  const idx = currentHookIndex++;
  if (idx >= inst.hooks.length) {
    const val = typeof initial === 'function' ? initial() : initial;
    inst.hooks.push({ type: 'state', value: val });
  }
  const hook = inst.hooks[idx];
  const setState = (next) => {
    const nextVal = typeof next === 'function' ? next(hook.value) : next;
    if (!Object.is(nextVal, hook.value)) {
      hook.value = nextVal;
      inst.root.scheduleRender();
    }
  };
  return [hook.value, setState];
}

export function useRef(initial) {
  const inst = currentInstance;
  const idx = currentHookIndex++;
  if (idx >= inst.hooks.length) {
    inst.hooks.push({ type: 'ref', current: initial });
  }
  return inst.hooks[idx];
}

export function useMemo(factory, deps) {
  const inst = currentInstance;
  const idx = currentHookIndex++;
  if (idx >= inst.hooks.length) {
    const value = factory();
    inst.hooks.push({ type: 'memo', value, deps });
    return value;
  }
  const hook = inst.hooks[idx];
  if (!deps || !hook.deps || !depsEqual(deps, hook.deps)) {
    hook.value = factory();
    hook.deps = deps;
  }
  return hook.value;
}

export function useCallback(fn, deps) {
  return useMemo(() => fn, deps);
}

export function useEffect(effect, deps) {
  const inst = currentInstance;
  const idx = currentHookIndex++;
  if (idx >= inst.hooks.length) {
    const hook = { type: 'effect', effect, deps, cleanup: null, dirty: true };
    inst.hooks.push(hook);
    inst.root.pendingEffects.push(hook);
    return;
  }
  const hook = inst.hooks[idx];
  if (!deps || !hook.deps || !depsEqual(deps, hook.deps)) {
    hook.effect = effect;
    hook.deps = deps;
    hook.dirty = true;
    inst.root.pendingEffects.push(hook);
  }
}

function depsEqual(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (!Object.is(a[i], b[i])) return false;
  }
  return true;
}

function cleanupInstance(inst) {
  if (!inst) return;
  if (inst.hooks) {
    for (const hk of inst.hooks) {
      if (hk.type === 'effect' && typeof hk.cleanup === 'function') {
        try { hk.cleanup(); } catch (_) { /* ignore */ }
        hk.cleanup = null;
      }
    }
  }
  if (inst.childInst) cleanupInstance(inst.childInst);
  if (inst.childInstances) {
    for (const ci of inst.childInstances) cleanupInstance(ci);
  }
}

function applyProps(dom, oldProps, newProps, isSvg) {
  const prev = oldProps || {};
  const next = newProps || {};

  // Remove old props/listeners
  for (const k of Object.keys(prev)) {
    if (k === 'key' || k === 'ref' || k === 'children') continue;
    if (!(k in next)) {
      if (k.startsWith('on') && dom._listeners && dom._listeners[k]) {
        const { eventName, handler } = dom._listeners[k];
        dom.removeEventListener(eventName, handler);
        delete dom._listeners[k];
      } else if (k === 'className' || k === 'class') {
        dom.removeAttribute('class');
      } else if (k === 'style') {
        dom.removeAttribute('style');
      } else if (k === 'dangerouslySetInnerHTML') {
        dom.innerHTML = '';
      } else if (!isSvg && (k === 'checked' || k === 'disabled' || k === 'selected')) {
        dom[k] = false;
        dom.removeAttribute(k);
      } else {
        dom.removeAttribute(k);
      }
    }
  }

  // Set new props/listeners
  for (const k of Object.keys(next)) {
    if (k === 'key' || k === 'children') continue;
    const val = next[k];
    const oldVal = prev[k];

    if (k === 'ref') {
      if (typeof val === 'function') val(dom);
      else if (val && typeof val === 'object') val.current = dom;
      continue;
    }

    if (k.startsWith('on') && typeof val === 'function') {
      if (!dom._listeners) dom._listeners = {};
      let eventName = k.slice(2).toLowerCase();
      // React-like immediate onChange on text/number/date inputs & textareas
      if (
        eventName === 'change' &&
        !isSvg &&
        (dom.tagName === 'TEXTAREA' ||
          (dom.tagName === 'INPUT' &&
            dom.type !== 'checkbox' &&
            dom.type !== 'radio' &&
            dom.type !== 'file'))
      ) {
        eventName = 'input';
      }
      if (dom._listeners[k]) {
        if (dom._listeners[k].fn === val && dom._listeners[k].eventName === eventName) continue;
        dom.removeEventListener(dom._listeners[k].eventName, dom._listeners[k].handler);
      }
      const handler = (e) => dom._listeners[k].fn(e);
      dom._listeners[k] = { eventName, fn: val, handler };
      dom.addEventListener(eventName, handler);
      continue;
    }

    if (k === 'className' || k === 'class') {
      if (val !== oldVal) {
        if (val) dom.setAttribute('class', val);
        else dom.removeAttribute('class');
      }
      continue;
    }

    if (k === 'style') {
      if (typeof val === 'string') {
        dom.setAttribute('style', val);
      } else if (val && typeof val === 'object') {
        if (oldVal && typeof oldVal === 'object') {
          for (const sk of Object.keys(oldVal)) {
            if (!(sk in val)) dom.style[sk] = '';
          }
        } else {
          dom.removeAttribute('style');
        }
        for (const [sk, sv] of Object.entries(val)) {
          if (sk.startsWith('--')) dom.style.setProperty(sk, sv ?? '');
          else dom.style[sk] = sv ?? '';
        }
      } else {
        dom.removeAttribute('style');
      }
      continue;
    }

    if (k === 'dangerouslySetInnerHTML') {
      const html = val && val.__html != null ? val.__html : '';
      if (!oldVal || oldVal.__html !== html) dom.innerHTML = html;
      continue;
    }

    if (!isSvg && k === 'value' && (dom.tagName === 'INPUT' || dom.tagName === 'TEXTAREA' || dom.tagName === 'SELECT')) {
      const strVal = val == null ? '' : String(val);
      if (dom.value !== strVal) dom.value = strVal;
      continue;
    }

    if (!isSvg && (k === 'checked' || k === 'disabled' || k === 'multiple' || k === 'readOnly' || k === 'required')) {
      dom[k] = Boolean(val);
      continue;
    }

    if (val === false || val === null || val === undefined) {
      dom.removeAttribute(k);
    } else if (val === true) {
      dom.setAttribute(k, '');
    } else if (val !== oldVal) {
      dom.setAttribute(k, String(val));
    }
  }

  // Ensure <select> keeps its value after option children mount/update
  if (!isSvg && dom.tagName === 'SELECT' && 'value' in next) {
    const strVal = next.value == null ? '' : String(next.value);
    if (dom.value !== strVal) dom.value = strVal;
  }
}

function reconcile(parentDom, oldInst, vnode, root, isSvg) {
  if (!vnode) {
    if (oldInst) {
      if (oldInst.dom && oldInst.dom.parentNode === parentDom) {
        parentDom.removeChild(oldInst.dom);
      }
      cleanupInstance(oldInst);
    }
    return null;
  }

  // Functional Component
  if (typeof vnode.type === 'function') {
    const inst =
      oldInst && oldInst.type === vnode.type && oldInst.key === vnode.key
        ? oldInst
        : { type: vnode.type, key: vnode.key, hooks: [], root, childInst: null, dom: null };

    if (oldInst && inst !== oldInst) {
      if (oldInst.dom && oldInst.dom.parentNode === parentDom) {
        parentDom.removeChild(oldInst.dom);
      }
      cleanupInstance(oldInst);
    }

    currentInstance = inst;
    currentHookIndex = 0;
    const rendered = vnode.type({ ...vnode.props, children: vnode.children });
    currentInstance = null;

    let normalized = rendered;
    if (normalized === null || normalized === undefined || normalized === false || normalized === true) {
      normalized = { type: '#comment', props: {}, children: [], key: null };
    } else if (Array.isArray(normalized) || normalized.type === Fragment) {
      const items = Array.isArray(normalized) ? normalized : normalized.children;
      normalized = { type: 'div', props: { style: 'display:contents' }, children: items, key: null };
    } else if (typeof normalized !== 'object') {
      normalized = { type: '#text', props: { nodeValue: String(normalized) }, children: [], key: null };
    }

    inst.childInst = reconcile(parentDom, inst.childInst, normalized, root, isSvg);
    inst.dom = inst.childInst ? inst.childInst.dom : null;
    return inst;
  }

  // Text or Comment Node
  if (vnode.type === '#text' || vnode.type === '#comment') {
    if (oldInst && oldInst.type === vnode.type) {
      if (vnode.type === '#text' && oldInst.dom.nodeValue !== vnode.props.nodeValue) {
        oldInst.dom.nodeValue = vnode.props.nodeValue;
      }
      return oldInst;
    }
    if (oldInst) {
      if (oldInst.dom && oldInst.dom.parentNode === parentDom) {
        parentDom.removeChild(oldInst.dom);
      }
      cleanupInstance(oldInst);
    }
    const dom =
      vnode.type === '#text'
        ? document.createTextNode(vnode.props.nodeValue)
        : document.createComment('');
    parentDom.appendChild(dom);
    return { type: vnode.type, key: vnode.key, dom, props: vnode.props, childInstances: [] };
  }

  // Host DOM Element (HTML or SVG)
  const nextIsSvg = isSvg || vnode.type === 'svg';
  const canReuse =
    oldInst &&
    oldInst.type === vnode.type &&
    oldInst.key === vnode.key &&
    Boolean(oldInst.isSvg) === Boolean(nextIsSvg);

  if (!canReuse) {
    if (oldInst) {
      const nextDom = nextIsSvg
        ? document.createElementNS(SVG_NS, vnode.type)
        : document.createElement(vnode.type);
      const inst = {
        type: vnode.type,
        key: vnode.key,
        isSvg: nextIsSvg,
        dom: nextDom,
        props: vnode.props,
        childInstances: [],
      };
      inst.childInstances = reconcileChildren(nextDom, [], vnode.children, root, nextIsSvg && vnode.type !== 'foreignObject');
      applyProps(nextDom, null, vnode.props, nextIsSvg);
      if (oldInst.dom && oldInst.dom.parentNode === parentDom) {
        parentDom.replaceChild(nextDom, oldInst.dom);
      } else {
        parentDom.appendChild(nextDom);
      }
      cleanupInstance(oldInst);
      return inst;
    }

    const dom = nextIsSvg
      ? document.createElementNS(SVG_NS, vnode.type)
      : document.createElement(vnode.type);
    const inst = {
      type: vnode.type,
      key: vnode.key,
      isSvg: nextIsSvg,
      dom,
      props: vnode.props,
      childInstances: [],
    };
    inst.childInstances = reconcileChildren(dom, [], vnode.children, root, nextIsSvg && vnode.type !== 'foreignObject');
    applyProps(dom, null, vnode.props, nextIsSvg);
    parentDom.appendChild(dom);
    return inst;
  }

  // Update existing DOM element in-place
  oldInst.childInstances = reconcileChildren(
    oldInst.dom,
    oldInst.childInstances || [],
    vnode.children,
    root,
    nextIsSvg && vnode.type !== 'foreignObject'
  );
  applyProps(oldInst.dom, oldInst.props, vnode.props, nextIsSvg);
  oldInst.props = vnode.props;
  return oldInst;
}

function reconcileChildren(parentDom, oldChildren, newVNodes, root, isSvg) {
  const keyedOld = new Map();
  const unkeyedOld = [];

  for (let i = 0; i < oldChildren.length; i++) {
    const ch = oldChildren[i];
    if (!ch) continue;
    if (ch.key !== null && ch.key !== undefined) {
      keyedOld.set(ch.key, ch);
    } else {
      unkeyedOld.push(ch);
    }
  }

  let unkeyedIdx = 0;
  const nextInstances = [];

  for (let i = 0; i < newVNodes.length; i++) {
    const vnode = newVNodes[i];
    let matchedOld = null;
    if (vnode.key !== null && vnode.key !== undefined) {
      matchedOld = keyedOld.get(vnode.key) || null;
      if (matchedOld) keyedOld.delete(vnode.key);
    } else if (unkeyedIdx < unkeyedOld.length) {
      matchedOld = unkeyedOld[unkeyedIdx++];
    }

    const nextInst = reconcile(parentDom, matchedOld, vnode, root, isSvg);
    if (nextInst) nextInstances.push(nextInst);
  }

  // Remove leftover old nodes
  for (const leftover of keyedOld.values()) {
    if (leftover.dom && leftover.dom.parentNode === parentDom) {
      parentDom.removeChild(leftover.dom);
    }
    cleanupInstance(leftover);
  }
  for (let i = unkeyedIdx; i < unkeyedOld.length; i++) {
    const leftover = unkeyedOld[i];
    if (leftover && leftover.dom && leftover.dom.parentNode === parentDom) {
      parentDom.removeChild(leftover.dom);
    }
    cleanupInstance(leftover);
  }

  // Ensure DOM child order matches nextInstances
  let cursor = parentDom.firstChild;
  for (let i = 0; i < nextInstances.length; i++) {
    const dom = nextInstances[i].dom;
    if (!dom) continue;
    if (dom !== cursor) {
      parentDom.insertBefore(dom, cursor);
    } else {
      cursor = cursor.nextSibling;
    }
  }

  return nextInstances;
}

export function createRoot(container) {
  const root = {
    container,
    rootVNode: null,
    rootInst: null,
    scheduled: false,
    pendingEffects: [],
    render(vnode) {
      root.rootVNode = vnode;
      root.flush();
    },
    scheduleRender() {
      if (root.scheduled) return;
      root.scheduled = true;
      queueMicrotask(() => {
        root.scheduled = false;
        root.flush();
      });
    },
    flush() {
      if (!root.rootVNode) return;
      root.pendingEffects = [];
      root.rootInst = reconcile(container, root.rootInst, root.rootVNode, root, false);
      const effects = root.pendingEffects.slice();
      root.pendingEffects = [];
      for (const hk of effects) {
        if (!hk.dirty) continue;
        hk.dirty = false;
        if (typeof hk.cleanup === 'function') {
          try { hk.cleanup(); } catch (_) { /* ignore */ }
          hk.cleanup = null;
        }
        const cleanup = hk.effect();
        if (typeof cleanup === 'function') hk.cleanup = cleanup;
      }
    },
  };
  return root;
}
