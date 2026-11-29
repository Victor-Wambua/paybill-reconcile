// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  showUpdateBanner,
  watchForUpdate,
  type UpdateWatchTarget,
  type VisibilitySource,
} from '../src/lib/swUpdate';

function container(controller: ServiceWorker | null) {
  const listeners: (() => void)[] = [];
  const c: UpdateWatchTarget = { controller, addEventListener: (_t, l) => listeners.push(l) };
  return { c, fire: () => listeners.forEach((l) => l()) };
}
const doc = () => {
  const listeners: (() => void)[] = [];
  const d: VisibilitySource = {
    visibilityState: 'hidden',
    addEventListener: (_t, l) => listeners.push(l),
  };
  return {
    d,
    show: () => {
      (d as { visibilityState: string }).visibilityState = 'visible';
      listeners.forEach((l) => l());
    },
  };
};

afterEach(() => {
  document.body.innerHTML = '';
  vi.useRealTimers();
});

describe('watchForUpdate', () => {
  it('does not call it an update the first time a worker takes control', () => {
    const { c, fire } = container(null);
    const onUpdate = vi.fn();
    watchForUpdate(c, { update: async () => undefined }, onUpdate, doc().d);
    fire();
    expect(onUpdate).not.toHaveBeenCalled();
  });
  it('announces once when a new worker replaces the one in charge', () => {
    const { c, fire } = container({} as ServiceWorker);
    const onUpdate = vi.fn();
    watchForUpdate(c, { update: async () => undefined }, onUpdate, doc().d);
    fire();
    fire();
    expect(onUpdate).toHaveBeenCalledTimes(1);
  });
  it('asks the browser to look for a new worker when the tab comes back', () => {
    const update = vi.fn(async () => undefined);
    const { d, show } = doc();
    watchForUpdate(container(null).c, { update }, () => undefined, d);
    show();
    expect(update).toHaveBeenCalledTimes(1);
  });
});

describe('showUpdateBanner', () => {
  it('adds a bar with a live message, a Reload button and a Not now button, and never moves focus', () => {
    vi.useFakeTimers();
    const reload = vi.fn();
    const before = document.activeElement;
    const bar = showUpdateBanner(document, reload);
    expect(document.body.firstElementChild).toBe(bar);
    expect(bar.querySelector('[role=status]')?.textContent).toBe('');
    vi.advanceTimersByTime(150);
    expect(bar.querySelector('[role=status]')?.textContent).toBe(
      'A new version is ready. Reload to use it.',
    );
    (bar.querySelector('button.primary') as HTMLButtonElement).click();
    expect(reload).toHaveBeenCalled();
    (bar.querySelectorAll('button')[1] as HTMLButtonElement).click();
    expect(document.body.contains(bar)).toBe(false);
    expect(document.activeElement).toBe(before);
  });
});
