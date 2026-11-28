/** Sandboxed srcDoc wrapper and window.meido postMessage protocol for Canvas Rail. */

export const CANVAS_MSG_SET_STATE = 'meido:setState'
export const CANVAS_MSG_ACTION = 'meido:action'
export const CANVAS_MSG_STATE = 'meido:state'

export type CanvasThemeTokens = Record<string, string>

export type CanvasBridgeSetStateMessage = {
  type: typeof CANVAS_MSG_SET_STATE
  state: unknown
}

export type CanvasBridgeActionMessage = {
  type: typeof CANVAS_MSG_ACTION
  prompt: string
  payload?: unknown
}

export type CanvasBridgeInbound = CanvasBridgeSetStateMessage | CanvasBridgeActionMessage

const CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'"

/** Escape so serialized JSON cannot close an enclosing <script> tag. */
export function escapeScriptJson(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c')
}

/** Strip model-supplied CSP meta and base tags before host injection. */
export function stripConflictingDocumentTags(html: string): string {
  return html
    .replace(/<meta\b[^>]*http-equiv\s*=\s*["']?content-security-policy["']?[^>]*>/gi, '')
    .replace(/<base\b[^>]*>/gi, '')
}

function defaultTheme(): CanvasThemeTokens {
  return {
    '--mc-bg-panel': '#16131c',
    '--mc-bg-app': '#0f0d14',
    '--mc-border-soft': '#3a3144',
    '--mc-text-primary': '#fbf7f2',
    '--mc-text-muted': '#a89bb0',
    '--mc-accent': '#c4a882',
    '--mc-accent-brass': '#e0b56a',
  }
}

function themeStyle(theme: CanvasThemeTokens): string {
  const entries = Object.entries(theme)
    .map(([key, value]) => `${key}:${value}`)
    .join(';')
  return `:root{${entries}}
html,body{margin:0;padding:0;background:var(--mc-bg-panel);color:var(--mc-text-primary);font:14px/1.45 system-ui,sans-serif}
button,input,select,textarea{font:inherit;color:inherit}
button{cursor:pointer;border:1px solid var(--mc-border-soft);background:color-mix(in srgb,var(--mc-accent-brass) 22%,var(--mc-bg-panel));border-radius:6px;padding:0.35rem 0.65rem}
button:hover{background:color-mix(in srgb,var(--mc-accent-brass) 34%,var(--mc-bg-panel))}
table{border-collapse:collapse;width:100%}
th,td{border:1px solid var(--mc-border-soft);padding:0.35rem 0.5rem;text-align:left}
th{background:color-mix(in srgb,var(--mc-bg-app) 70%,var(--mc-bg-panel))}
.mc-canvas-root{padding:0.75rem;box-sizing:border-box;min-height:100%}`
}

function helpersScript(): string {
  return `window.meidoHelpers=window.meidoHelpers||{};
window.meidoHelpers.sparkline=function(el,values,opts){
  if(!el)return;var v=(values||[]).map(Number).filter(function(n){return !isNaN(n);});
  if(!v.length){el.textContent='';return;}
  var w=(opts&&opts.width)||160,h=(opts&&opts.height)||40,pad=2;
  var min=Math.min.apply(null,v),max=Math.max.apply(null,v),span=Math.max(max-min,1e-9);
  var pts=v.map(function(n,i){
    var x=pad+(i/(Math.max(v.length-1,1)))*(w-pad*2);
    var y=h-pad-((n-min)/span)*(h-pad*2);
    return x.toFixed(1)+','+y.toFixed(1);
  }).join(' ');
  el.innerHTML='<svg width="'+w+'" height="'+h+'" viewBox="0 0 '+w+' '+h+'" aria-hidden="true"><polyline fill="none" stroke="var(--mc-accent-brass)" stroke-width="1.5" points="'+pts+'"/></svg>';
};
window.meidoHelpers.chartBars=function(el,rows,opts){
  if(!el)return;var data=rows||[];
  var w=(opts&&opts.width)||240,h=(opts&&opts.height)||120,pad=8;
  var max=Math.max.apply(null,data.map(function(r){return Number(r.value)||0}).concat([1]));
  var barW=Math.max(8,(w-pad*2)/Math.max(data.length,1)-4);
  var parts=data.map(function(r,i){
    var val=Number(r.value)||0;
    var bh=((val/max)*(h-pad*2))||0;
    var x=pad+i*(barW+4);
    var y=h-pad-bh;
    return '<rect x="'+x+'" y="'+y+'" width="'+barW+'" height="'+bh+'" fill="var(--mc-accent-brass)"><title>'+String(r.label||'')+': '+val+'</title></rect>';
  }).join('');
  el.innerHTML='<svg width="'+w+'" height="'+h+'" viewBox="0 0 '+w+' '+h+'">'+parts+'</svg>';
};
window.meidoHelpers.sortableTable=function(table){
  if(!table)return;
  var ths=table.querySelectorAll('thead th');
  ths.forEach(function(th,col){
    th.style.cursor='pointer';
    th.addEventListener('click',function(){
      var tbody=table.tBodies[0];if(!tbody)return;
      var rows=Array.prototype.slice.call(tbody.rows);
      var asc=th.getAttribute('data-sort')!=='asc';
      ths.forEach(function(other){other.removeAttribute('data-sort');});
      th.setAttribute('data-sort',asc?'asc':'desc');
      rows.sort(function(a,b){
        var av=(a.cells[col]&&a.cells[col].textContent||'').trim();
        var bv=(b.cells[col]&&b.cells[col].textContent||'').trim();
        var an=parseFloat(av),bn=parseFloat(bv);
        if(!isNaN(an)&&!isNaN(bn))return asc?an-bn:bn-an;
        return asc?av.localeCompare(bv):bv.localeCompare(av);
      });
      rows.forEach(function(row){tbody.appendChild(row);});
    });
  });
};`
}

function bridgeScript(stateJson: string, themeJson: string): string {
  return `;(function(){
  var state=${stateJson};
  var theme=${themeJson};
  var listeners=[];
  function deepMerge(target, patch){
    if(patch===null||typeof patch!=='object'||Array.isArray(patch))return patch;
    var out=Object.assign({},target&&typeof target==='object'&&!Array.isArray(target)?target:{});
    Object.keys(patch).forEach(function(k){out[k]=deepMerge(out[k],patch[k]);});
    return out;
  }
  window.meido={
    state:state,
    theme:theme,
    setState:function(patch){
      state=deepMerge(state,patch);
      window.meido.state=state;
      listeners.forEach(function(cb){try{cb(state);}catch(e){}});
      parent.postMessage({type:'${CANVAS_MSG_SET_STATE}',state:state},'*');
    },
    send:function(prompt,payload){
      var text=String(prompt||'').trim();
      if(!text)return;
      parent.postMessage({type:'${CANVAS_MSG_ACTION}',prompt:text,payload:payload},'*');
    },
    onState:function(cb){if(typeof cb==='function')listeners.push(cb);}
  };
  window.addEventListener('message',function(ev){
    var data=ev&&ev.data;
    if(!data||data.type!=='${CANVAS_MSG_STATE}')return;
    state=data.state;
    window.meido.state=state;
    listeners.forEach(function(cb){try{cb(state);}catch(e){}});
  });
})();`
}

/**
 * Build a full HTML document for iframe srcDoc.
 * Host CSP + bridge win over any model-supplied conflicting tags.
 */
export function wrapCanvasHtml(
  html: string,
  state: unknown = {},
  theme: CanvasThemeTokens = defaultTheme(),
): string {
  const cleaned = stripConflictingDocumentTags(html || '')
  const stateJson = escapeScriptJson(state ?? {})
  const themeJson = escapeScriptJson(theme)
  const headInject = `<meta charset="utf-8"/><meta http-equiv="Content-Security-Policy" content="${CSP}"/><style>${themeStyle(theme)}</style>`
  const boot = `<script>${helpersScript()}${bridgeScript(stateJson, themeJson)}</script>`

  if (/<html[\s>]/i.test(cleaned)) {
    let doc = cleaned
    if (/<head[\s>]/i.test(doc)) {
      doc = doc.replace(/<head([^>]*)>/i, `<head$1>${headInject}`)
    } else {
      doc = doc.replace(/<html([^>]*)>/i, `<html$1><head>${headInject}</head>`)
    }
    if (/<body[\s>]/i.test(doc)) {
      doc = doc.replace(/<body([^>]*)>/i, `<body$1>${boot}`)
    } else {
      doc = doc.replace(/<\/head>/i, `</head><body>${boot}`)
      if (!/<body[\s>]/i.test(doc)) {
        doc = `${doc}${boot}`
      }
    }
    return doc
  }

  return `<!DOCTYPE html><html><head>${headInject}</head><body><div class="mc-canvas-root">${cleaned}</div>${boot}</body></html>`
}

export function parseCanvasBridgeMessage(data: unknown): CanvasBridgeInbound | null {
  if (!data || typeof data !== 'object') return null
  const msg = data as Record<string, unknown>
  if (msg.type === CANVAS_MSG_SET_STATE) {
    return { type: CANVAS_MSG_SET_STATE, state: msg.state }
  }
  if (msg.type === CANVAS_MSG_ACTION) {
    const prompt = typeof msg.prompt === 'string' ? msg.prompt.trim() : ''
    if (!prompt) return null
    return { type: CANVAS_MSG_ACTION, prompt, payload: msg.payload }
  }
  return null
}

export function readCanvasThemeFromDocument(doc: Document | null | undefined): CanvasThemeTokens {
  if (!doc?.documentElement) return defaultTheme()
  const style = getComputedStyle(doc.documentElement)
  const keys = [
    '--mc-bg-panel',
    '--mc-bg-app',
    '--mc-border-soft',
    '--mc-text-primary',
    '--mc-text-muted',
    '--mc-accent',
    '--mc-accent-brass',
  ]
  const out: CanvasThemeTokens = defaultTheme()
  for (const key of keys) {
    const value = style.getPropertyValue(key).trim()
    if (value) out[key] = value
  }
  return out
}
