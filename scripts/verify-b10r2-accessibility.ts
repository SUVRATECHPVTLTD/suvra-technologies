import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import axe from 'axe-core';
import { JSDOM } from 'jsdom';

import { AdminLayout } from '../apps/admin/src/components/AdminLayout.tsx';
import { ConfirmDialog } from '../apps/admin/src/components/ConfirmDialog.tsx';
import { AuthProvider } from '../apps/admin/src/lib/authContext.tsx';
import { AccessStatusScreen } from '../apps/admin/src/pages/AccessStatusScreen.tsx';
import { AssistantLauncher } from '../src/components/chatbot/AssistantLauncher.tsx';
import { AssistantPanel } from '../src/components/chatbot/AssistantPanel.tsx';
import { AssistantProvider } from '../src/components/chatbot/AssistantProvider.tsx';
import { FormField } from '../src/components/forms/FormField.tsx';
import { MultiStepEnquiryForm } from '../src/components/forms/MultiStepEnquiryForm.tsx';
import { MobileNavigation } from '../src/components/layout/MobileNavigation.tsx';
import { ThemeProvider } from '../src/context/ThemeContext.tsx';
import { ToastProvider } from '../src/context/ToastContext.tsx';

const REPO_ROOT = process.cwd();
const DIST_DIR = path.join(REPO_ROOT, 'dist');

async function runAxeOnHtml(html: string, url = 'http://127.0.0.1/') {
  const dom = new JSDOM(html, { url, pretendToBeVisual: true });
  try {
    const results = await axe.run(dom.window.document.documentElement as unknown as Element, {
      rules: {
        // jsdom does not compute external CSS stylesheet colors
        'color-contrast': { enabled: false },
      },
    });
    return results;
  } finally {
    dom.window.close();
  }
}

function setupJsdomEnv(url = 'http://127.0.0.1/') {
  const dom = new JSDOM(
    '<!doctype html><html lang="en"><head><title>Accessibility Test</title></head><body><div id="root"></div></body></html>',
    { url, pretendToBeVisual: true }
  );
  const g = globalThis as Record<string, unknown>;
  const saved: Record<string, unknown> = {};
  const keys = [
    'window',
    'document',
    'navigator',
    'HTMLElement',
    'HTMLButtonElement',
    'HTMLTextAreaElement',
    'HTMLInputElement',
    'HTMLSelectElement',
    'Node',
    'NodeFilter',
    'Element',
    'KeyboardEvent',
    'Event',
    'MouseEvent',
    'getComputedStyle',
    'requestAnimationFrame',
    'cancelAnimationFrame',
    'matchMedia',
    'IS_REACT_ACT_ENVIRONMENT',
  ];
  for (const k of keys) {
    saved[k] = Object.getOwnPropertyDescriptor(g, k);
  }

  const assignGlobal = (k: string, value: unknown) => {
    Object.defineProperty(g, k, {
      value,
      configurable: true,
      writable: true,
    });
  };

  assignGlobal('window', dom.window);
  assignGlobal('document', dom.window.document);
  assignGlobal('navigator', dom.window.navigator);
  assignGlobal('HTMLElement', dom.window.HTMLElement);
  assignGlobal('HTMLButtonElement', dom.window.HTMLButtonElement);
  assignGlobal('HTMLTextAreaElement', dom.window.HTMLTextAreaElement);
  assignGlobal('HTMLInputElement', dom.window.HTMLInputElement);
  assignGlobal('HTMLSelectElement', dom.window.HTMLSelectElement);
  assignGlobal('Node', dom.window.Node);
  assignGlobal('NodeFilter', dom.window.NodeFilter);
  assignGlobal('Element', dom.window.Element);
  assignGlobal('KeyboardEvent', dom.window.KeyboardEvent);
  assignGlobal('Event', dom.window.Event);
  assignGlobal('MouseEvent', dom.window.MouseEvent);
  assignGlobal('getComputedStyle', dom.window.getComputedStyle.bind(dom.window));
  assignGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    cb(0);
    return 0;
  });
  assignGlobal('cancelAnimationFrame', () => {});
  const mockMatchMedia = (query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  });
  (dom.window as unknown as Record<string, unknown>).matchMedia = mockMatchMedia;
  assignGlobal('matchMedia', mockMatchMedia);
  (dom.window.HTMLElement.prototype as unknown as Record<string, unknown>).scrollTo = () => {};
  assignGlobal('IS_REACT_ACT_ENVIRONMENT', true);

  return {
    dom,
    cleanup() {
      for (const k of keys) {
        const desc = saved[k] as PropertyDescriptor | undefined;
        if (desc) {
          Object.defineProperty(g, k, desc);
        } else {
          delete g[k];
        }
      }
      dom.window.close();
    },
  };
}

async function main() {
  const checkedItems: Array<{ target: string; violations: number }> = [];

  // 1. Prerendered static public HTML routes in dist/
  const staticRoutes = [
    { route: '/', file: path.join(DIST_DIR, 'index.html') },
    { route: '/services', file: path.join(DIST_DIR, 'services', 'index.html') },
    { route: '/contact', file: path.join(DIST_DIR, 'contact', 'index.html') },
    { route: '/start-a-project', file: path.join(DIST_DIR, 'start-a-project', 'index.html') },
    { route: '/faq', file: path.join(DIST_DIR, 'faq', 'index.html') },
    { route: '/privacy-policy', file: path.join(DIST_DIR, 'privacy-policy', 'index.html') },
    { route: '/404.html', file: path.join(DIST_DIR, '404.html') },
  ];

  for (const item of staticRoutes) {
    assert.equal(fs.existsSync(item.file), true, `Expected built static HTML at ${item.file}`);
    const html = fs.readFileSync(item.file, 'utf8');
    const results = await runAxeOnHtml(html, `http://127.0.0.1${item.route}`);
    assert.deepEqual(results.violations, [], `axe violations on static route ${item.route}: ${JSON.stringify(results.violations)}`);
    checkedItems.push({ target: `dist:${item.route}`, violations: results.violations.length });
  }

  // 2. Public MultiStepEnquiryForm + FormField error alerts and label associations
  {
    const env = setupJsdomEnv('http://127.0.0.1/start-a-project');
    try {
      const container = env.dom.window.document.getElementById('root')!;
      const root = createRoot(container);
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/start-a-project'] },
            React.createElement(
              ToastProvider,
              null,
              React.createElement(
                'main',
                { id: 'main-content' },
                React.createElement('h1', null, 'Start a Project'),
                React.createElement(MultiStepEnquiryForm, { entryPoint: 'start_project' }),
                React.createElement(FormField, {
                  id: 'test-input',
                  label: 'Project Summary',
                  required: true,
                  error: 'Summary is required.',
                  children: React.createElement('input', {
                    id: 'test-input',
                    type: 'text',
                    'aria-invalid': true,
                    'aria-describedby': 'test-input-error',
                  }),
                })
              )
            )
          )
        );
      });

      const results = await axe.run(env.dom.window.document.documentElement as unknown as Element, {
        rules: { 'color-contrast': { enabled: false } },
      });
      assert.deepEqual(results.violations, [], `Form axe violations: ${JSON.stringify(results.violations)}`);
      assert.ok(env.dom.window.document.querySelector('label[for="test-input"]'));
      assert.equal(env.dom.window.document.getElementById('test-input-error')?.getAttribute('role'), 'alert');
      checkedItems.push({ target: 'public:MultiStepEnquiryForm+FormField', violations: 0 });
      await act(async () => {
        root.unmount();
      });
    } finally {
      env.cleanup();
    }
  }

  // 3. Public MobileNavigation drawer focus entry, Escape close & focus restoration
  {
    const env = setupJsdomEnv('http://127.0.0.1/');
    try {
      const container = env.dom.window.document.getElementById('root')!;
      const root = createRoot(container);

      function Host() {
        const [open, setOpen] = React.useState(false);
        return React.createElement(
          ThemeProvider,
          null,
          React.createElement(
            MemoryRouter,
            null,
            React.createElement(
              'div',
              null,
              React.createElement(
                'main',
                { id: 'main-content' },
                React.createElement('h1', null, 'Home'),
                React.createElement(
                  'button',
                  { id: 'mobile-opener', type: 'button', onClick: () => setOpen(true) },
                  'Open mobile menu'
                )
              ),
              React.createElement(MobileNavigation, {
                open,
                onClose: () => setOpen(false),
              })
            )
          )
        );
      }

      await act(async () => {
        root.render(React.createElement(Host));
      });
      const opener = env.dom.window.document.getElementById('mobile-opener') as HTMLButtonElement;
      opener.focus();
      assert.equal(env.dom.window.document.activeElement, opener);

      await act(async () => {
        opener.click();
      });
      await new Promise((r) => setTimeout(r, 40));

      const closeBtn = env.dom.window.document.querySelector('button[aria-label="Close mobile menu"]') as HTMLButtonElement;
      assert.ok(closeBtn, 'Mobile drawer close button must render when open');
      assert.equal(env.dom.window.document.activeElement, closeBtn, 'Focus must move to Close button on open');

      const results = await axe.run(env.dom.window.document.documentElement as unknown as Element, {
        rules: { 'color-contrast': { enabled: false } },
      });
      assert.deepEqual(results.violations, [], `MobileNavigation axe violations: ${JSON.stringify(results.violations)}`);

      await act(async () => {
        env.dom.window.dispatchEvent(new env.dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      });
      await new Promise((r) => setTimeout(r, 40));
      assert.equal(env.dom.window.document.activeElement, opener, 'Focus must restore to mobile opener on Escape');
      checkedItems.push({ target: 'public:MobileNavigation', violations: 0 });
      await act(async () => {
        root.unmount();
      });
    } finally {
      env.cleanup();
    }
  }

  // 4. Public AssistantPanel open, focus entry, aria-live, Escape & focus restoration to AssistantLauncher
  {
    const env = setupJsdomEnv('http://127.0.0.1/');
    try {
      const container = env.dom.window.document.getElementById('root')!;
      const root = createRoot(container);

      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            null,
            React.createElement(
              AssistantProvider,
              null,
              React.createElement('main', { id: 'main-content' }, React.createElement('h1', null, 'Suvra')),
              React.createElement(
                'aside',
                { 'aria-label': 'Quick communication and navigation tools' },
                React.createElement(AssistantLauncher)
              ),
              React.createElement(AssistantPanel)
            )
          )
        );
      });

      const launcher = env.dom.window.document.querySelector(
        'button[aria-controls="suvra-assistant-dialog"]'
      ) as HTMLButtonElement;
      assert.ok(launcher, 'AssistantLauncher button must exist');
      launcher.focus();
      await act(async () => {
        launcher.click();
      });
      await new Promise((r) => setTimeout(r, 90));

      const dialog = env.dom.window.document.getElementById('suvra-assistant-dialog');
      assert.ok(dialog, 'Assistant dialog must open');
      assert.equal(dialog.getAttribute('role'), 'dialog');
      const input = env.dom.window.document.getElementById('suvra-assistant-input');
      assert.equal(env.dom.window.document.activeElement, input, 'Assistant input must receive focus on open');
      assert.ok(dialog.querySelector('[aria-live="polite"]'), 'Assistant message region must have aria-live="polite"');

      const results = await axe.run(env.dom.window.document.documentElement as unknown as Element, {
        rules: { 'color-contrast': { enabled: false } },
      });
      assert.deepEqual(results.violations, [], `AssistantPanel axe violations: ${JSON.stringify(results.violations)}`);

      await act(async () => {
        env.dom.window.dispatchEvent(new env.dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      });
      await new Promise((r) => setTimeout(r, 40));
      assert.equal(env.dom.window.document.activeElement, launcher, 'Focus must restore to AssistantLauncher on Escape');
      checkedItems.push({ target: 'public:AssistantPanel', violations: 0 });
      await act(async () => {
        root.unmount();
      });
    } finally {
      env.cleanup();
    }
  }

  // 5. Admin ConfirmDialog focus entry/restoration, label association, role=alert error & Escape
  {
    const env = setupJsdomEnv('http://127.0.0.1:3001/');
    try {
      const container = env.dom.window.document.getElementById('root')!;
      const root = createRoot(container);

      function DialogHost() {
        const [open, setOpen] = React.useState(false);
        return React.createElement(
          'main',
          { id: 'admin-main-content' },
          React.createElement('h1', null, 'Case Studies Governance'),
          React.createElement(
            'button',
            { id: 'trigger-withdraw', type: 'button', onClick: () => setOpen(true) },
            'Withdraw Case Study'
          ),
          React.createElement(ConfirmDialog, {
            open,
            title: 'Withdraw Case Study',
            description: 'Confirm immediate public withdrawal.',
            variant: 'danger',
            requireReason: true,
            onCancel: () => setOpen(false),
            onConfirm: () => setOpen(false),
          })
        );
      }

      await act(async () => {
        root.render(React.createElement(DialogHost));
      });
      const trigger = env.dom.window.document.getElementById('trigger-withdraw') as HTMLButtonElement;
      trigger.focus();
      await act(async () => {
        trigger.click();
      });
      await new Promise((r) => setTimeout(r, 30));

      const reasonBox = env.dom.window.document.getElementById('confirm-dialog-reason');
      assert.ok(reasonBox, 'Reason textarea must render');
      assert.equal(env.dom.window.document.activeElement, reasonBox, 'Focus must enter required reason textarea');
      assert.ok(env.dom.window.document.querySelector('label[for="confirm-dialog-reason"]'));

      const results = await axe.run(env.dom.window.document.documentElement as unknown as Element, {
        rules: { 'color-contrast': { enabled: false } },
      });
      assert.deepEqual(results.violations, [], `ConfirmDialog axe violations: ${JSON.stringify(results.violations)}`);

      const confirmBtn = Array.from(env.dom.window.document.querySelectorAll('button')).find(
        (b) => b.textContent === 'Confirm'
      ) as HTMLButtonElement;
      await act(async () => {
        confirmBtn.click();
      });
      const errAlert = env.dom.window.document.getElementById('confirm-dialog-reason-error');
      assert.equal(errAlert?.getAttribute('role'), 'alert');

      await act(async () => {
        env.dom.window.dispatchEvent(new env.dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      });
      await new Promise((r) => setTimeout(r, 30));
      assert.equal(env.dom.window.document.activeElement, trigger, 'Focus must restore to dialog trigger on close');
      checkedItems.push({ target: 'admin:ConfirmDialog', violations: 0 });
      await act(async () => {
        root.unmount();
      });
    } finally {
      env.cleanup();
    }
  }

  // 6. Admin AccessStatusScreen (unauthenticated / 403 forbidden states) & AdminLayout authenticated shell
  {
    const env = setupJsdomEnv('http://127.0.0.1:3001/');
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/admin/me')) {
        return new Response(
          JSON.stringify({ ok: false, error: { code: 'ACCESS_FORBIDDEN', message: 'Not allowlisted for Admin access.' } }),
          { status: 403, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({ ok: false }), { status: 403, headers: { 'Content-Type': 'application/json' } });
    }) as unknown as typeof fetch;

    try {
      const container = env.dom.window.document.getElementById('root')!;
      const root = createRoot(container);
      await act(async () => {
        root.render(React.createElement(AuthProvider, null, React.createElement(AccessStatusScreen)));
      });
      await new Promise((r) => setTimeout(r, 50));

      const mainEl = env.dom.window.document.querySelector('main#admin-main-content');
      assert.ok(mainEl, 'AccessStatusScreen must provide main landmark');
      const alertOrStatus = env.dom.window.document.querySelector('[role="status"], [role="alert"]');
      assert.ok(alertOrStatus, 'AccessStatusScreen must expose status or alert role');

      const results = await axe.run(env.dom.window.document.documentElement as unknown as Element, {
        rules: { 'color-contrast': { enabled: false } },
      });
      assert.deepEqual(results.violations, [], `AccessStatusScreen axe violations: ${JSON.stringify(results.violations)}`);
      checkedItems.push({ target: 'admin:AccessStatusScreen', violations: 0 });
      await act(async () => {
        root.unmount();
      });
    } finally {
      globalThis.fetch = originalFetch;
      env.cleanup();
    }
  }

  {
    const env = setupJsdomEnv('http://127.0.0.1:3001/');
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/admin/me')) {
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              actor: { email: 'owner@suvra.example', role: 'owner', authMethod: 'cloudflare_zero_trust' },
              permissions: ['enquiries:read', 'pricing:read', 'cms:read', 'media:read', 'assistant:read', 'audit:read', 'security:inspect'],
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({
          ok: true,
          data: { environment: 'local', zeroTrustEnforced: true, assistantAiEnabled: false },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as unknown as typeof fetch;

    try {
      const container = env.dom.window.document.getElementById('root')!;
      const root = createRoot(container);
      await act(async () => {
        root.render(
          React.createElement(
            AuthProvider,
            null,
            React.createElement(
              MemoryRouter,
              { initialEntries: ['/'] },
              React.createElement(
                AdminLayout,
                null,
                React.createElement('section', null, React.createElement('h2', null, 'Overview Metrics'))
              )
            )
          )
        );
      });
      await new Promise((r) => setTimeout(r, 60));

      const skipLink = env.dom.window.document.querySelector('a[href="#admin-main-content"]');
      assert.ok(skipLink, 'AdminLayout must provide skip link to #admin-main-content');
      assert.ok(env.dom.window.document.querySelector('main#admin-main-content'), 'AdminLayout must provide #admin-main-content');

      const results = await axe.run(env.dom.window.document.documentElement as unknown as Element, {
        rules: { 'color-contrast': { enabled: false } },
      });
      assert.deepEqual(results.violations, [], `AdminLayout axe violations: ${JSON.stringify(results.violations)}`);
      checkedItems.push({ target: 'admin:AdminLayout', violations: 0 });
      await act(async () => {
        root.unmount();
      });
    } finally {
      globalThis.fetch = originalFetch;
      env.cleanup();
    }
  }

  console.log(JSON.stringify({ ok: true, checkedCount: checkedItems.length, checkedItems }, null, 2));
}

main().catch((err) => {
  console.error('[FAIL] verify-b10r2-accessibility:', err);
  process.exit(1);
});
