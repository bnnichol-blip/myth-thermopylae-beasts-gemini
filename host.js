// The host. This is the only JavaScript in the game, and it knows nothing about the game.
// It loads the Blood module, plays back the GPU command list Blood hands it each frame,
// and passes input in. Opcodes must match engine/gpu/frame.blood.
(async () => {
  const canvas = document.getElementById('game');
  const fail = m => { const e = document.getElementById('fail'); e.textContent = m; e.hidden = false; console.error(m); };
  const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, depth: true, powerPreference: 'high-performance' });
  if (!gl) return fail('This device cannot run WebGL 2.');
  gl.getExtension('EXT_color_buffer_float'); gl.getExtension('OES_texture_float_linear');

  const shaders = [], buffers = [], textures = [], targets = [], layouts = [], sounds = [], dec = new TextDecoder();
  // Sound: voices -> one of 8 buses (gain, low-pass, reverb send) -> master -> limiter -> out.
  const AC = window.AudioContext ? new AudioContext() : null, voices = {}, buses = [];
  let master, verb;
  if (AC) { try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (e) {}
    master = AC.createGain(); const lim = AC.createDynamicsCompressor(), trim = AC.createGain(), wet = AC.createGain();
    lim.threshold.value = -8; lim.knee.value = 3; lim.ratio.value = 20; lim.attack.value = 0.003; lim.release.value = 0.2; trim.gain.value = 0.56;
    master.connect(lim).connect(trim).connect(AC.destination); verb = AC.createConvolver(); verb.connect(wet).connect(master);
    for (let k = 0; k < 8; k++) { const g = AC.createGain(), lp = AC.createBiquadFilter(), sd = AC.createGain(); lp.type = 'lowpass'; lp.frequency.value = 20000; sd.gain.value = 0;
      g.connect(lp).connect(master); lp.connect(sd).connect(verb); buses.push({ g, lp, sd }); } }
  const bus = k => buses[Math.max(0, Math.min(7, k | 0))].g;
  let ex, prog = null, mem = () => ex.memory.buffer;
  const buf = id => buffers[id] || (buffers[id] = { b: gl.createBuffer(), n: 0, target: gl.ARRAY_BUFFER });
  const tex = id => textures[id] || (textures[id] = { t: gl.createTexture(), w: 0, h: 0 });
  const FMT = [[gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, 4], [gl.R8, gl.RED, gl.UNSIGNED_BYTE, 1], [gl.R16F, gl.RED, gl.FLOAT, 1],
    [gl.RGBA16F, gl.RGBA, gl.FLOAT, 4], [gl.DEPTH_COMPONENT24, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, 1], [gl.RG16F, gl.RG, gl.FLOAT, 2]];
  const MODE = [gl.TRIANGLES, gl.TRIANGLE_STRIP, gl.LINES, gl.POINTS];

  function compile(id, vs, fs) {
    const mk = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) console.error('shader ' + id + ': ' + gl.getShaderInfoLog(s) + '\n' + src.split('\n').map((l, i) => (i + 1) + ': ' + l).join('\n')); return s; };
    const p = gl.createProgram(); gl.attachShader(p, mk(gl.VERTEX_SHADER, vs)); gl.attachShader(p, mk(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) console.error('program ' + id + ': ' + gl.getProgramInfoLog(p));
    shaders[id] = { p, loc: new Map() };
  }
  const loc = name => { let l = prog.loc.get(name); if (l === undefined) { l = gl.getUniformLocation(prog.p, name); prog.loc.set(name, l); } return l; };

  function submit(cp, cn, fp, fn, bp, bn) {
    const C = new Uint32Array(mem(), cp, cn), F = new Float32Array(mem(), fp, fn), B = new Uint8Array(mem(), bp, bn);
    const str = (o, n) => dec.decode(B.subarray(o, o + n));
    let i = 0;
    while (i < cn) {
      const op = C[i++]; try { switch (op) {
        case 1: { const id = C[i], vs = str(C[i + 1], C[i + 2]), fs = str(C[i + 3], C[i + 4]); i += 5; compile(id, vs, fs); break; }
        case 2: { const b = buf(C[i]), target = C[i + 1] ? gl.ELEMENT_ARRAY_BUFFER : gl.ARRAY_BUFFER, src = C[i + 2], off = C[i + 3], len = C[i + 4], usage = C[i + 5] ? gl.DYNAMIC_DRAW : gl.STATIC_DRAW; i += 6;
          const data = src ? B.subarray(off, off + len) : F.subarray(off, off + len); b.target = target;
          gl.bindVertexArray(null); gl.bindBuffer(target, b.b);
          if (b.n >= data.byteLength && usage === gl.DYNAMIC_DRAW) gl.bufferSubData(target, 0, data); else { gl.bufferData(target, data, usage); b.n = data.byteLength; }
          break; }
        case 3: { const t = tex(C[i]), w = C[i + 1], h = C[i + 2], f = FMT[C[i + 3]], lin = C[i + 4], rep = C[i + 5], src = C[i + 6], off = C[i + 7]; i += 8;
          gl.activeTexture(gl.TEXTURE15); gl.bindTexture(gl.TEXTURE_2D, t.t); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
          const n = w * h * f[3], data = src === 2 ? null : src ? B.subarray(off, off + n) : F.subarray(off, off + n);
          if (t.w === w && t.h === h && t.f === f && data) gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, w, h, f[1], f[2], data);
          else gl.texImage2D(gl.TEXTURE_2D, 0, f[0], w, h, 0, f[1], f[2], data);
          t.w = w; t.h = h; t.f = f; const fl = lin ? gl.LINEAR : gl.NEAREST, wr = rep ? gl.REPEAT : gl.CLAMP_TO_EDGE;
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, fl); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, fl);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wr); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wr); break; }
        case 4: { const id = C[i], w = C[i + 1], h = C[i + 2], color = C[i + 3], depth = C[i + 4], rb = C[i + 5]; i += 6;
          const t = targets[id] || (targets[id] = { f: gl.createFramebuffer(), rb: null }); gl.bindFramebuffer(gl.FRAMEBUFFER, t.f);
          if (color !== 0xFFFF) gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex(color).t, 0);
          if (depth !== 0xFFFF) gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, tex(depth).t, 0);
          else if (rb) { t.rb = t.rb || gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, t.rb); gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, t.rb); }
          gl.bindFramebuffer(gl.FRAMEBUFFER, null); break; }
        case 5: { const id = C[i], n = C[i + 1]; i += 2; const v = layouts[id] || (layouts[id] = gl.createVertexArray()); gl.bindVertexArray(v);
          for (let k = 0; k < n; k++, i += 7) { const b = buf(C[i]), l = C[i + 1]; gl.bindBuffer(gl.ARRAY_BUFFER, b.b); gl.enableVertexAttribArray(l);
            gl.vertexAttribPointer(l, C[i + 2], C[i + 3] ? gl.UNSIGNED_BYTE : gl.FLOAT, !!C[i + 3], C[i + 4], C[i + 5]); gl.vertexAttribDivisor(l, C[i + 6]); }
          const ib = C[i++]; if (ib !== 0xFFFF) gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buf(ib).b); gl.bindVertexArray(null); break; }
        case 6: { const t = C[i], w = C[i + 1], h = C[i + 2], clear = C[i + 3], o = C[i + 4]; i += 5;
          gl.bindFramebuffer(gl.FRAMEBUFFER, t === 0xFFFF ? null : targets[t].f); gl.viewport(0, 0, w, h);
          gl.depthMask(true); gl.clearColor(F[o], F[o + 1], F[o + 2], F[o + 3]); gl.clear((clear & 1 ? gl.COLOR_BUFFER_BIT : 0) | (clear & 2 ? gl.DEPTH_BUFFER_BIT : 0)); break; }
        case 7: { const blend = C[i], dt = C[i + 1], dw = C[i + 2], cull = C[i + 3]; i += 4;
          if (blend) { gl.enable(gl.BLEND); gl.blendEquation(blend === 5 ? gl.MAX : gl.FUNC_ADD);
            if (blend === 1) gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA); else if (blend === 2) gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
            else if (blend === 3) gl.blendFunc(gl.DST_COLOR, gl.ZERO); else if (blend === 4) gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); else gl.blendFunc(gl.ONE, gl.ONE); } else gl.disable(gl.BLEND);
          dt ? gl.enable(gl.DEPTH_TEST) : gl.disable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.depthMask(!!dw);
          if (cull) { gl.enable(gl.CULL_FACE); gl.cullFace(cull === 1 ? gl.BACK : gl.FRONT); } else gl.disable(gl.CULL_FACE); break; }
        case 8: prog = shaders[C[i++]]; gl.useProgram(prog.p); break;
        case 9: { const kind = C[i], l = loc(str(C[i + 1], C[i + 2])), o = C[i + 3]; i += 4;
          if (kind === 1) gl.uniform1f(l, F[o]); else if (kind === 2) gl.uniform2f(l, F[o], F[o + 1]); else if (kind === 3) gl.uniform3f(l, F[o], F[o + 1], F[o + 2]);
          else if (kind === 4) gl.uniform4f(l, F[o], F[o + 1], F[o + 2], F[o + 3]); else if (kind === 16) gl.uniformMatrix4fv(l, false, F.subarray(o, o + 16)); break; }
        case 10: { const unit = C[i], t = tex(C[i + 1]), l = loc(str(C[i + 2], C[i + 3])); i += 4; gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t.t); gl.uniform1i(l, unit); break; }
        case 11: { const v = layouts[C[i]], mode = MODE[C[i + 1]], first = C[i + 2], count = C[i + 3], inst = C[i + 4], idx = C[i + 5]; i += 6; gl.bindVertexArray(v);
          if (idx) { inst ? gl.drawElementsInstanced(mode, count, gl.UNSIGNED_INT, first * 4, inst) : gl.drawElements(mode, count, gl.UNSIGNED_INT, first * 4); }
          else { inst ? gl.drawArraysInstanced(mode, first, count, inst) : gl.drawArrays(mode, first, count); } break; }
        case 12: { const id = C[i], o = C[i + 1], n = C[i + 2], rate = C[i + 3]; i += 4; if (!AC) break; const b = AC.createBuffer(1, Math.max(1, n), rate); b.copyToChannel(F.slice(o, o + n), 0); sounds[id] = b; break; }
        case 13: { const b = sounds[C[i]], o = C[i + 1]; i += 2; if (!AC || !b || AC.state !== 'running') break; const src = AC.createBufferSource(), g = AC.createGain(), pn = AC.createStereoPanner();
          src.buffer = b; src.playbackRate.value = F[o + 2] || 1; g.gain.value = F[o]; pn.pan.value = F[o + 1]; src.connect(g).connect(pn).connect(bus(0)); src.start(); break; }
        case 16: { const k = C[i], o = C[i + 1]; i += 2; if (!AC) break; const t = AC.currentTime, tc = Math.max(0.005, F[o + 3]);
          if (k > 7) { master.gain.setTargetAtTime(F[o], t, tc); break; } const b = buses[k];
          b.g.gain.setTargetAtTime(F[o], t, tc); b.lp.frequency.setTargetAtTime(Math.max(200, F[o + 1] || 20000), t, tc); b.sd.gain.setTargetAtTime(F[o + 2], t, tc); break; }
        case 17: { const l = sounds[C[i]], r = sounds[C[i + 1]] || l; i += 2; if (!AC || !l) break; // a convolver's buffer must be at the context's own rate, so resample
          const k = l.sampleRate / AC.sampleRate, n = Math.max(1, Math.floor(l.length / k)), ir = AC.createBuffer(2, n, AC.sampleRate);
          [l, r].forEach((src, c) => { const a = src.getChannelData(0), d = ir.getChannelData(c); for (let j = 0; j < n; j++) { const x = j * k, m = Math.floor(x), p = a[m] || 0; d[j] = p + ((a[m + 1] || 0) - p) * (x - m); } });
          verb.buffer = ir; break; }
        case 18: { const b = sounds[C[i]], hd = C[i + 1], o = C[i + 2]; i += 3; if (!AC || !b || AC.state !== 'running') break;
          const src = AC.createBufferSource(), g = AC.createGain(), pn = AC.createStereoPanner(), t = AC.currentTime, fade = F[o + 5];
          src.buffer = b; src.loop = F[o + 4] > 0; src.playbackRate.value = F[o + 2] || 1; pn.pan.value = F[o + 1];
          if (fade > 0) { g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(F[o], t + fade); } else g.gain.value = F[o];
          src.connect(g).connect(pn).connect(bus(F[o + 3])); src.start(t, Math.max(0, F[o + 6] || 0));
          if (hd) { if (voices[hd]) voices[hd].src.stop(); voices[hd] = { src, g, pn }; src.onended = () => { if (voices[hd] && voices[hd].src === src) delete voices[hd]; }; } break; }
        case 19: { const v = voices[C[i]], o = C[i + 1]; i += 2; if (!v) break; const t = AC.currentTime, tc = Math.max(0.005, F[o + 3]);
          v.g.gain.setTargetAtTime(F[o], t, tc); v.pn.pan.setTargetAtTime(F[o + 1], t, tc); v.src.playbackRate.setTargetAtTime(F[o + 2] || 1, t, tc); break; }
        case 20: { const hd = C[i], o = C[i + 1]; i += 2; const v = voices[hd]; if (!v) break; const t = AC.currentTime, f = Math.max(0.01, F[o]);
          v.g.gain.cancelScheduledValues(t); v.g.gain.setTargetAtTime(0, t, f / 4); v.src.stop(t + f); delete voices[hd]; break; }
        case 21: { const o = C[i], n = C[i + 1]; i += 2; if (!AC || AC.state !== 'running' || !n) break; const b = AC.createBuffer(2, n, AC.sampleRate), s = AC.createBufferSource();
          b.copyToChannel(F.subarray(o, o + n), 0); b.copyToChannel(F.subarray(o + n, o + 2 * n), 1); s.buffer = b; s.connect(AC.destination); pcmAt = Math.max(pcmAt, AC.currentTime + 0.01); s.start(pcmAt); pcmAt += n / AC.sampleRate; break; }
        case 14: canvas.style.cursor = ['default', 'grab', 'grabbing', 'pointer', 'crosshair'][C[i++]] || 'default'; break;
        case 15: { const o = C[i], n = C[i + 1]; i += 2; try { localStorage.setItem('myth', btoa(String.fromCharCode(...B.subarray(o, o + n)))); } catch (e) {} break; }
        default: return fail('The host met an unknown command ' + C[i - 1] + ' at ' + (i - 1));
      } } catch (e) { if (op !== 12 && op !== 13 && (op < 16 || op > 21)) throw e; console.warn('sound', op, e); } // sound must never stop the game
    }
  }

  // A font as a texture: codes 32..255 in a 16 x 14 grid of square cells, white on clear. Each glyph is drawn at
  // 0.62 of the cell, starting 0.12 of a cell from the left with its baseline 0.74 of a cell down. Writes the 224 advances, in cells.
  function font(id, cell, np, nn, op, on) {
    const c = document.createElement('canvas'); c.width = cell * 16; c.height = cell * 14; const x = c.getContext('2d');
    x.font = dec.decode(new Uint8Array(mem(), np, nn)).replace('%', Math.round(cell * 0.62) + 'px'); x.fillStyle = '#fff'; x.textBaseline = 'alphabetic';
    const adv = new Float32Array(224);
    for (let k = 0; k < 224; k++) { const ch = String.fromCharCode(32 + k); adv[k] = x.measureText(ch).width / cell; x.fillText(ch, (k % 16) * cell + cell * 0.12, Math.floor(k / 16) * cell + cell * 0.74); }
    new Float32Array(mem(), op, Math.min(on, 224)).set(adv.subarray(0, Math.min(on, 224)));
    const t = tex(id); gl.activeTexture(gl.TEXTURE15); gl.bindTexture(gl.TEXTURE_2D, t.t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c); gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE); t.w = c.width; t.h = c.height; t.f = null;
  }
  // The saved game, if any, copied into Blood's buffer. Returns its length.
  function load(op, on) { try { const v = localStorage.getItem('myth'); if (!v) return 0; const b = Uint8Array.from(atob(v), ch => ch.charCodeAt(0)); if (b.length > on) return 0; new Uint8Array(mem(), op, b.length).set(b); return b.length; } catch (e) { return 0; } }
  const env = { host_log: (p, n) => console.log(dec.decode(new Uint8Array(mem(), p, n))), host_submit: submit, host_font: font, host_load: load };
  let h;
  try {
    const r = await fetch('myth.wasm'); if (!r.ok) throw Error('myth.wasm did not load');
    ex = (await WebAssembly.instantiate(await r.arrayBuffer(), { env })).instance.exports;
    if (ex.__wasm_call_ctors) ex.__wasm_call_ctors();
    try { await Promise.race([Promise.all([document.fonts.load('700 32px "Grenze Gotisch"'), document.fonts.load('400 32px "Alegreya Sans"'), document.fonts.load('700 32px "Alegreya Sans"')]), new Promise(r => setTimeout(r, 1500))]); } catch (e) {}
    const q = new URLSearchParams(location.search); h = ex.myth_new((Number(q.get('seed')) || 7) >>> 0, (Number(q.get('scene')) || 0) >>> 0);
  } catch (e) { return fail(String(e.message || e)); }

  const size = () => { const d = Math.min(window.devicePixelRatio || 1, 2), w = Math.max(1, Math.round(canvas.clientWidth * d)), hh = Math.max(1, Math.round(canvas.clientHeight * d)); if (canvas.width !== w || canvas.height !== hh) { canvas.width = w; canvas.height = hh; } };
  const at = e => { const r = canvas.getBoundingClientRect(); return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height]; };
  const safe = f => { try { f(); } catch (e) { fail('The game stopped: ' + (e.message || e)); h = 0n; } };
  // Browsers only let sound start from a tap or key. iPhones count the end of a touch, not its start, and want a sound played inside it.
  const wake = () => { if (!AC || AC.state === 'running') return; try { AC.resume().catch(() => {}); const s = AC.createBufferSource(); s.buffer = AC.createBuffer(1, 1, AC.sampleRate); s.connect(AC.destination); s.start(0); } catch (e) {} };
  for (const t of ['pointerdown', 'pointerup', 'touchend', 'click', 'keydown']) addEventListener(t, wake, true);
  // A phone shows its keyboard only for a real text field. The game says when a text box of its own has the keys (myth_wants_text) and this unseen field takes the typing for it: what changes in it goes on as myth_char and Backspace.
  const kb = document.createElement('input'); kb.type = 'text'; kb.autocapitalize = 'off'; kb.autocomplete = 'off'; kb.spellcheck = false; kb.setAttribute('autocorrect', 'off'); kb.setAttribute('enterkeyhint', 'search'); kb.setAttribute('aria-label', 'Search');
  kb.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;opacity:0;border:0;padding:0;font-size:16px;pointer-events:none';
  document.body.appendChild(kb);
  let typed = [], touch = false;
  const sync = () => { const w = touch && !!(h && ex.myth_wants_text && ex.myth_wants_text(h)); if (w && document.activeElement !== kb) { typed = Array(ex.myth_text_len ? ex.myth_text_len(h) : 0).fill('\u00b7'); kb.value = typed.join(''); kb.focus({ preventScroll: true }); } else if (!w && document.activeElement === kb) { kb.blur(); canvas.focus(); } };
  kb.addEventListener('input', () => { const v = [...kb.value]; let n = 0; while (n < v.length && n < typed.length && v[n] === typed[n]) n++; safe(() => { for (let i = typed.length; i > n; i--) { ex.myth_key(h, 8, 1); ex.myth_key(h, 8, 0); } for (let i = n; i < v.length; i++) ex.myth_char(h, v[i].codePointAt(0)); }); typed = v; sync(); });
  kb.addEventListener('blur', () => { canvas.style.height = ''; });
  if (window.visualViewport) visualViewport.addEventListener('resize', () => { canvas.style.height = document.activeElement === kb ? visualViewport.height + 'px' : ''; scrollTo(0, 0); });
  // Shift, Ctrl, Alt and Meta as bits 1, 2, 4, 8, told just before the event they belong to.
  const mods = e => { if (ex.myth_mods) ex.myth_mods(h, (e.shiftKey ? 1 : 0) | (e.ctrlKey ? 2 : 0) | (e.altKey ? 4 : 0) | (e.metaKey ? 8 : 0)); };
  canvas.addEventListener('pointerdown', e => { canvas.setPointerCapture(e.pointerId); touch = e.pointerType !== 'mouse'; if (document.activeElement !== kb) canvas.focus(); const [x, y] = at(e); safe(() => { mods(e); ex.myth_pointer(h, 0, e.pointerId & 255, x, y, e.buttons); }); });
  canvas.addEventListener('pointermove', e => { const [x, y] = at(e); safe(() => { mods(e); ex.myth_pointer(h, 1, e.pointerId & 255, x, y, e.buttons); }); });
  const up = e => { const [x, y] = at(e); safe(() => { mods(e); ex.myth_pointer(h, 2, e.pointerId & 255, x, y, e.buttons); }); sync(); };
  canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', up);
  canvas.addEventListener('contextmenu', e => e.preventDefault());
  // After a touch the browser also sends an old-style mouse press, whose own effect is to move focus to the canvas and so shut the phone's keyboard again.
  canvas.addEventListener('mousedown', e => e.preventDefault());
  canvas.addEventListener('wheel', e => { e.preventDefault(); const [x, y] = at(e); safe(() => { mods(e); ex.myth_wheel(h, x, y, e.deltaY || e.deltaX); }); }, { passive: false });
  addEventListener('keydown', e => { const k = document.activeElement === kb; if ((!e.repeat || e.keyCode < 48) && !(k && (e.keyCode === 8 || e.keyCode === 229))) safe(() => ex.myth_key(h, e.keyCode, 1)); if (!k && e.key.length === 1 && !e.ctrlKey && !e.metaKey) safe(() => ex.myth_char(h, e.key.codePointAt(0))); if (!k && [8, 9, 32, 37, 38, 39, 40].includes(e.keyCode)) e.preventDefault(); if (k) sync(); });
  addEventListener('keyup', e => safe(() => ex.myth_key(h, e.keyCode, 0)));

  let last = 0, clock = 0;
  // window.myth lets a test step the game by hand: myth.step(seconds) draws one frame.
  let pcmAt = 0;
  const frame = dt => { if (!h) return; size(); clock += dt; const on = AC && AC.state === 'running' ? 1 : 0; safe(() => ex.myth_audio(h, on, AC ? AC.sampleRate : 0, on ? Math.max(0, (pcmAt - AC.currentTime) * 1000) : 0)); safe(() => ex.myth_frame(h, clock, dt, canvas.width, canvas.height, Math.min(window.devicePixelRatio || 1, 2))); };
  window.myth = { step: frame, auto: true, get time() { return clock; }, ex, get handle() { return h; } };
  const tick = now => { const dt = Math.min(0.1, (now - last) / 1000 || 0.016); last = now; if (window.myth.auto) frame(dt); requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
})();
