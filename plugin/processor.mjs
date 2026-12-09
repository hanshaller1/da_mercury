import { ReverbEngine } from '../js/dsp/engine.js';
import { defaultState, PARAMS } from '../js/params.js';
import { parameters, toRack } from './parameters.mjs';

const MAX_SEGMENTS = 8;
const tempo = { name: '__tempo', minValue: 20, maxValue: 400, defaultValue: 120, automationRate: 'k-rate' };
const controls = parameters.map(control => ({
  ...control,
  jump: control.log ? (control.max / control.min) ** 0.01 : (control.max - control.min) * 0.01,
}));

function read(series, at, control) {
  const value = series[series.length === 1 ? 0 : at];
  return Number.isFinite(value) ? Math.min(control.max, Math.max(control.min, value)) : control.default;
}

class MercuryPluginProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      ...controls.map(({ key, min, max, default: initial }) => ({
        name: key, minValue: min, maxValue: max, defaultValue: initial, automationRate: 'a-rate'
      })),
      tempo,
    ];
  }

  constructor({ processorOptions } = {}) {
    super();
    const wet = !!processorOptions?.wet;
    this.controls = wet ? controls.filter(({ role }) => role !== 'mix') : controls;
    this.state = defaultState();
    if (wet) {
      this.state.params.mix = 1;
      this.state.switches.killDry = true;
    }
    this.engine = new ReverbEngine(sampleRate, { limitOutput: false });
    this.silent = new Float32Array(128);
    this.started = false;
    this.disposed = false;
    this.port.onmessage = ({ data }) => {
      if (data === 'dispose' || data?.type === 'dispose') {
        this.disposed = true;
        this.port.onmessage = null;
        this.port.close();
      }
      // Mercury's modulation runs freely, including across transport starts.
    };
  }

  boundary(audioParams, start, end) {
    for (const control of this.controls) {
      const series = audioParams[control.key];
      if (series.length === 1) continue;
      let previous = read(series, start, control);
      for (let i = start + 1; i < end; i++) {
        const value = read(series, i, control);
        const jump = control.log ? Math.max(value, previous) > Math.min(value, previous) * control.jump
          : Math.abs(value - previous) > (control.event ? 0 : control.jump);
        if (jump) {
          end = i;
          break;
        }
        previous = value;
      }
    }
    return end;
  }

  apply(audioParams, at) {
    let changed = !this.started;
    for (const control of this.controls) {
      const { key } = control;
      const value = toRack(key, read(audioParams[key], at, control));
      const target = key === 'algorithm' ? this.state : key in PARAMS ? this.state.params : this.state.switches;
      if (target[key] !== value) {
        target[key] = value;
        changed = true;
      }
    }
    if (changed) this.engine.setState(this.state, !this.started);
    this.started = true;
  }

  process(inputs, outputs, audioParams) {
    if (this.disposed) return false;
    const [outL, outR] = outputs[0];
    const n = outL.length;
    if (this.silent.length < n) this.silent = new Float32Array(n);
    const [inL = this.silent, inR = inL] = inputs[0];
    let start = 0;
    for (let segment = 1; start < n; segment++) {
      const end = segment < MAX_SEGMENTS ? this.boundary(audioParams, start, n) : n;
      this.apply(audioParams, start);
      this.engine.process(inL, inR, outL, outR, end, start);
      start = end;
    }
    return true;
  }
}

registerProcessor(PHASEFX_PROCESSOR, MercuryPluginProcessor);
