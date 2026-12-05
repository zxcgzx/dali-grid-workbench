(function (P) {
  'use strict';
  // Presentation-only renderer. The compiled expression remains the source of
  // truth; no specification, value, model version or review state is changed.
  const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const el = (name, body, attrs = '') => '<' + name + attrs + '>' + body + '</' + name + '>';
  const row = parts => el('mrow', parts.join(''));
  const operators = new Set(Array.from('=+−-±∓×·⋅/÷≤≥<>≠≈≡∈∉⊂⊆∪∩∀∃∂∇∞∝→⇒↔↦,:;!|'));
  const symbols = {
    alpha:'α', beta:'β', gamma:'γ', delta:'δ', epsilon:'ε', varepsilon:'ϵ', zeta:'ζ', eta:'η', theta:'θ', vartheta:'ϑ', iota:'ι', kappa:'κ', lambda:'λ', mu:'μ', nu:'ν', xi:'ξ', pi:'π', rho:'ρ', sigma:'σ', tau:'τ', upsilon:'υ', phi:'φ', varphi:'ϕ', chi:'χ', psi:'ψ', omega:'ω',
    Gamma:'Γ', Delta:'Δ', Theta:'Θ', Lambda:'Λ', Xi:'Ξ', Pi:'Π', Sigma:'Σ', Phi:'Φ', Psi:'Ψ', Omega:'Ω', ell:'ℓ',
    le:'≤', leq:'≤', ge:'≥', geq:'≥', ne:'≠', neq:'≠', approx:'≈', equiv:'≡', sim:'∼', in:'∈', notin:'∉', subset:'⊂', subseteq:'⊆', cup:'∪', cap:'∩', forall:'∀', exists:'∃', partial:'∂', nabla:'∇', infty:'∞', cdot:'·', times:'×', div:'÷', pm:'±', mp:'∓', to:'→', rightarrow:'→', leftarrow:'←', leftrightarrow:'↔', Rightarrow:'⇒', mapsto:'↦', propto:'∝', ldots:'…', cdots:'⋯', vert:'|', Vert:'‖', lvert:'|', rvert:'|', lbrace:'{', rbrace:'}', langle:'⟨', rangle:'⟩'
  };
  const functions = new Set(['min','max','sin','cos','tan','cot','arcsin','arccos','arctan','sinh','cosh','log','ln','exp','det','dim','lim','sup','inf','argmin','argmax']);
  const substitutions = [
    ['baseMVA/(xˡ τˡ)', String.raw`\frac{\mathrm{baseMVA}}{x_{\ell}\tau_{\ell}}`],
    ['|Sˡ,ₜ|/Smaxˡ', String.raw`\frac{|S_{\ell,t}|}{S_{\ell}^{\mathrm{max}}}`],
    ['Σg∈Gᴿ,t', String.raw`\sum_{g\in G^{R},t}`], ['Σg∈Gᵢ', String.raw`\sum_{g\in G_i}`],
    ['Σl∈δ⁺(i)', String.raw`\sum_{\ell\in\delta^{+}(i)}`], ['Σl∈δ⁻(i)', String.raw`\sum_{\ell\in\delta^{-}(i)}`],
    ['Σl∈C', String.raw`\sum_{\ell\in C}`], ['Σg,t', String.raw`\sum_{g,t}`], ['Σi,t', String.raw`\sum_{i,t}`], ['Σl,t', String.raw`\sum_{\ell,t}`],
    ['Pavailableɢ,ₜ', String.raw`P_{g,t}^{\mathrm{available}}`], ['θB175,ₜ', String.raw`\theta_{\mathrm{B175},t}`],
    ['Pɢ,ₜ₋₁', 'P_{g,t-1}'], ['Qɢ,ₜ₋₁', 'Q_{g,t-1}'], ['uɢ,ₜ₋₁', 'u_{g,t-1}'], ['zˡ,ₜ₋₁', String.raw`z_{\ell,t-1}`],
    ['Pɢ,min', String.raw`P_g^{\mathrm{min}}`], ['Pɢ,max', String.raw`P_g^{\mathrm{max}}`], ['Qɢ,min', String.raw`Q_g^{\mathrm{min}}`], ['Qɢ,max', String.raw`Q_g^{\mathrm{max}}`],
    ['Pᴅ,ᵢ,ₜ', 'P_{D,i,t}'], ['Qᴅ,ᵢ,ₜ', 'Q_{D,i,t}'], ['Pɢ,ₜ', 'P_{g,t}'], ['Qɢ,ₜ', 'Q_{g,t}'], ['Pɢ,₀', 'P_{g,0}'],
    ['Pˢˡ,ₜ', String.raw`P_{\ell,t}^{s}`], ['Pʳˡ,ₜ', String.raw`P_{\ell,t}^{r}`], ['Qˢˡ,ₜ', String.raw`Q_{\ell,t}^{s}`], ['Qʳˡ,ₜ', String.raw`Q_{\ell,t}^{r}`],
    ['Sˢˡ,ₜ', String.raw`S_{\ell,t}^{s}`], ['Sʳˡ,ₜ', String.raw`S_{\ell,t}^{r}`], ['Sˡ,ₜ', String.raw`S_{\ell,t}`], ['Sˡ,max', String.raw`S_{\ell}^{\mathrm{max}}`], ['Smaxˡ', String.raw`S_{\ell}^{\mathrm{max}}`], ['Fˡ,max', String.raw`F_{\ell}^{\mathrm{max}}`],
    ['V²ᵢ,ₜ', 'V_{i,t}^{2}'], ['Vᵢ,ₜ', 'V_{i,t}'], ['Vⱼ,ₜ', 'V_{j,t}'], ['Vminᵢ', String.raw`V_i^{\mathrm{min}}`], ['Vmaxᵢ', String.raw`V_i^{\mathrm{max}}`],
    ['θᵢ,ₜ', String.raw`\theta_{i,t}`], ['θⱼ,ₜ', String.raw`\theta_{j,t}`],
    ['uɢ,ₜ', 'u_{g,t}'], ['vɢ,ₜ', 'v_{g,t}'], ['wɢ,ₜ', 'w_{g,t}'], ['zˡ,ₜ', String.raw`z_{\ell,t}`], ['fˡ,ₜ', String.raw`f_{\ell,t}`], ['aˡ,ₜ', String.raw`a_{\ell,t}`],
    ['Gˢᵢ', 'G_i^s'], ['Bˢᵢ', 'B_i^s'], ['Yffˡ', String.raw`Y_{\ell}^{\mathrm{ff}}`], ['Yftˡ', String.raw`Y_{\ell}^{\mathrm{ft}}`],
    ['xˡ', String.raw`x_{\ell}`], ['τˡ', String.raw`\tau_{\ell}`], ['φˡ', String.raw`\phi_{\ell}`], ['Cɢ', 'C_g'], ['Cₙ₋₁', 'C_{n-1}'], ['gᶜ', 'g^c'], ['hᶜ', 'h^c'], ['xᶜ', 'x^c'],
    ['ΔP⁺', String.raw`\Delta P^{+}`], ['ΔP⁻', String.raw`\Delta P^{-}`], ['Φ_N−1', String.raw`\Phi_{N-1}`], ['²', '^{2}']
  ].sort((a,b) => b[0].length-a[0].length);

  function normalize(source) {
    let value = String(source ?? '').trim();
    if (value.length > 16000) throw new Error('Expression too long');
    value = value.replace(/^\$\$([\s\S]*)\$\$$/, '$1').replace(/^\$([\s\S]*)\$$/, '$1').replace(/^\\\[([\s\S]*)\\\]$/, '$1').replace(/^\\\(([\s\S]*)\\\)$/, '$1');
    // The canonical backend uses compact Unicode indices. Translate complete
    // tokens only, preserving every coefficient, relation and index.
    if (!/\\[A-Za-z]+/.test(value)) {
      for (const [from,to] of substitutions) value = value.split(from).join(to);
      value = value.replace(/\bconj\b/g, String.raw`\operatorname{conj}`).replace(/\bbaseMVA\b(?!\})/g, String.raw`\mathrm{baseMVA}`);
      value = value.replace(/^(min|max)\s/, (_,name) => '\\' + name + ' ').replace(/\b(MW|Mvar|MVA)\b/g, '\\mathrm{$1}');
      value = value.replace(/[\u3400-\u9fff]+/g, text => '\\text{' + text + '}');
    }
    value = value.replace(/\\(?:left|right|big|Big|bigg|Bigg)\s*/g, '');
    return value;
  }

  class Parser {
    constructor(value) { this.value=value; this.at=0; this.nodes=0; this.depth=0; }
    skip() { while (/\s/.test(this.value[this.at] || '') && this.at < this.value.length) this.at++; }
    fail() { throw new Error('Unsupported expression'); }
    group(end) {
      if (++this.depth > 40) this.fail();
      const out=[];
      while (this.at < this.value.length) {
        this.skip();
        if (end && this.value[this.at]===end) { this.at++; this.depth--; return row(out); }
        if (this.at===this.value.length) break;
        if (this.value[this.at]==='&') { this.at++; continue; }
        out.push(this.atomWithScripts());
        if (++this.nodes > 8000) this.fail();
      }
      this.depth--;
      if (end) this.fail();
      return row(out);
    }
    argument() {
      this.skip();
      if (this.at===this.value.length) this.fail();
      if (this.value[this.at]==='{') { this.at++; return this.group('}'); }
      return this.atom().html;
    }
    textArgument() {
      this.skip(); if (this.value[this.at++]!=='{') this.fail();
      let depth=1, text='';
      while (this.at<this.value.length && depth) {
        const ch=this.value[this.at++];
        if (ch==='{') depth++;
        if (ch==='}') depth--;
        if (depth) text+=ch;
      }
      if (depth) this.fail();
      return text.replace(/\\([%_$&#{}])/g,'$1');
    }
    atomWithScripts() {
      const base=this.atom(); let sub='',sup='';
      while (true) {
        this.skip(); const mark=this.value[this.at];
        if (mark!=='_'&&mark!=='^') break;
        this.at++; const part=this.argument();
        if (mark==='_') { if(sub)this.fail();sub=part; } else { if(sup)this.fail();sup=part; }
      }
      if(sub&&sup)return el(base.large?'munderover':'msubsup',base.html+sub+sup);
      if(sub)return el(base.large?'munder':'msub',base.html+sub);
      if(sup)return el(base.large?'mover':'msup',base.html+sup);
      return base.html;
    }
    atom() {
      this.skip();const ch=this.value[this.at++];
      if(ch===undefined)this.fail();
      if(ch==='{')return {html:this.group('}')};
      if(ch==='('||ch==='[') {
        const close=ch==='('?')':']';
        return {html:row([el('mo',escape(ch),' fence="true"'),this.group(close),el('mo',escape(close),' fence="true"')])};
      }
      if(ch==='|' && this.value.indexOf('|',this.at)!==-1) return {html:row([el('mo','|',' fence="true"'),this.group('|'),el('mo','|',' fence="true"')])};
      if(ch==='\\')return this.command();
      if(/[0-9.]/.test(ch)) {
        const match=this.value.slice(this.at-1).match(/^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+−-]?\d+)?/);
        if(match){this.at+=match[0].length-1;return {html:el('mn',escape(match[0]))};}
      }
      if(ch==='}'||ch===')'||ch===']'||ch==='_'||ch==='^')this.fail();
      if(/[\u3400-\u9fff]/.test(ch))return {html:el('mtext',escape(ch))};
      return {html:el(operators.has(ch)?'mo':'mi',escape(ch==='-'?'−':ch))};
    }
    command() {
      const name=this.value.slice(this.at).match(/^[A-Za-z]+/)?.[0];
      if(!name) {
        const ch=this.value[this.at++];
        if([',',';',':','!',' '].includes(ch))return {html:'<mspace width="'+(ch==='!'?'0':'.2em')+'"/>'};
        if(['{','}','|','%','_','$','&','#'].includes(ch))return {html:el('mo',escape(ch))};
        this.fail();
      }
      this.at+=name.length;
      if(symbols[name]) {const symbol=symbols[name];return {html:el(operators.has(symbol)||['{','}','⟨','⟩'].includes(symbol)?'mo':'mi',escape(symbol))};}
      if(functions.has(name))return {html:el('mi',escape(name),' mathvariant="normal"'),large:['lim','min','max','sup','inf','argmin','argmax'].includes(name)};
      if(['sum','prod','int','iint','oint'].includes(name))return {html:el('mo',{sum:'∑',prod:'∏',int:'∫',iint:'∬',oint:'∮'}[name],' largeop="true"'),large:true};
      if(['frac','dfrac','tfrac'].includes(name))return {html:el('mfrac',this.argument()+this.argument())};
      if(name==='sqrt') {
        this.skip();let degree='';
        if(this.value[this.at]==='['){this.at++;degree=this.group(']');}
        const content=this.argument();return {html:degree?el('mroot',content+degree):el('msqrt',content)};
      }
      if(['text','operatorname','mbox'].includes(name))return {html:el(name==='operatorname'?'mi':'mtext',escape(this.textArgument()),name==='operatorname'?' mathvariant="normal"':'')};
      if(['mathrm','mathbf','mathit','mathcal','mathbb','mathsf','mathtt','boldsymbol'].includes(name))return {html:el('mstyle',this.argument(),' mathvariant="'+({mathrm:'normal',mathbf:'bold',mathit:'italic',mathcal:'script',mathbb:'double-struck',mathsf:'sans-serif',mathtt:'monospace',boldsymbol:'bold-italic'}[name])+'"')};
      if(['overline','bar','hat','widehat','vec','tilde','widetilde','dot','ddot'].includes(name))return {html:el('mover',this.argument()+el('mo',{overline:'¯',bar:'¯',hat:'^',widehat:'^',vec:'→',tilde:'~',widetilde:'~',dot:'˙',ddot:'¨'}[name]),' accent="true"')};
      if(name==='underline')return {html:el('munder',this.argument()+el('mo','_'),' accentunder="true"')};
      if(name==='overset'||name==='underset'){const script=this.argument(),base=this.argument();return {html:el(name==='overset'?'mover':'munder',base+script)};}
      if(name==='quad'||name==='qquad')return {html:'<mspace width="'+(name==='quad'?'1em':'2em')+'"/>'};
      if(['displaystyle','textstyle','limits','nolimits'].includes(name))return this.atom();
      this.fail();
    }
  }

  function splitRows(value) {
    let input=value.replace(/^\\begin\{(?:aligned|align\*?|gathered|gather\*?|split|equation\*?)\}/,'').replace(/\\end\{(?:aligned|align\*?|gathered|gather\*?|split|equation\*?)\}$/,'');
    const rows=[];let brace=0,start=0;
    for(let i=0;i<input.length;i++) {
      if(input[i]==='{'&&input[i-1]!=='\\')brace++;
      if(input[i]==='}'&&input[i-1]!=='\\')brace--;
      const line=input[i]==='\\'&&input[i+1]==='\\';
      if(brace===0&&(line||input[i]==='；'||input[i]==='，')){rows.push(input.slice(start,i));if(line)i++;start=i+1;}
    }
    rows.push(input.slice(start));return rows.filter(x=>x.trim());
  }

  const cache=new Map();
  P.mathHTML=function(expression, options={}) {
    const source=String(expression??''),inline=!!options.inline;
    const key=(inline?'i:':'d:')+source;
    let body=cache.get(key);
    if(!body) {
      try {
        const lines=splitRows(normalize(source));
        const rendered=lines.map(line=>new Parser(line).group());
        body=rendered.length>1?el('mtable',rendered.map(line=>el('mtr',el('mtd',line))).join(''),' columnalign="left" rowspacing=".65em"'):rendered[0]||el('mtext','—');
        body='<math xmlns="http://www.w3.org/1998/Math/MathML" display="'+(inline?'inline':'block')+'">'+body+'</math>';
      } catch {
        // Unknown notation is never silently replaced with a different formula.
        // Keep the exact source available on demand without showing raw TeX.
        body='<span class="ad-math-unavailable">该表达式需要检查排版语法。</span><details class="ad-math-source"><summary>查看原始表达式</summary><pre>'+escape(source)+'</pre></details>';
      }
      if(cache.size>400)cache.clear();cache.set(key,body);
    }
    const tag=inline?'span':'div';
    return '<'+tag+' class="ad-math'+(inline?' is-inline':'')+'"'+(options.label?' aria-label="'+escape(options.label)+'"':'')+'>'+body+'</'+tag+'>';
  };
})(window.PA);
