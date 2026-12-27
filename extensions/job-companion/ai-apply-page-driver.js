// Bounded page-script execution and navigation observation helpers for the AI Apply runner.
// Concatenated into background.bundle.js by scripts/build.mjs (prefix all top-level names).

import { executeScriptWithDeps } from './page-deps.js';
import { aiApplyPageAction } from './ai-apply-page.js';
import { fillFormFromVault } from './fill.js';
import {
  AiApplyStop,
  aiApplyIsRecord,
  aiApplySafeMessage,
} from './ai-apply-helpers.js';

export function createAiApplyPageDriver({
  api,
  timing,
  now,
  sleep,
  transport,
  checkedHttpsUrl,
  getCustomFieldRules,
}) {
  const {
    profileOf,
    assertLive,
    tabMissing,
    markClosed,
    currentTab,
    waitForTab,
    handOff,
  } = transport;

  function executePageScript(details) {
    return executeScriptWithDeps(api.scripting, details);
  }

  async function assertInspectedPage(ctx, command) {
    const tab = await currentTab(ctx);
    if (!tab) throw markClosed(ctx);
    const url = checkedHttpsUrl(tab.url, ctx);
    if (!url || url.href !== ctx.inspectedHref || !ctx.allowedOrigins.has(url.origin)) {
      await handOff(
        ctx,
        command === 'account' ? 'account-site' : 'changed-page',
        'error',
        'The application page changed before AI Apply could continue',
      );
    }
  }

  function stepTimeoutMs(ctx) {
    return Math.min(timing.tabLoadTimeoutMs, Math.max(1000, ctx.deadline - now()));
  }

  async function execScriptBounded(ctx, details) {
    assertLive(ctx);
    const timeoutMs = stepTimeoutMs(ctx);
    let settled = false;
    let timer = 0;
    const execPromise = Promise.resolve(executePageScript(details));
    execPromise.catch(() => {});
    const guard = new Promise((_, reject) => {
      const deadlineAt = now() + timeoutMs;
      const check = () => {
        if (settled) return;
        try {
          assertLive(ctx);
        } catch (stopErr) {
          reject(stopErr);
          return;
        }
        if (now() >= deadlineAt) {
          reject(new Error('Page script timed out.'));
          return;
        }
        timer = setTimeout(check, Math.min(250, Math.max(10, deadlineAt - now())));
      };
      timer = setTimeout(check, Math.min(250, timeoutMs));
    });
    try {
      return await Promise.race([execPromise, guard]);
    } finally {
      settled = true;
      clearTimeout(timer);
    }
  }

  // After a click took the injected script with it: navigated when the URL
  // changed, or when the same URL now holds a new document (a form posted and
  // redirected back to its own page); uncertain otherwise.
  async function navigationOutcome(ctx, tab) {
    if (tab?.url !== ctx.inspectedHref) return { navigated: true };
    if (!ctx.inspectedTimeOrigin) return { uncertain: true };
    try {
      await waitForTab(ctx);
      const [probe] = await execScriptBounded(ctx, {
        target: { tabId: ctx.tabId },
        func: () => performance.timeOrigin,
      });
      const origin = probe?.result;
      if (typeof origin === 'number' && origin !== ctx.inspectedTimeOrigin) {
        return { navigated: true };
      }
    } catch (error) {
      if (error instanceof AiApplyStop) throw error;
    }
    return { uncertain: true };
  }

  async function page(ctx, command, input = {}, { navigation = false } = {}) {
    const args = [
      command,
      {
        ...input,
        settleIdleMs: timing.settleIdleMs,
        settleMaxMs: timing.settleMaxMs,
        expectedUrl: ctx.inspectedHref || '',
        allowedOrigins: [...ctx.allowedOrigins],
      },
    ];
    let lastError = null;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      assertLive(ctx);
      try {
        if (command !== 'inspect') await assertInspectedPage(ctx, command);
        let outcome;
        const previousHref = ctx.inspectedHref || '';
        if (navigation) {
          ctx.expectingNavigation = true;
          const injected = Promise.resolve(
            executePageScript({
              target: { tabId: ctx.tabId },
              func: aiApplyPageAction,
              args,
            }),
          );
          injected.catch(() => {});
          let finished = false;
          const observed = (async () => {
            const until = now() + stepTimeoutMs(ctx);
            while (!finished && now() < until) {
              assertLive(ctx);
              const tab = await currentTab(ctx);
              if (!tab) return { closed: true };
              if (tab.url !== previousHref) return { navigated: true, previousHref };
              await sleep(timing.tabPollMs);
            }
            return { uncertain: true };
          })();
          try {
            outcome = await Promise.race([injected.then((results) => ({ results })), observed]);
          } finally {
            finished = true;
            ctx.expectingNavigation = false;
          }
        } else {
          outcome = {
            results: await execScriptBounded(ctx, {
              target: { tabId: ctx.tabId },
              func: aiApplyPageAction,
              args,
            }),
          };
        }
        if (outcome.closed) throw markClosed(ctx);
        assertLive(ctx);
        if (outcome.navigated || outcome.uncertain) return outcome;
        const results = outcome.results;
        const result = results?.[0]?.result;
        if (aiApplyIsRecord(result)) {
          if (command === 'inspect') {
            const inspected = checkedHttpsUrl(result.pageHref, ctx);
            if (!inspected || !ctx.allowedOrigins.has(inspected.origin)) {
              await handOff(
                ctx,
                'changed-page',
                'error',
                'The application opened on an unrecognized site',
              );
            }
            ctx.inspectedHref = result.pageHref;
            ctx.inspectedTimeOrigin = typeof result.timeOrigin === 'number' ? result.timeOrigin : 0;
          } else if (result.reason === 'origin') {
            await handOff(
              ctx,
              command === 'account' ? 'account-site' : 'changed-page',
              'error',
              'The application page changed before AI Apply could continue',
            );
          }
          return result;
        }
        if (navigation) {
          const tab = await currentTab(ctx);
          return navigationOutcome(ctx, tab);
        }
      } catch (error) {
        if (error instanceof AiApplyStop) throw error;
        lastError = error;
        if (await tabMissing(ctx)) throw markClosed(ctx);
        // The click navigated and took the injected script with it.
        if (navigation) {
          const tab = await currentTab(ctx);
          return navigationOutcome(ctx, tab);
        }
      }
      await sleep(attempt === 0 ? timing.retryShortMs : timing.retryLongMs);
      await waitForTab(ctx);
    }
    if (/showing error page/i.test(lastError?.message ?? '')) {
      throw new Error('The job page did not load. The site may be down; try again later.');
    }
    throw new Error(
      `The page could not be read (${command})${lastError?.message ? `: ${aiApplySafeMessage(lastError.message)}` : ''}.`,
    );
  }

  function inspect(ctx) {
    return page(ctx, 'inspect', {
      afterSubmit: ctx.submitClicked,
      successBaseline: ctx.successBaseline,
      submitNavigated: ctx.submitNavigated === true,
      inApplication: ctx.inApplication,
    });
  }

  async function fillVault(ctx, scopeSelector) {
    let rules = [];
    try {
      rules = await getCustomFieldRules();
    } catch {
      rules = [];
    }
    const vault = {
      ...profileOf(ctx),
      aiApplyCoreOnly: true,
      aiApplyExpectedUrl: ctx.inspectedHref || '',
      customFieldRules: Array.isArray(rules) ? rules : [],
      scopeSelector: scopeSelector || '',
    };
    try {
      await assertInspectedPage(ctx, 'fill');
      const results = await execScriptBounded(ctx, {
        target: { tabId: ctx.tabId },
        func: fillFormFromVault,
        args: [vault],
      });
      const filled = Number(results?.[0]?.result || 0);
      if (filled < 0) {
        await handOff(
          ctx,
          'changed-page',
          'error',
          'The application page changed before AI Apply could fill it',
        );
      }
      return filled;
    } catch (error) {
      if (error instanceof AiApplyStop) throw error;
      if (await tabMissing(ctx)) throw markClosed(ctx);
      return 0;
    }
  }

  return { executePageScript, page, inspect, fillVault };
}
