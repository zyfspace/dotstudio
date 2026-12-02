'use client';

import { useLayoutEffect, useRef } from 'react';

/**
 * Makes the browser/OS back gesture close overlays (drawers, modals, sheets)
 * instead of navigating the page underneath them.
 *
 * Every open overlay layer owns one same-URL history entry above the page's
 * own entry. Back pops that entry and closes the top layer.
 *
 * Closing a layer from the UI (X, backdrop, Esc, or a link inside it) never
 * traverses history: its entry just goes stale. Traversing there raced with
 * the route push that often follows (View invoice, menu links): when the
 * traversal landed late it undid the navigation. Instead:
 * - a route push or replace takes over the top entry (replaceState), so the
 *   new page sits right above the page the overlay was opened on;
 * - opening a layer again reuses a stale entry;
 * - Back onto a stale entry is skipped, so it still feels like one press.
 */

let installed = false;
let nativePush: History['pushState'];
let nativeReplace: History['replaceState'];

// Same-URL entries we pushed above the page entry. The first `currentDepth`
// belong to open layers; the rest are stale and sit on top.
let entries = 0;
let currentDepth = 0;
// Traversals we start for Back that Next.js must handle as usual.
let passThrough = 0;
let closeTopLayer: (() => void) | null = null;

function pushOverlayEntry() {
  const state = { ...(window.history.state ?? {}), __dotOverlay: true };
  nativePush(state, '', window.location.href);
  entries += 1;
}

// Gives every open layer an entry. Entries of closed layers stay as stale.
function reconcile() {
  while (entries < currentDepth) pushOverlayEntry();
}

function changesUrl(url: string | URL | null | undefined) {
  if (url === undefined || url === null) return false;
  try {
    return new URL(String(url), window.location.href).href !== window.location.href;
  } catch {
    return false;
  }
}

function install() {
  if (installed || typeof window === 'undefined') return;
  installed = true;

  nativePush = window.history.pushState.bind(window.history);
  nativeReplace = window.history.replaceState.bind(window.history);

  window.history.pushState = function pushState(...args: Parameters<History['pushState']>) {
    // A skip-back that had no page to land on never fires popstate.
    passThrough = 0;
    // Route push with overlay entries on top: the new route takes over the
    // top entry, then layers still open (e.g. saving a project opens its
    // drawer on /projects) get fresh entries above it.
    if (entries > 0) {
      nativeReplace(...args);
      entries = 0;
      reconcile();
      return;
    }
    return nativePush(...args);
  };

  window.history.replaceState = function replaceState(...args: Parameters<History['replaceState']>) {
    if (entries > 0 && changesUrl(args[2])) {
      nativeReplace(...args);
      entries = 0;
      reconcile();
      return;
    }
    return nativeReplace(...args);
  };

  // Capture phase on window runs before Next.js' own popstate listener.
  window.addEventListener(
    'popstate',
    (event) => {
      if (passThrough > 0) {
        passThrough -= 1;
        return;
      }
      if (entries === 0) return;
      event.stopImmediatePropagation();

      const stale = entries > currentDepth;
      entries -= 1;
      if (!stale) {
        // Popped an open layer's entry: close that layer.
        currentDepth -= 1;
        closeTopLayer?.();
        return;
      }
      if (currentDepth > 0) {
        // Popped a stale entry while a layer is open: Back closes the layer;
        // its entry (now on top) goes stale.
        closeTopLayer?.();
        return;
      }
      // Popped a stale entry with nothing open: carry on to the previous page.
      const count = entries + 1;
      entries = 0;
      passThrough += 1;
      window.history.go(-count);
    },
    true
  );
}

/**
 * @param depth number of overlay layers currently open
 * @param closeTop closes the top-most open layer
 */
export function useOverlayBackStack(depth: number, closeTop: () => void) {
  const closeTopRef = useRef(closeTop);
  closeTopRef.current = closeTop;

  useLayoutEffect(() => {
    install();
    closeTopLayer = () => closeTopRef.current();
    return () => {
      closeTopLayer = null;
    };
  }, []);

  // Layout effect so the stack is in sync before any transition commit
  // (Next.js writes history in an insertion effect of a later commit).
  useLayoutEffect(() => {
    currentDepth = depth;
    reconcile();
  }, [depth]);
}
