// Theme & accent appearance, on-page overlay preferences, and command palette
// modal controller for the Job Companion popup.
globalThis.LinearJobPopupTrackPalette = function createPopupTrackPalette(ctx) {
  const {
    extensionApi,
    kit,
    elements,
    state,
    ACCENT_KEY,
    APP_THEME_KEY,
    send,
    setStatus,
    openApp,
    openSection,
    activateTab,
    storageGet,
    storageSet,
    statusLabel,
    openModal,
    closeModal,
    appPathForJob,
    getControllers,
  } = ctx;

  let commandActiveIndex = 0;
  let filteredCommands = [];
  let themeChoice = 'system';
  let appTheme = '';
  let accentChoice = 'brand';

  function renderAppearance() {
    // Radio-group keys: arrows move the choice and focus, like native radios.
    // Bound once: this runs on every accent change.
    if (elements.accentPicker && !elements.accentPicker.dataset.keysBound) {
      elements.accentPicker.dataset.keysBound = 'true';
      elements.accentPicker.addEventListener('keydown', (event) => {
        const keys = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
        const step = keys[event.key];
        if (!step) return;
        event.preventDefault();
        const ids = kit.ACCENTS.map((accent) => accent.id);
        const next = ids[(ids.indexOf(accentChoice) + step + ids.length) % ids.length];
        applyAccent(next);
        storageSet({ [ACCENT_KEY]: next }).catch(() => {});
        [...elements.accentPicker.children]
          .find((el) => el.dataset?.accentChoice === next)
          ?.focus();
      });
    }

    for (const button of elements.themeSeg?.children || []) {
      const active = button.dataset?.themeChoice === themeChoice;
      button.classList?.toggle('active', active);
      button.setAttribute?.('aria-pressed', String(active));
    }
    if (elements.accentPicker && !elements.accentPicker.childElementCount) {
      for (const accent of kit.ACCENTS) {
        const swatch = document.createElement('button');
        swatch.type = 'button';
        swatch.className = 'swatch';
        swatch.dataset.accentChoice = accent.id;
        swatch.setAttribute('role', 'radio');
        swatch.setAttribute('aria-label', accent.label);
        swatch.title = accent.label;
        swatch.addEventListener('click', () => {
          applyAccent(accent.id);
          storageSet({ [ACCENT_KEY]: accent.id }).catch(() => {});
          setStatus(`Accent: ${accent.label}.`, 'ok');
        });
        elements.accentPicker.append(swatch);
      }
    }
    for (const swatch of elements.accentPicker?.children || []) {
      const active = swatch.dataset?.accentChoice === accentChoice;
      swatch.setAttribute?.('aria-checked', String(active));
      swatch.tabIndex = active ? 0 : -1;
    }
    if (elements.appearanceSummary) {
      const accent = kit.ACCENTS.find((item) => item.id === accentChoice);
      elements.appearanceSummary.textContent = `${themeName(themeChoice)} · ${accent?.label || ''}`;
    }
  }

  // "system" is shown as Auto: it follows the LinearBits app theme once the web
  // app has reported one over the bridge, and the OS before that.
  function applyTheme(theme) {
    themeChoice = theme === 'dark' || theme === 'light' ? theme : 'system';
    const resolved = themeChoice === 'system' ? appTheme : themeChoice;
    const root = document.documentElement;
    if (!root) return;
    const meta =
      typeof document.querySelector === 'function'
        ? document.querySelector('meta[name="color-scheme"]')
        : null;
    if (resolved === 'dark') {
      root.setAttribute('data-theme', 'dark');
      if (root.style) root.style.colorScheme = 'dark';
      if (meta) meta.content = 'dark';
    } else if (resolved === 'light') {
      root.setAttribute('data-theme', 'light');
      if (root.style) root.style.colorScheme = 'light';
      if (meta) meta.content = 'light';
    } else {
      if (root.removeAttribute) root.removeAttribute('data-theme');
      else if (root.attributes) delete root.attributes['data-theme'];
      if (root.style) root.style.colorScheme = 'light dark';
      if (meta) meta.content = 'light dark';
    }
    try {
      if (typeof localStorage !== 'undefined') {
        if (themeChoice === 'system') localStorage.removeItem('linearJobTheme');
        else localStorage.setItem('linearJobTheme', themeChoice);
        if (appTheme) localStorage.setItem(APP_THEME_KEY, appTheme);
        else localStorage.removeItem(APP_THEME_KEY);
      }
    } catch {
      // Ignore restricted localStorage.
    }
    renderAppearance();
  }

  function applyAccent(accent) {
    accentChoice = kit.isAccent(accent) ? accent : 'brand';
    const root = document.documentElement;
    if (root?.dataset) root.dataset.accent = accentChoice;
    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem(ACCENT_KEY, accentChoice);
    } catch {
      // Ignore restricted localStorage.
    }
    renderAppearance();
  }

  async function initTheme() {
    const stored = await storageGet(['linearJobTheme', APP_THEME_KEY, ACCENT_KEY]);
    appTheme = ['light', 'dark'].includes(stored?.[APP_THEME_KEY]) ? stored[APP_THEME_KEY] : '';
    applyTheme(stored?.linearJobTheme || 'system');
    applyAccent(stored?.[ACCENT_KEY]);
    document.documentElement?.removeAttribute?.('data-theme-pending');
  }

  async function setThemeChoice(theme) {
    applyTheme(theme);
    await storageSet({ linearJobTheme: themeChoice });
    setStatus(
      themeChoice === 'system' && appTheme
        ? `Theme: Auto (matching LinearBits ${appTheme}).`
        : `Theme: ${themeName(themeChoice)}.`,
      'ok',
    );
  }

  async function cycleTheme() {
    const next = themeChoice === 'system' ? 'dark' : themeChoice === 'dark' ? 'light' : 'system';
    await setThemeChoice(next);
  }

  function handleAppThemeChange(newValue) {
    appTheme = newValue === 'light' || newValue === 'dark' ? newValue : '';
    if (themeChoice === 'system') applyTheme('system');
  }

  /** A click whose failure is shown instead of leaving the control as if nothing happened. */
  const reported = (task) => async () => {
    try {
      await task();
    } catch (error) {
      setStatus(error?.message || String(error), 'err');
    }
  };

  function renderCustomRules(rules) {
    elements.customRulesList.replaceChildren();
    if (elements.customRulesCount)
      elements.customRulesCount.textContent = rules.length ? String(rules.length) : '';
    if (!rules.length) {
      const empty = document.createElement('div');
      empty.className = 'note';
      empty.textContent = 'No custom field overrides configured.';
      elements.customRulesList.append(empty);
      return;
    }
    for (const rule of rules) {
      const row = document.createElement('div');
      row.className = 'custom-rule-row';
      const info = document.createElement('span');
      info.textContent = `${rule.selector} → ${rule.role}`;
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'btn-icon-del';
      del.textContent = '×';
      del.title = 'Delete rule';
      del.setAttribute('aria-label', `Delete the rule for ${rule.selector}`);
      del.addEventListener(
        'click',
        reported(async () => {
          await send('deleteCustomFieldRule', { id: rule.id });
          await loadCustomRules();
          setStatus('Custom rule deleted.', 'ok');
        }),
      );
      row.append(info, del);
      elements.customRulesList.append(row);
    }
  }

  async function loadCustomRules() {
    try {
      const res = await send('getCustomFieldRules');
      const rules = Array.isArray(res.rules) ? res.rules : [];
      renderCustomRules(rules);
    } catch (err) {
      setStatus(err?.message || 'Could not load custom field rules.', 'err');
    }
  }

  async function loadOverlayPrefs() {
    try {
      const res = await send('getOverlayPrefs');
      if (res?.prefs) {
        state.overlayPrefs = res.prefs;
        if (elements.overlayPillToggle) {
          elements.overlayPillToggle.setAttribute('aria-checked', String(res.prefs.pillEnabled));
          elements.overlayPillToggle.textContent = res.prefs.pillEnabled ? 'On' : 'Off';
        }
        if (elements.snoozedDomainsNote) {
          const count = res.prefs.snoozedDomains?.length || 0;
          elements.snoozedDomainsNote.textContent = count
            ? `Snoozed on ${count} domain${count === 1 ? '' : 's'}: ${res.prefs.snoozedDomains.slice(0, 4).join(', ')}`
            : 'No domains snoozed.';
        }
      }
    } catch (err) {
      setStatus(err?.message || 'Could not load overlay preferences.', 'err');
    }
  }

  function buildCommands() {
    return [
      {
        label:
          state.currentStatus === 'untracked' && !state.checkingStatus
            ? 'Save current job to pipeline'
            : 'Update current job details',
        kbd: 'S',
        run: () => clickIfEnabled(elements.save),
      },
      { label: 'Mark current job applied', kbd: 'A', run: () => clickIfEnabled(elements.applied) },
      { label: 'Autofill application form', kbd: 'F', run: () => clickIfEnabled(elements.fill) },
      {
        label: 'Preview autofill',
        kbd: 'Preview',
        run: () => clickIfEnabled(elements.previewFillBtn),
      },
      {
        label: 'Undo last autofill on page',
        kbd: 'Undo',
        run: () => clickIfEnabled(elements.undoFillBtn),
      },
      {
        label: 'Highlight skills on the page',
        kbd: 'Lens',
        run: () => clickIfEnabled(elements.highlightJdBtn),
      },
      {
        label: 'Run server ATS fit & keyword gap score',
        kbd: 'ATS',
        run: () => {
          openSection('apply', 'atsPanel');
          elements.runAtsScoreBtn?.click();
        },
      },
      {
        label: 'This week: goal, streak, follow-ups',
        kbd: 'Week',
        run: () => activateTab('track'),
      },
      { label: 'Go to Home', kbd: 'H', run: () => activateTab('home') },
      { label: 'Go to Role', kbd: '1', run: () => activateTab('job') },
      { label: 'Go to Apply', kbd: '2', run: () => activateTab('apply') },
      { label: 'Go to Track', kbd: '3', run: () => activateTab('track') },
      { label: 'Go to Settings', kbd: '4', run: () => activateTab('settings') },
      { label: 'Go to Tools', kbd: '5', run: () => activateTab('tools') },
      { label: 'Switch theme (Auto / Dark / Light)', kbd: 'Theme', run: () => cycleTheme() },
      { label: 'Copy clean job link', kbd: 'L', run: () => clickIfEnabled(elements.copyLinkBtn) },
      {
        label: 'Open notes for this role',
        kbd: 'N',
        run: () => openSection('track', 'notesPanel'),
      },
      {
        label: 'Change accent color',
        kbd: 'Color',
        run: () => openSection('settings', 'appearancePanel'),
      },
      { label: 'Open in Linear Jobs', kbd: 'O', run: () => openApp(appPathForJob()) },
      { label: 'Linear Jobs: Pipeline', kbd: 'App', run: () => openApp('/pipeline') },
      { label: 'Linear Jobs: Follow-ups', kbd: 'App', run: () => openApp('/pipeline/follow-ups') },
      { label: 'Linear Jobs: Network CRM', kbd: 'App', run: () => openApp('/pipeline/network') },
      { label: 'Linear Jobs: Interviews', kbd: 'App', run: () => openApp('/pipeline/interviews') },
      { label: 'Linear Jobs: Inbox', kbd: 'App', run: () => openApp('/pipeline/inbox') },
      { label: 'Linear Jobs: Cover letters', kbd: 'App', run: () => openApp('/apply/cover-letters') },
      { label: 'Linear Jobs: Answer library', kbd: 'App', run: () => openApp('/apply/profile#answers') },
      { label: 'Linear Jobs: Outreach templates', kbd: 'App', run: () => openApp('/apply/templates') },
      { label: 'Linear Jobs: Companies', kbd: 'App', run: () => openApp('/companies') },
      { label: 'Linear Jobs: Comp Bands', kbd: 'App', run: () => openApp('/market/salaries') },
      { label: 'Linear Jobs: Work Search Log', kbd: 'App', run: () => openApp('/work-search') },
    ];
  }

  function selectCommand(index) {
    const list = elements.commandPaletteList;
    const option = list?.children[index]?.children[0];
    if (!filteredCommands[index] || !option) return;
    const previous = list.children[commandActiveIndex]?.children[0];
    previous?.setAttribute('data-active', 'false');
    previous?.setAttribute('aria-selected', 'false');
    commandActiveIndex = index;
    option.setAttribute('data-active', 'true');
    option.setAttribute('aria-selected', 'true');
    elements.commandPaletteInput?.setAttribute('aria-activedescendant', option.id);
    option.scrollIntoView?.({ block: 'nearest' });
  }

  function renderCommandPalette() {
    if (!elements.commandPaletteList) return;
    const q = cleanText(elements.commandPaletteInput?.value || '', 80).toLowerCase();
    const roleOnly = ['S', 'A', 'F', 'Undo', 'Lens', 'ATS', 'L', 'N'];
    const base = buildCommands().filter(
      ({ kbd }) =>
        (state.job || !roleOnly.includes(kbd)) && (kbd !== 'A' || !elements.applied.disabled),
    );
    base.push(...(getControllers?.().homeCommands?.() || []));
    for (const r of state.recentJobs) {
      if (!q && isHistoryJob(r)) continue;
      base.push({
        label: `Revisit: ${r.title} at ${r.company}`,
        kbd: statusLabel(r.status, false),
        run: () => extensionApi.tabs.create({ url: sanitizeJobUrl(r.url) }),
      });
    }
    filteredCommands = base.filter((c) => !q || c.label.toLowerCase().includes(q));
    commandActiveIndex = Math.min(commandActiveIndex, Math.max(0, filteredCommands.length - 1));
    const list = elements.commandPaletteList;
    const input = elements.commandPaletteInput;
    list.setAttribute('aria-label', 'Available actions and recent roles');
    input?.setAttribute('role', 'combobox');
    input?.setAttribute('aria-expanded', 'true');
    input?.setAttribute('aria-autocomplete', 'list');
    input?.setAttribute('aria-controls', list.id);
    list.replaceChildren();
    list.scrollTop = 0;
    if (!filteredCommands.length) {
      const empty = document.createElement('li');
      empty.id = 'cmd-empty';
      empty.setAttribute('role', 'option');
      empty.setAttribute('aria-disabled', 'true');
      empty.className = 'muted';
      empty.textContent = 'No matching actions or recent roles.';
      list.append(empty);
      input?.setAttribute('aria-activedescendant', empty.id);
      return;
    }
    filteredCommands.forEach((cmd, idx) => {
      const li = document.createElement('li');
      const btn = document.createElement('button');
      btn.type = 'button';
      li.setAttribute('role', 'presentation');
      btn.className = 'cmd-item';
      btn.id = `cmd-option-${idx}`;
      btn.title = cmd.label;
      btn.tabIndex = -1;
      btn.setAttribute('role', 'option');
      btn.setAttribute('data-active', String(idx === commandActiveIndex));
      btn.setAttribute('aria-selected', String(idx === commandActiveIndex));
      if (idx === commandActiveIndex) input?.setAttribute('aria-activedescendant', btn.id);
      const span = document.createElement('span');
      span.textContent = cmd.label;
      const kbd = document.createElement('span');
      kbd.className = 'cmd-kbd';
      kbd.textContent = cmd.kbd;
      btn.append(span, kbd);
      btn.addEventListener('click', () => {
        closeModal(elements.commandPalette);
        void reported(() => cmd.run())();
      });
      li.append(btn);
      elements.commandPaletteList.append(li);
    });
  }

  function openCommandPaletteModal() {
    commandActiveIndex = 0;
    if (elements.commandPaletteInput) elements.commandPaletteInput.value = '';
    renderCommandPalette();
    openModal(elements.commandPalette);
    elements.commandPaletteInput?.focus();
  }

  function bindAppearanceAndPaletteEvents() {
    for (const button of elements.themeSeg?.children || []) {
      button.addEventListener('click', () =>
        setThemeChoice(button.dataset?.themeChoice || 'system').catch(() => {}),
      );
    }

    elements.themeToggle.addEventListener('click', reported(cycleTheme));

    const openSetup = reported(() => openApp('/apply/ai?view=setup#extension'));
    elements.pairFromWebBtn?.addEventListener('click', openSetup);
    elements.reconnectBtn?.addEventListener('click', openSetup);

    elements.overlayPillToggle?.addEventListener('click', reported(async () => {
      const next = !state.overlayPrefs.pillEnabled;
      const res = await send('setOverlayPrefs', { prefs: { pillEnabled: next } });
      if (res?.prefs) {
        state.overlayPrefs = res.prefs;
        elements.overlayPillToggle.setAttribute('aria-checked', String(next));
        elements.overlayPillToggle.textContent = next ? 'On' : 'Off';
        setStatus(`Floating companion pill ${next ? 'enabled' : 'disabled'}.`, 'ok');
      }
    }));

    elements.clearSnoozedDomainsBtn?.addEventListener('click', reported(async () => {
      await send('setOverlayPrefs', { prefs: { snoozedDomains: [] } });
      await loadOverlayPrefs();
      setStatus('Reset snoozed domains.', 'ok');
    }));

    elements.customRulesPanel.addEventListener('toggle', () => {
      if (elements.customRulesPanel.open) loadCustomRules();
    });

    elements.addCustomRuleBtn.addEventListener('click', reported(async () => {
      const selector = elements.customRuleSelector.value.trim();
      const role = elements.customRuleRole.value;
      if (!selector) {
        setStatus('Enter a CSS selector for the custom rule.', 'err');
        elements.customRuleSelector.focus?.();
        return;
      }
      try {
        document.createDocumentFragment?.().querySelector(selector);
      } catch {
        setStatus('That is not a valid CSS selector, so no field would match it.', 'err');
        elements.customRuleSelector.focus?.();
        return;
      }
      await send('saveCustomFieldRule', { rule: { selector, role } });
      elements.customRuleSelector.value = '';
      await loadCustomRules();
      setStatus('Custom rule added.', 'ok');
    }));

    elements.openCommandPalette?.addEventListener('click', () => openCommandPaletteModal());
    elements.closeCommandPaletteBtn?.addEventListener('click', () =>
      closeModal(elements.commandPalette),
    );
    elements.commandPaletteInput?.addEventListener('input', () => {
      commandActiveIndex = 0;
      renderCommandPalette();
    });
    elements.commandPaletteInput?.addEventListener('keydown', (event) => {
      if (event.isComposing || !filteredCommands.length) return;
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        selectCommand(Math.min(filteredCommands.length - 1, commandActiveIndex + 1));
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        selectCommand(Math.max(0, commandActiveIndex - 1));
      } else if (event.key === 'Enter' && !event.repeat && filteredCommands[commandActiveIndex]) {
        event.preventDefault();
        const picked = filteredCommands[commandActiveIndex];
        closeModal(elements.commandPalette);
        void reported(() => picked.run())();
      }
    });
  }

  return {
    initTheme,
    applyTheme,
    applyAccent,
    handleAppThemeChange,
    loadCustomRules,
    loadOverlayPrefs,
    renderCommandPalette,
    openCommandPaletteModal,
    bindAppearanceAndPaletteEvents,
  };
};
