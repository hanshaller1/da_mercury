import { ALGORITHMS, PARAMS, defaultState, formatValue, toNorm, fromNorm } from '../js/params.js';
import { FACTORY_PRESETS } from '../js/presets.js';
import { Knob } from '../js/ui/knob.js';
import { Display } from '../js/ui/display.js';
import { panel, parameters, soundControls, toPlugin, toRack } from './parameters.mjs';

async function openRack() {
  const host = await window.phasefxHost;
  if (!host) return;

  const $ = id => document.getElementById(id);
  const all = selector => [...document.querySelectorAll(selector)];
  const send = host.placement === 'send';
  const state = { ...defaultState(), presetName: host.location };
  const controls = new Map(parameters.map(control => [control.key, control]));
  const sound = soundControls.filter(({ key }) => !send || key !== 'mix');
  const rack = new Map();
  const values = {};
  const preset = $('preset');
  const activeKeys = key => !(send && key === 'mix');
  let session, applying, queued, closed, redraw = 0;
  let display;

  function localValue(key, value) {
    values[key] = value;
    const target = key === 'algorithm' ? state : key in PARAMS ? state.params : state.switches;
    target[key] = toRack(key, value);
  }

  for (const { key, default: initial } of parameters) {
    const value = host.get(key);
    localValue(key, key === 'mix' && send ? 1 : Number.isFinite(value) ? value : initial);
  }

  function finish(gesture) {
    if (!gesture) return;
    if (applying === gesture) {
      gesture.finished = true;
      return;
    }
    if (session === gesture) {
      session = undefined;
      host.endEdit();
    }
  }

  function write(key, requested, gesture) {
    if (closed || !activeKeys(key) || applying && applying !== gesture || !Number.isFinite(requested)) return false;
    const { min, max, options } = controls.get(key);
    const clamped = Math.min(max, Math.max(min, requested));
    const value = options?.reduce((best, option) =>
      Math.abs(option.value - clamped) < Math.abs(best - clamped) ? option.value : best, options[0].value) ?? clamped;
    if (values[key] === value) return false;
    if (session !== gesture) {
      finish(session);
      session = gesture;
      host.beginEdit();
    }
    localValue(key, value);
    host.set(key, value);
    scheduleRender();
    return true;
  }

  function edit(key, rackValue, gesture = {}) {
    write(key, toPlugin(key, rackValue), gesture);
    finish(gesture);
  }

  async function batch(entries, gesture) {
    if (closed || applying && applying !== gesture) return;
    queued = entries;
    if (applying) return;
    applying = gesture;
    preset.disabled = true;
    try {
      while (queued && !closed) {
        const next = queued;
        queued = undefined;
        for (const [key, value] of next) {
          if (closed || queued) break;
          if (!write(key, value, gesture) || send) continue;
          // In Track FX each value can be a step lock. Wait for PHASE to
          // commit it before writing the next key to the same step.
          for (let frame = 0; frame < 5 && !closed && host.get(key) !== value; frame++) {
            await new Promise(resolve => requestAnimationFrame(resolve));
          }
        }
      }
    } finally {
      applying = undefined;
      preset.disabled = false;
      if (gesture.finished) finish(gesture);
    }
  }

  function addKnob(parent, key, big) {
    let drag;
    const knob = new Knob(key, {
      big,
      onTouch: key => display.touch(key),
      onGestureStart: () => { drag = {}; },
      onGestureEnd: () => { finish(drag); drag = undefined; },
      onChange: (key, value) => {
        if (drag) write(key, toPlugin(key, value), drag);
        else edit(key, value);
        if (applying) knob.set(state.params[key]);
      },
    });
    if (!activeKeys(key)) knob.setDisabled(true);
    rack.set(key, knob);
    parent.append(knob.el);
  }
  for (const key of panel.filter(key => key in PARAMS)) addKnob($('mainKnobs'), key, true);
  for (const row of all('[data-knobs]')) {
    for (const key of row.dataset.knobs.split(',')) addKnob(row, key, false);
  }

  const algorithms = ALGORITHMS.map(algo => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'algo-btn';
    button.textContent = algo.name;
    button.title = algo.desc;
    button.setAttribute('role', 'radio');
    button.addEventListener('click', () => edit('algorithm', algo.id));
    $('algoButtons').append(button);
    return button;
  });

  const toggles = all('[data-switch]');
  for (const button of toggles) {
    const key = button.dataset.switch;
    button.addEventListener('click', () => edit(key, !state.switches[key]));
  }
  const segments = all('[data-switch-seg]');
  for (const segment of segments) {
    const key = segment.dataset.switchSeg;
    for (const button of segment.querySelectorAll('button')) {
      button.addEventListener('click', () => edit(key, Number(button.dataset.value)));
    }
  }

  const chain = [
    ['IN', null, () => 'Stereo'], ['SWELL', 'swellOn', () => formatValue('swell', state.params.swell)],
    ['DRIVE', 'driveOn', () => formatValue('drive', state.params.drive)],
    ['PRE-DLY', null, () => formatValue('predelay', state.params.predelay), 'on'],
    ['PITCH', 'pitchOn', () => formatValue('pitchInterval', state.params.pitchInterval) + ' st'],
    ['REVERB', null, () => ALGORITHMS[values.algorithm].name, 'core'],
    ['EQ', 'eqOn', () => 'Lo/Hi Cut'], ['DUCK', 'duckOn', () => formatValue('duck', state.params.duck)],
    ['OUT', null, () => send ? 'Nur Hall' : 'Mix'],
  ].map(([label, key, text, style], index) => {
    const wrapper = $('chain');
    if (index) {
      const arrow = document.createElement('span');
      arrow.className = 'chain-arrow';
      arrow.setAttribute('aria-hidden', 'true');
      wrapper.append(arrow);
    }
    const block = document.createElement(key ? 'button' : 'div');
    block.className = 'chain-block ' + (style || (key ? '' : 'fixed'));
    block.textContent = label;
    const sub = document.createElement('span');
    sub.className = 'sub';
    block.append(sub);
    if (key) {
      block.type = 'button';
      block.addEventListener('click', () => edit(key, !state.switches[key]));
    }
    wrapper.append(block);
    return { block, sub, text, key };
  });

  const hold = $('holdBtn');
  const bypass = $('bypassBtn');
  const trails = $('trails');
  let pressed;
  hold.addEventListener('pointerdown', event => {
    if (event.button !== 0 || pressed) return;
    hold.setPointerCapture(event.pointerId);
    pressed = { before: state.switches.freeze, start: performance.now(), id: event.pointerId };
    hold.classList.add('pressed');
    if (!pressed.before) write('freeze', 1, pressed);
  });
  const release = event => {
    if (!pressed || pressed.id !== event.pointerId) return;
    const gesture = pressed;
    pressed = undefined;
    hold.classList.remove('pressed');
    if (event.type === 'pointerup') {
      if (gesture.before || performance.now() - gesture.start > 450) write('freeze', 0, gesture);
    } else write('freeze', Number(gesture.before), gesture);
    finish(gesture);
  };
  hold.addEventListener('pointerup', release);
  hold.addEventListener('pointercancel', release);
  hold.addEventListener('lostpointercapture', release);
  hold.addEventListener('click', event => {
    if (event.detail === 0) edit('freeze', !state.switches.freeze);
  });
  function toggleBypass() {
    edit('bypass', !state.switches.bypass);
    display.flash(state.switches.bypass ? 'BYPASS' : 'ON');
  }
  bypass.addEventListener('click', toggleBypass);
  trails.addEventListener('change', () => edit('trails', trails.checked));
  document.addEventListener('keydown', event => {
    if (event.repeat || event.ctrlKey || event.altKey || event.metaKey ||
        event.target.closest('input, select, textarea')) return;
    if (event.key.toLowerCase() === 'h') edit('freeze', !state.switches.freeze);
    if (event.key.toLowerCase() === 'b') toggleBypass();
  });

  for (const [index, patch] of FACTORY_PRESETS.entries()) preset.add(new Option(patch.name, index));
  preset.addEventListener('change', () => {
    if (preset.value === '') return;
    const patch = FACTORY_PRESETS[Number(preset.value)];
    preset.value = '';
    const defaults = defaultState();
    const settings = { algorithm: patch.algorithm, ...defaults.params, ...defaults.switches, ...patch.params, ...patch.switches };
    void batch(sound.map(({ key }) => [key, toPlugin(key, settings[key])]), { finished: true });
    display.flash(patch.name);
  });

  const snapshots = {};
  const morph = $('morph');
  let morphGesture;
  for (const [id, position] of [['A', 0], ['B', 1000]]) {
    $('snap' + id).addEventListener('click', () => {
      snapshots[id] = Object.fromEntries(sound.map(({ key }) => [key, values[key]]));
      $('morph' + id).textContent = id + ': ' + ALGORITHMS[values.algorithm].name;
      morph.value = position;
      morph.disabled = !snapshots.A || !snapshots.B;
    });
  }
  morph.addEventListener('input', () => {
    const t = Number(morph.value) / 1000;
    const a = snapshots.A, b = snapshots.B;
    morphGesture ??= {};
    const entries = sound.map(({ key, event }) => {
      if (event) return [key, t < 0.5 ? a[key] : b[key]];
      const norm = (1 - t) * toNorm(key, toRack(key, a[key])) + t * toNorm(key, toRack(key, b[key]));
      return [key, toPlugin(key, fromNorm(key, norm))];
    });
    void batch(entries, morphGesture);
  });
  function endMorph() { finish(morphGesture); morphGesture = undefined; }
  morph.addEventListener('change', endMorph);
  morph.addEventListener('blur', endMorph);
  morph.addEventListener('pointercancel', endMorph);

  function render() {
    redraw = 0;
    for (const [key, knob] of rack) knob.set(state.params[key]);
    algorithms.forEach((button, index) => {
      const on = index === values.algorithm;
      button.classList.toggle('active', on);
      button.setAttribute('aria-checked', on);
    });
    $('algoDesc').textContent = ALGORITHMS[values.algorithm].desc;
    for (const button of toggles) {
      const on = state.switches[button.dataset.switch];
      button.classList.toggle('on', on);
      button.setAttribute('aria-pressed', on);
      button.closest('.card').classList.toggle('off', !on);
    }
    for (const segment of segments) {
      const value = values[segment.dataset.switchSeg];
      for (const button of segment.querySelectorAll('button')) {
        const selected = Number(button.dataset.value) === value;
        button.classList.toggle('active', selected);
        button.setAttribute('aria-pressed', selected);
      }
    }
    for (const { block, sub, text, key } of chain) {
      if (key) {
        block.classList.toggle('on', state.switches[key]);
        block.setAttribute('aria-pressed', state.switches[key]);
      }
      sub.textContent = text();
    }
    const { freeze, bypass: bypassed } = state.switches;
    hold.setAttribute('aria-pressed', freeze);
    $('holdLed').classList.toggle('on', freeze);
    bypass.setAttribute('aria-pressed', bypassed);
    $('bypassLed').classList.toggle('on', !bypassed);
    trails.checked = state.switches.trails;
  }
  function scheduleRender() { if (!redraw) redraw = requestAnimationFrame(render); }

  $('placement').textContent = send ? host.location + ' · NUR HALL' : host.location;
  $('mixMode').textContent = send ? 'Nur Hall · Return in PHASE' : 'Dry + Wet';
  $('unhosted').hidden = true;
  $('app').hidden = false;
  display = new Display($('display'), () => state, { compact: true });
  const watchMonitor = monitor => {
    const taps = monitor?.analysers?.();
    display.setAnalysers(taps?.in, taps?.out);
  };
  const stopValues = host.subscribe((key, value) => {
    if (!controls.has(key) || !activeKeys(key) || !Number.isFinite(value) || values[key] === value) return;
    localValue(key, value);
    scheduleRender();
  });
  const stopMonitor = host.subscribeMonitor(watchMonitor);
  watchMonitor(host.monitor());
  render();

  window.addEventListener('pagehide', () => {
    if (pressed) write('freeze', Number(pressed.before), pressed);
    closed = true;
    applying = undefined;
    finish(session);
    stopValues();
    stopMonitor();
    display.dispose();
    cancelAnimationFrame(redraw);
  }, { once: true });
}

void openRack();
