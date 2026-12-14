/**
 * Automation run settings — browser half.
 *
 * Registers one sidebar entry and its main panel: a task list beside a form for
 * the per-task model, reasoning effort, access mode, agent preset and run mode.
 * The page talks to the plugin's own Host JSON API; the sidebar and page copy
 * comes from the Client locale service.
 */

window.__ModuleLoader__.load({
  id: '@local/dsh-automation-run-settings',
  factory(require) {
    const React = require('react');
    const h = React.createElement;

    const NS = 'automation-run-settings';
    const PANEL_ID = 'automation-run-settings';

    const en = {
      panel: 'Automation run settings',
      title: 'Automation run settings',
      subtitle: 'Give each scheduled task its own model, reasoning effort, access mode, agent preset and run mode.',
      refresh: 'Refresh',
      loading: 'Loading…',
      loadError: 'Could not read the automation settings.',
      retry: 'Retry',
      empty: 'No scheduled tasks yet. Create one on the Automation tasks page first.',
      tasks: 'Tasks',
      selectTask: 'Select a task to edit its run settings.',
      notConfigured: 'Default settings',
      model: 'Model',
      provider: 'Provider',
      modelId: 'Model',
      reasoningEffort: 'Reasoning effort',
      accessMode: 'Access mode',
      agentPreset: 'Agent preset',
      runMode: 'Run mode',
      reuse: 'Reuse one conversation',
      fresh: 'New conversation every run',
      defaultOption: 'Default (follow the app setting)',
      modelDefaultEffort: 'Model default',
      save: 'Save',
      saving: 'Saving…',
      saved: 'Saved. The next run uses the new settings.',
      reset: 'Clear settings',
      resetDone: 'Task overrides cleared. Check the destination in Automation tasks.',
      openTasks: 'Automation tasks',
      saveError: 'Could not save the settings.',
      resetError: 'Could not clear the settings.',
      statusActive: 'Active',
      statusPaused: 'Paused',
      statusEnded: 'Ended',
      nextRun: 'Next run',
      boundSession: 'Task conversation',
      unknownModel: 'Not in the current catalog',
      brokenPreset: 'unavailable',
      changeHint: 'Saving changes or clearing settings can move this task to a new conversation. The previous history stays in the old conversation.',
      dirty: 'Unsaved changes',
      discard: 'Discard changes',
      conflict: 'This task changed elsewhere. Discard your draft to load the latest settings before editing again.',
      resetting: 'Clearing…',
      noModels: 'No models available. Check your providers and refresh.',
      openError: 'Could not open Automation tasks.',
      invalidState: 'Unexpected settings response.',
    };

    const zh = {
      panel: '自动化运行设置',
      title: '自动化运行设置',
      subtitle: '给每条定时任务单独指定模型、思考强度、访问模式、Agent 预设和运行方式。',
      refresh: '刷新',
      loading: '正在读取…',
      loadError: '读取自动化设置失败。',
      retry: '重试',
      empty: '还没有定时任务。请先在自动化任务页创建一条。',
      tasks: '任务',
      selectTask: '选择左侧任务，编辑它的运行设置。',
      notConfigured: '默认设置',
      model: '模型',
      provider: '模型提供方',
      modelId: '模型',
      reasoningEffort: '思考强度',
      accessMode: '访问模式',
      agentPreset: 'Agent 预设',
      runMode: '运行方式',
      reuse: '复用同一个会话',
      fresh: '每次运行新建会话',
      defaultOption: '默认（跟随应用设置）',
      modelDefaultEffort: '模型默认',
      save: '保存',
      saving: '正在保存…',
      saved: '已保存，下一次运行生效。',
      reset: '清除设置',
      resetDone: '已清除运行设置。可在自动化任务页查看投递目标。',
      openTasks: '自动化任务',
      saveError: '保存失败。',
      resetError: '清除失败。',
      statusActive: '已启用',
      statusPaused: '已暂停',
      statusEnded: '已结束',
      nextRun: '下次运行',
      boundSession: '任务会话',
      unknownModel: '不在当前模型目录中',
      brokenPreset: '不可用',
      changeHint: '保存改动或清除设置可能会将任务转到新会话。原有记录会留在旧会话中。',
      dirty: '未保存',
      discard: '放弃修改',
      conflict: '任务已在其他地方更新。请放弃当前修改，载入最新设置后重新编辑。',
      resetting: '正在清除…',
      noModels: '暂无可选模型。请检查模型提供方后刷新。',
      openError: '未能打开自动化任务页。',
      invalidState: '运行设置的响应格式有误。',
    };

    const DICTIONARIES = { en, zh };

    const STATUS = {
      active: 'statusActive',
      paused: 'statusPaused',
      ended: 'statusEnded',
    };

    function fallbackTranslate(key) {
      const lang = (typeof document !== 'undefined' && document.documentElement && document.documentElement.lang) || '';
      const dictionary = lang.toLowerCase().startsWith('zh') ? zh : en;
      return dictionary[key] ?? key;
    }

    function groupLabel(group) {
      return group.name || group.id;
    }

    function modelsOf(group) {
      return group && Array.isArray(group.models) ? group.models : [];
    }

    function effortsOf(group, modelId) {
      if (!group) return [];
      const found = modelsOf(group).find(model => model.id === modelId);
      return found && found.reasoning && Array.isArray(found.reasoning.efforts) ? found.reasoning.efforts : [];
    }

    function defaultEffortOf(group, modelId) {
      if (!group) return '';
      const found = modelsOf(group).find(model => model.id === modelId);
      return found && found.reasoning && typeof found.reasoning.defaultEffort === 'string' ? found.reasoning.defaultEffort : '';
    }

    function draftOf(run) {
      return {
        provider: run && run.provider ? run.provider : '',
        model: run && run.model ? run.model : '',
        reasoningEffort: run && run.reasoningEffort ? run.reasoningEffort : '',
        accessPreset: run && run.accessPreset ? run.accessPreset : '',
        agentPreset: run && run.agentPreset ? run.agentPreset : '',
        runMode: run && run.runMode === 'fresh' ? 'fresh' : 'reuse',
      };
    }

    function runSummary(run, state, t) {
      if (!run) return t('notConfigured');
      const groups = (state && state.modelCatalog && Array.isArray(state.modelCatalog.groups)) ? state.modelCatalog.groups : [];
      const group = groups.find(item => item.id === run.provider);
      const model = group ? modelsOf(group).find(item => item.id === run.model) : undefined;
      const modelName = model ? (model.name || model.id) : run.model;
      const effort = run.reasoningEffort || t('modelDefaultEffort');
      const access = run.accessPreset || t('defaultOption');
      const mode = run.runMode === 'fresh' ? t('fresh') : t('reuse');
      return [modelName || t('notConfigured'), modelName && effort, run.accessPreset && access, run.agentPreset, mode].filter(Boolean).join(' · ');
    }

    function formatTime(value) {
      if (!value) return '';
      try { return new Date(value).toLocaleString(); } catch (_error) { return String(value); }
    }

    async function requestJson(url, options) {
      const response = await fetch(url, {
        credentials: 'same-origin',
        ...options,
        headers: {
          accept: 'application/json',
          ...(options && options.body ? { 'content-type': 'application/json' } : {}),
          ...(options && options.headers ? options.headers : {}),
        },
      });
      let payload = null;
      try { payload = await response.json(); } catch (_error) { payload = null; }
      if (!response.ok) {
        const message = payload && typeof payload.error === 'string' ? payload.error : '';
        throw new Error(message || ('HTTP ' + response.status));
      }
      return payload;
    }

    function checkedState(next, t) {
      if (!Array.isArray(next?.tasks) || !next.runs) throw new Error(t('invalidState'));
      return next;
    }

    const SELECT_STYLE = {
      height: 34,
      padding: '0 10px',
      border: '0.5px solid var(--dsw-alias-border-l3)',
      borderRadius: 8,
      background: 'var(--dsw-alias-bg-base)',
      color: 'inherit',
      font: 'inherit',
      fontSize: 14,
      width: '100%',
      boxSizing: 'border-box',
    };

    function optionNode(value, label, extra, key) {
      return h('option', { key: key || value || '__default', value, ...(extra || {}) }, label);
    }

    function Icon(props) {
      const size = props && props.size ? props.size : 18;
      return h('svg', {
        width: size,
        height: size,
        viewBox: '0 0 20 20',
        fill: 'none',
        'aria-hidden': true,
        style: { display: 'block' },
      },
      h('path', {
        d: 'M10 2.5a7.5 7.5 0 1 0 0 15 7.5 7.5 0 0 0 0-15Z',
        stroke: 'currentColor',
        strokeWidth: 1.4,
      }),
      h('path', {
        d: 'M10 6.2V10l2.6 1.6',
        stroke: 'currentColor',
        strokeWidth: 1.4,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
      }),
      h('path', {
        d: 'M16.4 3.6 17.6 2.4M3.6 3.6 2.4 2.4',
        stroke: 'currentColor',
        strokeWidth: 1.2,
        strokeLinecap: 'round',
      }));
    }

    function Field(props) {
      return h('div', { className: 'ars-field' },
        h('label', { htmlFor: props.id }, props.label),
        props.children);
    }

    function selectNode(props, options) {
      return h('select', {
        id: props.id,
        value: props.value,
        disabled: props.disabled === true,
        style: SELECT_STYLE,
        onChange: event => props.onChange(event.target.value),
      }, options);
    }

    // Keep only edited values and their original revision across panel unmounts.
    const drafts = new Map();
    let lastSelected = '';
    let pendingWrite = null;

    function SettingsPage(props) {
      const t = typeof props.t === 'function' ? props.t : fallbackTranslate;
      const [status, setStatus] = React.useState('loading');
      const [error, setError] = React.useState('');
      const [state, setState] = React.useState(null);
      const [selectedId, setSelectedId] = React.useState(lastSelected);
      const [, refreshDrafts] = React.useState(0);
      const [operation, setOperation] = React.useState('');
      const busy = !!operation;
      const generation = React.useRef(0);
      const [navigationError, setNavigationError] = React.useState('');
      const [notice, setNotice] = React.useState('');
      const [failure, setFailure] = React.useState('');

      const reload = React.useCallback(async () => {
        const id = ++generation.current;
        setStatus('loading');
        setError('');
        try {
          if (pendingWrite) await pendingWrite;
          if (id !== generation.current) return;
          const next = checkedState(await requestJson('/automation-run-settings/state'), t);
          if (id !== generation.current) return;
          setState(next);
          setStatus('ready');
        } catch (cause) {
          if (id !== generation.current) return;
          setStatus('error');
          setError(cause.message);
        }
      }, [t]);

      React.useEffect(() => {
        reload();
        return () => { generation.current++; };
      }, [reload]);

      React.useEffect(() => {
        const onFocus = () => {
          if (!pendingWrite) reload();
        };
        window.addEventListener('focus', onFocus);
        return () => window.removeEventListener('focus', onFocus);
      }, [reload]);

      const tasks = state && Array.isArray(state.tasks) ? state.tasks : [];
      const runs = state && state.runs ? state.runs : {};
      const groups = state && state.modelCatalog && Array.isArray(state.modelCatalog.groups) ? state.modelCatalog.groups : [];
      const accessModes = state && Array.isArray(state.accessModes) ? state.accessModes : [];
      const agentPresets = state && Array.isArray(state.agentPresets) ? state.agentPresets : [];
      const selected = tasks.find(task => task.id === selectedId) || null;
      const run = runs[selectedId];
      const saved = draftOf(run || selected?.nativeRun);
      const edit = drafts.get(selectedId);
      const draft = edit?.values || saved;
      const conflict = !!edit && edit.updatedAt !== selected?.updatedAt;

      const group = groups.find(item => item.id === draft.provider) || null;
      const models = group ? modelsOf(group) : [];
      const efforts = group ? effortsOf(group, draft.model) : [];
      const currentModelKnown = !draft.model || models.some(model => model.id === draft.model);
      const currentAccessKnown = !draft.accessPreset || accessModes.some(option => option.value === draft.accessPreset);
      const currentPresetKnown = !draft.agentPreset || agentPresets.some(preset => preset.id === draft.agentPreset);

      const chooseTask = (task) => {
        lastSelected = task.id;
        setSelectedId(task.id);
        setNotice('');
        setFailure('');
      };

      const setDraft = (values) => {
        if (values && (conflict || Object.keys(saved).some(key => values[key] !== saved[key]))) {
          drafts.set(selectedId, { values, updatedAt: edit ? edit.updatedAt : selected.updatedAt });
        } else {
          drafts.delete(selectedId);
        }
        refreshDrafts(n => n + 1);
        setNotice('');
        setFailure('');
        setNavigationError('');
      };

      const chooseProvider = (provider) => {
        const nextGroup = groups.find(item => item.id === provider) || null;
        if (provider === '') {
          setDraft({ ...draft, provider: '', model: '', reasoningEffort: '' });
          return;
        }
        const first = nextGroup ? modelsOf(nextGroup)[0] : undefined;
        const modelId = first ? first.id : '';
        setDraft({
          ...draft,
          provider,
          model: modelId,
          reasoningEffort: first ? defaultEffortOf(nextGroup, modelId) : '',
        });
      };

      const chooseModel = (modelId) => {
        setDraft({
          ...draft,
          model: modelId,
          reasoningEffort: group ? defaultEffortOf(group, modelId) : '',
        });
      };

      const write = (action) => {
        if (!selected || pendingWrite || conflict) return;
        const reset = action === 'reset';
        const id = ++generation.current;
        setStatus('ready');
        setOperation(action);
        setNotice('');
        setFailure('');
        const body = { taskId: selected.id, expectedUpdatedAt: selected.updatedAt };
        if (!reset) Object.assign(body, {
          provider: draft.provider || null,
          model: draft.model || null,
          reasoningEffort: draft.reasoningEffort || null,
          accessPreset: draft.accessPreset || null,
          agentPreset: draft.agentPreset || null,
          runMode: draft.runMode,
        });
        pendingWrite = requestJson('/automation-run-settings/' + action, {
          method: 'POST',
          body: JSON.stringify(body),
        })
          .then((result) => {
            const next = checkedState(result?.state, t);
            drafts.delete(selected.id);
            if (id !== generation.current) return;
            setState(next);
            setNotice(t(reset ? 'resetDone' : 'saved'));
          })
          .catch((cause) => {
            if (id !== generation.current) return;
            setFailure(t(reset ? 'resetError' : 'saveError') + ' ' + cause.message);
          })
          .finally(() => {
            pendingWrite = null;
            setOperation('');
          });
      };

      const openTasks = async () => {
        setNavigationError('');
        try {
          if (await props.onOpenTasks() === false) setNavigationError(t('openError'));
        } catch (cause) {
          setNavigationError(t('openError') + ' ' + (cause?.message || ''));
        }
      };

      const header = h('div', { className: 'ars-header' },
        h('div', { className: 'ars-heading' },
          h('h1', null, t('title')),
          h('p', { className: 'ars-sub' }, t('subtitle'))),
        h('div', { className: 'ars-head-actions' },
          props.onOpenTasks
            ? h('button', { type: 'button', className: 'ars-btn', onClick: openTasks }, t('openTasks'))
            : null,
          h('button', {
            type: 'button',
            className: 'ars-btn',
            onClick: reload,
            disabled: status === 'loading' || busy,
          }, t('refresh'))));

      let nav = null;
      let editor = h('div', { className: 'ars-editor' },
        h('p', { className: 'ars-note' }, t('selectTask')));

      if (tasks.length > 0) {
        nav = h('nav', { className: 'ars-list', 'aria-label': t('tasks') },
          tasks.map(task => h('button', {
            key: task.id,
            type: 'button',
            className: 'ars-row',
            'aria-current': task.id === selectedId ? 'true' : 'false',
            disabled: busy,
            onClick: () => chooseTask(task),
          },
          h('span', { className: 'ars-row-title' }, task.title),
          drafts.has(task.id) ? h('span', { className: 'ars-badge' }, t('dirty')) : null,
          h('span', { className: 'ars-row-sub' },
            h('span', { className: 'ars-badge' }, t(STATUS[task.status] || 'statusActive')),
            ' ',
            task.scheduledAt ? t('nextRun') + ' ' + formatTime(task.scheduledAt) : '',
            ' · ',
            runSummary(runs[task.id] || task.nativeRun, state, t)))));
      }

      if (selected) {
        const providerOptions = [
          optionNode('', t('defaultOption'), null, '__provider-default'),
          ...groups.map(item => optionNode(item.id, groupLabel(item), { disabled: !modelsOf(item).length }, item.id)),
        ];
        if (draft.provider !== '' && !group) {
          providerOptions.push(optionNode(draft.provider, draft.provider + ' (' + t('unknownModel') + ')', null, '__provider-unknown'));
        }

        const modelOptions = group && models.length > 0
          ? models.map(model => optionNode(model.id, model.name || model.id, null, model.id))
          : [optionNode('', t('defaultOption'), null, '__model-default')];
        if (draft.model !== '' && !currentModelKnown) {
          modelOptions.push(optionNode(draft.model, draft.model + ' (' + t('unknownModel') + ')', null, '__model-unknown'));
        }

        const effortOptions = [optionNode('', t('modelDefaultEffort'), null, '__effort-default')];
        for (const effort of efforts) {
          effortOptions.push(optionNode(effort.id, effort.name || effort.id, null, effort.id));
        }
        if (draft.reasoningEffort !== '' && !efforts.some(effort => effort.id === draft.reasoningEffort)) {
          effortOptions.push(optionNode(draft.reasoningEffort, draft.reasoningEffort + ' (' + t('unknownModel') + ')', null, '__effort-unknown'));
        }

        const accessDefaultLabel = state && typeof state.defaultAccess === 'string' && state.defaultAccess !== ''
          ? t('defaultOption') + ' (' + state.defaultAccess + ')'
          : t('defaultOption');
        const accessOptions = [optionNode('', accessDefaultLabel, null, '__access-default')];
        for (const option of accessModes) {
          accessOptions.push(optionNode(option.value, option.name || option.value, null, option.value));
        }
        if (draft.accessPreset !== '' && !currentAccessKnown) {
          accessOptions.push(optionNode(draft.accessPreset, draft.accessPreset, null, '__access-unknown'));
        }

        const presetOptions = [optionNode('', t('defaultOption'), null, '__preset-default')];
        for (const preset of agentPresets) {
          presetOptions.push(optionNode(
            preset.id,
            (preset.name || preset.id) + (preset.broken ? ' (' + t('brokenPreset') + ')' : ''),
            preset.broken ? { disabled: true } : null,
            preset.id,
          ));
        }
        if (draft.agentPreset !== '' && !currentPresetKnown) {
          presetOptions.push(optionNode(draft.agentPreset, draft.agentPreset, null, '__preset-unknown'));
        }

        const modeOptions = [
          optionNode('reuse', t('reuse'), null, '__mode-reuse'),
          optionNode('fresh', t('fresh'), null, '__mode-fresh'),
        ];

        const providerField = h(Field, { id: 'ars-provider', label: t('provider') },
          selectNode({
            id: 'ars-provider',
            value: draft.provider,
            disabled: busy,
            onChange: chooseProvider,
          }, providerOptions));

        const modelField = h(Field, { id: 'ars-model', label: t('modelId') },
          selectNode({
            id: 'ars-model',
            value: draft.model,
            disabled: busy || !models.length,
            onChange: chooseModel,
          }, modelOptions));

        const effortField = h(Field, { id: 'ars-effort', label: t('reasoningEffort') },
          selectNode({
            id: 'ars-effort',
            value: draft.reasoningEffort,
            disabled: busy || !group || (efforts.length === 0 && draft.reasoningEffort === ''),
            onChange: value => setDraft({ ...draft, reasoningEffort: value }),
          }, effortOptions));

        const accessField = h(Field, { id: 'ars-access', label: t('accessMode') },
          selectNode({
            id: 'ars-access',
            value: draft.accessPreset,
            disabled: busy,
            onChange: value => setDraft({ ...draft, accessPreset: value }),
          }, accessOptions));

        const presetField = h(Field, { id: 'ars-preset', label: t('agentPreset') },
          selectNode({
            id: 'ars-preset',
            value: draft.agentPreset,
            disabled: busy,
            onChange: value => setDraft({ ...draft, agentPreset: value }),
          }, presetOptions));

        const modeField = h(Field, { id: 'ars-runmode', label: t('runMode') },
          selectNode({
            id: 'ars-runmode',
            value: draft.runMode,
            disabled: busy,
            onChange: value => setDraft({ ...draft, runMode: value === 'fresh' ? 'fresh' : 'reuse' }),
          }, modeOptions));

        const head = h('div', { className: 'ars-editor-head' },
          h('h2', null, selected.title),
          h('p', { className: 'ars-note' }, runSummary(run || selected.nativeRun, state, t)),
          run?.problem ? h('p', { className: 'ars-error', role: 'alert' }, run.problem) : null,
          conflict ? h('p', { className: 'ars-error', role: 'alert' }, t('conflict')) : null);

        const form = h('div', { className: 'ars-form' },
          providerField,
          modelField,
          effortField,
          accessField,
          presetField,
          modeField);

        const hint = h('p', { className: 'ars-note' }, t('changeHint'));

        const sessionId = selected.targetSessionId || run?.runnerSessionId;
        const bound = sessionId
          ? h('p', { className: 'ars-note' }, t('boundSession') + ': ' + sessionId)
          : null;

        const noticeNode = notice ? h('p', { className: 'ars-notice', role: 'status' }, notice) : null;
        const failureNode = failure ? h('p', { className: 'ars-error', role: 'alert' }, failure) : null;

        const actions = h('div', { className: 'ars-actions' },
          h('button', {
            type: 'button',
            className: 'ars-btn ars-btn-primary',
            onClick: () => write('configure'),
            disabled: busy || conflict || (!edit && !run?.problem),
          }, operation === 'configure' ? t('saving') : t('save')),
          edit ? h('button', {
            type: 'button',
            className: 'ars-btn',
            onClick: () => setDraft(null),
            disabled: busy,
          }, t('discard')) : null,
          h('button', {
            type: 'button',
            className: 'ars-btn',
            onClick: () => write('reset'),
            disabled: busy || conflict || !run,
          }, operation === 'reset' ? t('resetting') : t('reset')));

        editor = h('div', { className: 'ars-editor', 'aria-busy': busy ? 'true' : 'false' },
          head,
          form,
          hint,
          bound,
          noticeNode,
          failureNode,
          actions);
      }

      let body = null;
      if (status === 'loading' && state === null) {
        body = h('div', { className: 'ars-state' }, t('loading'));
      } else if (status === 'error' && state === null) {
        body = h('div', { className: 'ars-state' },
          h('p', { className: 'ars-error' }, t('loadError')),
          error ? h('p', { className: 'ars-note' }, error) : null,
          h('button', { type: 'button', className: 'ars-btn', onClick: reload }, t('retry')));
      } else if (tasks.length === 0) {
        body = h('div', { className: 'ars-state' }, t('empty'));
      } else {
        body = h('div', { className: 'ars-body' }, nav, editor);
      }

      const warnings = [...(state?.warnings || [])];
      if (tasks.length && !groups.some(item => modelsOf(item).length)) warnings.push(t('noModels'));
      if (status === 'error' && state) warnings.push(t('loadError') + ' ' + error);
      if (navigationError) warnings.push(navigationError);

      return h('div', { className: 'ars-page' },
        h('style', null, PAGE_CSS),
        header,
        warnings.length ? h('div', { className: 'ars-warnings', role: 'alert' },
          warnings.map((text, key) => h('p', { key, className: 'ars-error ars-stale' }, text))) : null,
        body);
    }

    const PAGE_CSS = [
      '.ars-page{display:flex;flex-direction:column;width:100%;height:100%;min-width:0;min-height:0;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font-size:14px;line-height:1.6}',
      '.ars-header{flex:none;display:flex;align-items:flex-start;justify-content:space-between;gap:16px;flex-wrap:wrap;padding:28px clamp(20px,4vw,48px) 16px;border-bottom:0.5px solid var(--dsw-alias-border-l3)}',
      '.ars-heading{min-width:0}',
      '.ars-heading h1{margin:0 0 4px;font-size:20px;line-height:28px;font-weight:500}',
      '.ars-sub{margin:0;color:var(--dsw-alias-label-secondary);font-size:13px}',
      '.ars-head-actions{display:flex;flex-wrap:wrap;gap:8px}',
      '.ars-body{display:flex;flex:1 1 auto;min-height:0;overflow:hidden}',
      '.ars-list{flex:1 1 40%;max-width:480px;min-width:0;overflow:auto;display:flex;flex-direction:column;gap:2px;padding:8px;border-right:0.5px solid var(--dsw-alias-border-l3)}',
      '.ars-row{display:flex;flex-direction:column;gap:2px;width:100%;padding:10px 12px;border:0;border-radius:10px;background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer;white-space:normal}',
      '.ars-row:hover,.ars-row[aria-current="true"]{background:var(--dsw-alias-interactive-bg-hover)}',
      '.ars-row:focus-visible{outline:2px solid var(--dsw-focus-ring-color,var(--dsw-alias-brand-primary));outline-offset:-2px}',
      '.ars-row:disabled{opacity:0.6;cursor:default}',
      '.ars-row-title{overflow:hidden;font-weight:500;line-height:22px;text-overflow:ellipsis;white-space:nowrap}',
      '.ars-row-sub{color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:20px;overflow-wrap:anywhere}',
      '.ars-badge{display:inline-block;padding:0 8px;border-radius:9px;background:var(--dsw-alias-bg-layer-2);font-size:11px;line-height:18px;color:var(--dsw-alias-label-secondary)}',
      '.ars-editor{flex:1 1 60%;min-width:0;overflow:auto;padding:20px clamp(20px,3vw,32px) 40px}',
      '.ars-editor-head{margin-bottom:20px}',
      '.ars-editor-head h2{margin:0 0 4px;font-size:16px;line-height:24px;font-weight:500;overflow-wrap:anywhere}',
      '.ars-form{display:grid;gap:16px;max-width:520px}',
      '.ars-field{display:grid;gap:6px}',
      '.ars-field>label{color:var(--dsw-alias-label-secondary);font-size:13px}',
      '.ars-field select:focus-visible{outline:2px solid var(--dsw-focus-ring-color,var(--dsw-alias-brand-primary));outline-offset:1px}',
      '.ars-field select:disabled{color:var(--dsw-alias-label-tertiary);cursor:default}',
      '.ars-actions{display:flex;flex-wrap:wrap;gap:8px;margin-top:20px}',
      '.ars-btn{height:32px;padding:0 14px;border:0.5px solid var(--dsw-alias-border-l2);border-radius:16px;background:transparent;color:inherit;font:inherit;font-size:13px;cursor:pointer}',
      '.ars-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}',
      '.ars-btn:disabled{color:var(--dsw-alias-label-tertiary);cursor:default}',
      '.ars-btn-primary{background:var(--dsw-alias-brand-primary);border-color:transparent;color:var(--dsw-alias-label-primary-foreground,#fff)}',
      '.ars-note{margin:8px 0 0;color:var(--dsw-alias-label-tertiary);font-size:12px}',
      '.ars-notice{margin:12px 0 0;color:var(--dsw-alias-state-success-primary);font-size:12px}',
      '.ars-error{margin:12px 0 0;color:var(--dsw-alias-state-error-primary);font-size:12px}',
      '.ars-state{display:flex;flex:1 1 auto;flex-direction:column;align-items:center;justify-content:center;gap:12px;padding:48px 20px;text-align:center;color:var(--dsw-alias-label-tertiary)}',
      '.ars-stale{margin:0;padding:6px clamp(20px,4vw,48px)}',
      '.ars-page{container-type:inline-size;overflow:auto;overflow-wrap:anywhere}.ars-warnings{flex:none;max-height:25vh;overflow:auto}',
      '.ars-row{flex:none;box-sizing:border-box}.ars-form,.ars-field{grid-template-columns:minmax(0,1fr)}',
      '@container (max-width:760px){.ars-header{padding:14px 16px;gap:8px}.ars-body{flex:none;flex-direction:column;overflow:visible}.ars-list{flex:none;max-height:28vh;max-width:none;border-right:0;border-bottom:0.5px solid var(--dsw-alias-border-l3)}.ars-editor{flex:none;overflow:visible;padding:16px}}',
    ].join('');

    function apply(ctx) {
      ctx.effect(() => ctx.locale.register(NS, DICTIONARIES), 'automation-run-settings: dictionaries');
      const t = ctx.locale.bind(NS);

      ctx.effect(() => ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
        name: 'sidebar.panellist',
        id: PANEL_ID,
        order: 11,
        locale: NS,
        label: () => t('panel'),
      }, Icon)), 'automation-run-settings: sidebar entry');

      ctx.effect(() => ctx.slots.inject('main', () => ctx.slots.register({
        name: 'main',
        key: PANEL_ID,
        locale: NS,
        inject: () => ({
          onOpenTasks: () => ctx.layout.selectPanel('schedules'),
        }),
      }, SettingsPage)), 'automation-run-settings: settings page');
    }

    return {
      inject: ['slots', 'locale', 'layout'],
      apply,
    };
  },
});
