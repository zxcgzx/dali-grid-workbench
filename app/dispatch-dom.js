/* Local DOM updates for the four dispatch pages; no business or timing state. */
(function (P, g) {
  'use strict';
  const document = g.document;
  const supported = new Set(['request','model','solve','result']);
  const keys = ['id','data-dom-key','data-dispatch-formula','data-dispatch-variable','data-dispatch-pending','data-dispatch-condition','data-core-condition','data-dispatch-stage','data-dispatch-section','data-dispatch-view','data-dispatch-result-tab','data-dispatch-home-view','data-dispatch-range','data-dispatch-example','data-period'];
  const markup = new WeakMap(), scrollIntent = new WeakMap(), renderedInputs = new WeakMap();
  let streamLayout = null, formulaLayout = null, resultLayout = null, renderedPage = '';
  const supportsTemplates = typeof document.createElement('template').content?.cloneNode === 'function';
  const usable = () => supported.has(P.state.page) && supportsTemplates;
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
    markup.delete(target);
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
      record = {follow:panel.scrollHeight-panel.clientHeight-panel.scrollTop<48,programmatic:false,scheduled:false};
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
    const record = scrollRecord(panel), changed=callback();
    if (changed && followOutput && record?.follow && !record.scheduled) {
      record.scheduled=true;
      g.requestAnimationFrame(()=>{
        record.scheduled=false;
        if (!panel.isConnected || !record.follow) return;
        const bottom=Math.max(0,panel.scrollHeight-panel.clientHeight);
        if (Math.abs(panel.scrollTop-bottom)>1) {record.programmatic=true;panel.scrollTop=bottom;}
      });
    }
    return changed;
  }
  function render(host, html) {
    if (!usable() || !host || !html.includes('dispatch-workspace')) {if(host)markup.delete(host);renderedPage='';return false;}
    patch(host,html);
    if (renderedPage && renderedPage!==P.state.page && !g.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      host.querySelector('.dw-split')?.animate?.([{opacity:.96,transform:'translateY(2px)'},{opacity:1,transform:'translateY(0)'}],{duration:180,easing:'ease-out'});
    }
    renderedPage=P.state.page;
    host.querySelectorAll('.dw-panel-body,.dw-history-scroll').forEach(scrollRecord);
    streamLayout=null;formulaLayout=null;resultLayout=null;
    report('view');
    return true;
  }
  function updateConversation(target, snapshot, request) {
    const ui=P.dispatch.workspaceUI, row=snapshot.currentCondition;
    const structure=[snapshot.runId,snapshot.status,snapshot.phase,snapshot.label,snapshot.visibleConditions.length,row?.index].join('|');
    if (streamLayout?.target!==target || streamLayout.structure!==structure) {
      const changed=patch(target,request ? ui.requestStreamHTML(snapshot) : P.dispatchStream.conversationHTML());
      const group=request && row ? target.querySelector('[data-core-condition="'+Math.min(row.index+1,4)+'"]') : null;
      streamLayout={target,structure,active:target.querySelector('.is-current [data-stream-text]'),
        detail:group && [...group.querySelectorAll('.dw-core-detail')].find(node=>node.dataset.dispatchCondition===row.id)?.querySelector('p'),
        preview:group?.querySelector('.dw-core-preview'),percent:target.querySelector('.ds-progress-value'),bar:target.querySelector('.ds-progress')};
      return changed;
    }
    let changed=false;
    if (row) {
      const text=P.dispatchNumericText(snapshot.currentText);
      changed=patch(streamLayout.active,text);
      if (streamLayout.detail) changed=patch(streamLayout.detail,text)||changed;
      if (streamLayout.preview) {
        const preview=P.dispatchNumericText(ui.requestPreviewText(snapshot));
        changed=patch(streamLayout.preview,preview+'<span class="ds-cursor" aria-hidden="true"></span>')||changed;
      }
    }
    if (streamLayout.percent && streamLayout.percent.textContent!==snapshot.percent+'%') {
      streamLayout.percent.textContent=snapshot.percent+'%';
      streamLayout.bar?.setAttribute('aria-valuenow',String(snapshot.percent));
      if (streamLayout.bar?.firstElementChild) streamLayout.bar.firstElementChild.style.width=snapshot.percent+'%';
    }
    // A structural patch must compare against the live, incrementally edited children.
    markup.delete(target);
    return changed;
  }
  function updateFormulas(target,snapshot) {
    if (!target) return;
    const ui=P.dispatch.workspaceUI;
    const grid=target.querySelector('.ds-model-grid.is-complete-model');
    if (!grid || !formulaLayout || formulaLayout.source!==snapshot.previewCompiled || formulaLayout.grid!==grid) {
      patch(target,ui.formulasHTML());
      formulaLayout={source:snapshot.previewCompiled,grid:target.querySelector('.ds-model-grid.is-complete-model'),variables:snapshot.visibleVariableCount};
    } else {
      const ids=snapshot.displayFormulaIds;
      for(let i=grid.childElementCount;i<ids.length;i++) grid.insertAdjacentHTML('beforeend',ui.formulaCardHTML(ids[i],snapshot));
      const linked=new Set(snapshot.activeFormulaIds);
      for(const card of grid.children) card.classList.toggle('dw-linked-formula',linked.has(card.dataset.dispatchFormula));
      const complete=ids.length===snapshot.formulaCount;
      if (formulaLayout.variables!==snapshot.visibleVariableCount || formulaLayout.complete!==complete) {
        patch(P.el('dispatch-stream-symbols'),ui.streamSymbolsHTML(snapshot));
        formulaLayout.variables=snapshot.visibleVariableCount;
        formulaLayout.complete=complete;
      }
      markup.delete(target);
    }
  }
  function update(change = {}) {
    if (!usable()) return false;
    const D=P.dispatch, S=P.dispatchStream, page=P.state.page;
    const view=P.el('view');
    if (!view?.querySelector('.dispatch-workspace')) return false;
    markup.delete(view);
    if (page==='request' || page==='model') {
      const snapshot=S.viewSnapshot?.() || S.snapshot();
      if (!snapshot.isActive) return false;
      const target=P.el(page==='request'?'dispatch-request-stream':'dispatch-model-stream');
      if (!target) return false;
      const panel=P.el(page==='request'?'dispatch-conversation':'dispatch-model-conversation');
      const previous=streamLayout;
      withScroll(panel,()=>updateConversation(target,snapshot,page==='request'),true);
      if (previous?.runId!==snapshot.runId || previous?.target!==target) {
        patch(view.querySelector('.dw-composer-actions'),D.workspaceUI.composerActionsHTML());
      }
      streamLayout.runId=snapshot.runId;
      if (page==='request' && previous!==streamLayout) {
        const summary=P.el('dispatch-summary-stream');
        if (summary) patch(summary,D.workspaceUI.requestSummaryHTML(snapshot));
      }
      if (page==='model') {
        const stamp=[snapshot.runId,snapshot.displayFormulaIds.length,snapshot.activeFormulaIds.join(','),snapshot.visibleVariableCount].join('|');
        if (formulaLayout?.stamp!==stamp || formulaLayout.source!==snapshot.previewCompiled) {
          updateFormulas(P.el('dispatch-model-formulas'),snapshot);
          if (formulaLayout) formulaLayout.stamp=stamp;
        }
      }
      report('stream');return true;
    }
    if (page==='solve' && D.resultUI?.processHTML) {
      if (change.solveStage) {
        const stage=D.state.progress.stages.find(row=>row.id===change.solveStage);
        const line=view.querySelector('[data-solve-narration="'+change.solveStage+'"]');
        if (stage && line) patch(line,D.resultUI.narrationLineHTML(stage.narration));
        return true;
      }
      const process=view.querySelector('.dr-process-panel'), result=D.resultUI.current();
      if (!process) return false;
      const template=document.createElement('template');template.innerHTML=D.resultUI.processHTML(result,true);
      reconcile(process,template.content.firstElementChild);
      const progress=P.el('dispatch-solve-progress');
      if (progress) patch(progress,D.resultUI.solveProgressHTML());
      report('partial');return true;
    }
    if (page==='result' && D.resultUI?.overviewHTML) {
      const result=D.resultUI.current(),content=P.el('dispatch-result-content');
      const tab=view.querySelector('[data-dispatch-result-tab][aria-pressed="true"]')?.dataset.dispatchResultTab || D.state.resultTab || 'overview';
      if(result&&content){
        const snapshot=D.resultUI.presentationSnapshot(result);
        const narration=P.el('dispatch-analysis-narration');
        if (resultLayout?.narration!==narration || resultLayout.content!==content) {
          resultLayout={narration,content,lastText:new Map(),visibleCount:-1};
        }
        for (const row of snapshot.lines || []) {
          if (resultLayout.lastText.get(row.id)!==row.text) {
            patch(narration?.querySelector('[data-analysis-line="'+row.id+'"]'),D.resultUI.narrationLineHTML(row.text));
            resultLayout.lastText.set(row.id,row.text);
          }
        }
        if(tab==='overview' && (resultLayout.visibleCount!==snapshot.visibleGroups.length || resultLayout.status!==snapshot.status)){
          const visible=new Set(snapshot.visibleGroups);
          content.querySelectorAll('[data-result-reveal]').forEach(group=>{
            if(!visible.has(group.dataset.resultReveal) || group.classList.contains('is-visible')) return;
            group.classList.replace('is-pending','is-visible');
            group.setAttribute('aria-busy','false');
            const body=group.querySelector('.dr-reveal-content');
            body?.removeAttribute('inert');body?.removeAttribute('aria-hidden');
            const placeholder=group.querySelector('.dr-reveal-placeholder');
            if(placeholder)placeholder.hidden=true;
          });
          const status=P.el('dispatch-result-reveal-status');
          if(status){
            status.classList.toggle('is-thinking',!snapshot.visibleGroups.length && !snapshot.complete);
            status.classList.toggle('is-complete',snapshot.complete);
            const label=status.querySelector('strong');
            if(label && label.textContent!==snapshot.label)label.textContent=snapshot.label;
          }
          resultLayout.visibleCount=snapshot.visibleGroups.length;
          resultLayout.status=snapshot.status;
        }
        report('partial');
        return true;
      }
    }
    return false;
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
