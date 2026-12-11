/* Tracks the active view and cancels pending animation frames on stop or navigation. */
(function (P, g) {
  'use strict';
  const stages = new Set(['request', 'model', 'solve', 'result']);
  let serial = 0, enabled = true, current = null;
  let state = Object.freeze({runId:0, stage:'', status:'idle', active:false});

  function aborted() {
    const error = Error('本次展示已停止。');
    error.name = 'AbortError';
    error.code = 'DISPATCH_PRESENTATION_CANCELLED';
    return error;
  }
  function assert(token) {
    if (!current || current.token !== token) throw aborted();
    return current;
  }
  function publish(token, status, onUpdate) {
    state = Object.freeze({...token, status, active:status === 'running'});
    onUpdate?.();
    return state;
  }
  function retire() {
    if (!current) return;
    current.controller?.abort();
    for (const [id, reject] of current.frames) {
      g.clearTimeout(id);
      reject(aborted());
    }
    current = null;
  }
  function begin(stage, {onUpdate} = {}) {
    if (!stages.has(stage)) throw Error('未知展示阶段。');
    retire();
    const token = Object.freeze({runId:++serial, stage});
    current = {token, onUpdate, frames:new Map(),controller:typeof AbortController==='function'?new AbortController():null};
    publish(token, 'running', onUpdate);
    return token;
  }
  const motionEnabled = () => enabled && !g.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  // Only actual content groups request a frame. Waiting on the solver owns no timer.
  function nextFrame(token, milliseconds = 40) {
    const run = assert(token);
    if (!Number.isFinite(milliseconds) || milliseconds < 0) throw Error('展示帧间隔无效。');
    if (!milliseconds || !motionEnabled()) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const id = g.setTimeout(() => {
        run.frames.delete(id);
        resolve();
      }, milliseconds);
      run.frames.set(id, reject);
    });
  }
  function finish(token) {
    const run = assert(token);
    return publish(token, 'complete', run.onUpdate);
  }
  function cancel() {
    if (!current) return state;
    const {token, onUpdate} = current;
    retire();
    return publish(token, 'cancelled', onUpdate);
  }
  function reset() {
    const onUpdate = current?.onUpdate;
    retire();
    return publish({runId:serial, stage:''}, 'idle', onUpdate);
  }
  function configure(options = {}) {
    if (options.enabled !== undefined) {
      if (typeof options.enabled !== 'boolean') throw Error('enabled 应为布尔值。');
      enabled = options.enabled;
    }
    return {enabled};
  }
  P.dispatchPresentation = {begin, nextFrame, finish, assert, cancel, reset, configure, motionEnabled, signal:token=>assert(token).controller?.signal,
    snapshot:() => ({...state}), viewSnapshot:() => state};
})(window.PA, window);
