/* Local DOM updates for the four dispatch pages; no business or timing state. */
(function (P, g) {
  'use strict';
  const document = g.document;
  const supported = new Set(['request','model','solve','result']);
  const keys = ['id','data-dom-key','data-dispatch-formula','data-dispatch-variable','data-dispatch-pending','data-dispatch-condition','data-core-condition','data-dispatch-stage','data-dispatch-section','data-dispatch-view','data-dispatch-result-tab','data-dispatch-home-view','data-dispatch-range','data-dispatch-example','data-period'];
  const markup = new WeakMap(), scrollIntent = new WeakMap(), renderedInputs = new WeakMap();
  let formulaStamp = '', formulaSource = null;
  const usable = () => supported.has(P.state.page) && typeof document.createElement('template').content?.cloneNode === 'function';
  const report = kind => g.DaliPerformanceDiagnostics?.recordRender(kind,{phase:P.state.page});
  function key(node) {
    if (node.nodeType !== 1) return '';
    for (const attr of keys) if (node.hasAttribute(attr)) return attr + ':' + node.getAttribute(attr);
    return '';
  }
  const same = (a,b) => a.nodeType === b.nodeType && (a.nodeType !== 1 || (a.localName === b.localName && a.namespaceURI === b.namespaceURI));
  function attributes(target, source) {
    const details = target.localName === 'details';
    const fittedMap = target.localName === 'svg' && target.id === 'network-svg';
    for (const attr of [...target.attributes]) {
      if ((details && attr.name === 'open') || (fittedMap && attr.name === 'viewBox')) continue;
      if (!source.hasAttribute(attr.name)) target.removeAttribute(attr.name);
    }
    for (const attr of [...source.attributes]) {
      if ((details && attr.name === 'open') || (fittedMap && attr.name === 'viewBox')) continue;
      if (target.getAttribute(attr.name) !== attr.value) target.setAttribute(attr.name,attr.value);
    }
  }
  function reconcile(target, source) {
    if (target.nodeType === 3 || target.nodeType === 8) {
      if (target.nodeValue !== source.nodeValue) target.nodeValue = source.nodeValue;
      return;
    }
    if (target.nodeType !== 1) return;
    // Keep browser-owned interaction state (focus, caret, open disclosures) and
    // retain actual MathML/SVG nodes when their content has not changed.
    const editable = target.localName === 'textarea' || target.localName === 'input';
    if (!editable && target.isEqualNode(source)) return;
    attributes(target,source);
    if (editable) {
      const desired = source.value;
      const previous = renderedInputs.get(target);
      if (target.value !== desired && (target !== document.activeElement || target.disabled || previous !== desired)) target.value = desired;
      renderedInputs.set(target,desired);
      if (target.type === 'checkbox' || target.type === 'radio') target.checked = source.checked;
      return;
    }
    children(target,source);
    if (target.localName === 'select' && target.value !== source.value) target.value = source.value;
  }
  function children(target, source) {
    const previous = [...target.childNodes], used = new Set();
    const desiredChildren=[...source.childNodes];
    const desiredKeys=new Set(desiredChildren.map(key).filter(Boolean));
    const unkeyed=desiredChildren.filter(node=>!key(node));
    // Drop obsolete siblings first. Removing the request-only tools must not
    // move the retained form merely to place it before a node about to vanish.
    for(const node of previous){
      const id=key(node);
      if(id?!desiredKeys.has(id):!unkeyed.some(candidate=>same(node,candidate)))target.removeChild(node);
    }
    const keyed = new Map(previous.map(node=>[key(node),node]).filter(([id])=>id));
    let cursor = target.firstChild;
    for (const desired of desiredChildren) {
      const id = key(desired);
      let existing = id ? keyed.get(id) : cursor && !used.has(cursor) && !key(cursor) && same(cursor,desired) ? cursor : null;
      if (existing && (!same(existing,desired) || used.has(existing))) existing = null;
      if (!existing && !id) existing = previous.find(node=>!used.has(node) && !key(node) && same(node,desired));
      if (existing) {
        used.add(existing);
        if (existing !== cursor) target.insertBefore(existing,cursor);
        reconcile(existing,desired);
      } else {
        existing = desired.cloneNode(true);
        if(existing.nodeType===1){
          if(existing.matches('input,textarea'))renderedInputs.set(existing,existing.value);
          existing.querySelectorAll('input,textarea').forEach(node=>renderedInputs.set(node,node.value));
        }
        target.insertBefore(existing,cursor);
        used.add(existing);
      }
      cursor = existing.nextSibling;
    }
    for (const node of previous) if (!used.has(node) && node.parentNode === target) target.removeChild(node);
  }
  function patch(target, html) {
    if (!target || markup.get(target) === html) return false;
    const template = document.createElement('template');
    template.innerHTML = html;
    children(target,template.content);
    markup.set(target,html);
    return true;
  }
  function scrollRecord(panel) {
    if (!panel) return null;
    let record = scrollIntent.get(panel);
    if (!record) {
      record = {follow:panel.scrollHeight-panel.clientHeight-panel.scrollTop<48,programmatic:false};
      scrollIntent.set(panel,record);
      panel.addEventListener('wheel',event=>{if(event.deltaY<0)record.follow=false;},{passive:true});
      panel.addEventListener('scroll',()=>{
        if (!record.programmatic) record.follow=panel.scrollHeight-panel.clientHeight-panel.scrollTop<48;
        record.programmatic=false;
      },{passive:true});
    }
    return record;
  }
  function withScroll(panel, callback, followOutput = false) {
    const record = scrollRecord(panel), before=panel?.scrollTop || 0;
    const follow=record?.follow, changed=callback();
    if (changed && panel) {
      const after=followOutput && follow ? Math.max(0,panel.scrollHeight-panel.clientHeight) : before;
      if (panel.scrollTop !== after) {record.programmatic=true;panel.scrollTop=after;}
    }
    return changed;
  }
  function render(host, html) {
    if (!usable() || !host || !html.includes('dispatch-workspace')) {if(host)markup.delete(host);return false;}
    patch(host,html);
    host.querySelectorAll('.dw-panel-body,.dw-history-scroll').forEach(scrollRecord);
    formulaStamp='';formulaSource=null;
    report('view');
    return true;
  }
  function update() {
    if (!usable()) return false;
    const D=P.dispatch, S=P.dispatchStream, page=P.state.page;
    const view=P.el('view');
    if (!view?.querySelector('.dispatch-workspace')) return false;
    const actions=view.querySelector('.dw-composer-actions');
    const controlsChanged=actions && D.workspaceUI?.composerActionsHTML && patch(actions,D.workspaceUI.composerActionsHTML());
    if (page==='request' || page==='model') {
      const snapshot=S.viewSnapshot?.() || S.snapshot();
      if (!snapshot.isActive) return !!controlsChanged;
      const target=P.el(page==='request'?'dispatch-request-stream':'dispatch-model-stream');
      if (!target) return false;
      const panel=P.el(page==='request'?'dispatch-conversation':'dispatch-model-conversation');
      withScroll(panel,()=>patch(target,page==='request'?D.workspaceUI.requestStreamHTML(snapshot):S.conversationHTML()),true);
      if (page==='model') {
        const section='all';
        const stamp=JSON.stringify([snapshot.runId,snapshot.status,section,snapshot.visibleFormulaIds,snapshot.displayFormulaIds,snapshot.activeFormulaIds,snapshot.visibleVariableCount]);
        if (stamp!==formulaStamp || formulaSource!==snapshot.previewCompiled) {
          const math=P.el('dispatch-model-formulas');
          if (math) withScroll(P.el('dispatch-model-math'),()=>patch(math,D.workspaceUI.formulasHTML()));
          view.querySelectorAll('[data-dispatch-section]').forEach(button=>{
            const value=String(button.dataset.dispatchSection===section);
            if(button.getAttribute('aria-pressed')!==value)button.setAttribute('aria-pressed',value);
          });
          formulaStamp=stamp;formulaSource=snapshot.previewCompiled;
        }
      }
      report('stream');return true;
    }
    if (page==='solve' && D.resultUI?.processHTML) {
      const process=view.querySelector('.dr-process-panel'), result=D.resultUI.current();
      if (!process) return false;
      const template=document.createElement('template');template.innerHTML=D.resultUI.processHTML(result,true);
      reconcile(process,template.content.firstElementChild);
      report('partial');return true;
    }
    if (page==='result' && D.resultUI?.overviewHTML) {
      const result=D.resultUI.current(),content=P.el('dispatch-result-content');
      const tab=view.querySelector('[data-dispatch-result-tab][aria-pressed="true"]')?.dataset.dispatchResultTab || D.state.resultTab || 'overview';
      if(result&&content&&tab==='overview'){
        const changed=withScroll(content,()=>patch(content,D.resultUI.overviewHTML(result)));
        if(changed)report('partial');
        return true;
      }
    }
    return !!controlsChanged;
  }
  document.addEventListener('input',event=>{
    const target=event.target;
    if(target?.id!=='dispatch-message')return;
    renderedInputs.set(target,target.value);
    // Typing mutates the live control outside HTML generation. Invalidate the
    // host snapshot so an explicit navigation command can clear it even when
    // the requested route and markup are otherwise unchanged.
    const host=P.el('view');if(host)markup.delete(host);
  });
  P.dispatchDOM=Object.freeze({render,update,patch});
})(window.PA,window);
