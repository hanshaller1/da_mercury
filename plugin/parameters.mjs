import { ALGORITHMS, PARAMS, PITCH_INTERVALS, SWITCHES } from '../js/params.js';

const units = { s: 'time', ms: 'time', '%': 'percent', Hz: 'hz', dB: 'db', st: 'cents' };
const rigSwitches = new Set(['bypass', 'freeze', 'trails']);

export function toPlugin(key, value) {
  if (key === 'algorithm') return ALGORITHMS.findIndex(algo => algo.id === value);
  if (key === 'pitchInterval') return PITCH_INTERVALS[value] * 100;
  return PARAMS[key]?.unit === 'ms' ? value / 1000 : Number(value);
}

export function toRack(key, value) {
  if (key === 'algorithm') return ALGORITHMS[Math.round(value)].id;
  if (key === 'pitchInterval') {
    return PITCH_INTERVALS.reduce((best, semitones, index) =>
      Math.abs(semitones * 100 - value) < Math.abs(PITCH_INTERVALS[best] * 100 - value) ? index : best, 0);
  }
  if (key in SWITCHES && typeof SWITCHES[key] === 'boolean') return value >= 0.5;
  return PARAMS[key]?.unit === 'ms' ? value * 1000 : value;
}

function choice(key, label, options, initial, button = false) {
  return { key, label, min: options[0].value, max: options.at(-1).value,
    default: initial, options, event: true, ...(button && { button }) };
}

export const panel = ['decay', 'mix', 'predelay', 'size', 'algorithm'];
export const parameters = [
  ...Object.entries(PARAMS).filter(([key]) => key !== 'inputGain').map(([key, p]) => {
    if (key === 'pitchInterval') {
      return { ...choice(key, 'Pitch Interval', PITCH_INTERVALS.map(v => ({
        value: v * 100, label: (v > 0 ? '+' : '') + v + ' st'
      })), toPlugin(key, p.def)), unit: 'cents' };
    }
    return { key, label: p.label, min: toPlugin(key, p.min), max: toPlugin(key, p.max),
      default: toPlugin(key, p.def), ...(units[p.unit] && { unit: units[p.unit] }),
      ...(p.curve === 'log' && { log: true }), ...(key === 'mix' && { role: 'mix' }) };
  }),
  choice('algorithm', 'Algorithm', ALGORITHMS.map(({ name }, value) => ({ value, label: name })), toPlugin('algorithm', 'hall')),
  ...Object.entries({
    bypass: 'Bypass', trails: 'Trails', freeze: 'Hold', driveOn: 'Drive On', swellOn: 'Swell On',
    swellDry: 'Swell Target', pitchOn: 'Pitch On', pitchMode: 'Pitch Mode', duckOn: 'Ducking On', eqOn: 'EQ On'
  }).map(([key, label]) => {
    const labels = key === 'pitchMode' ? ['Feedback', 'Input'] : key === 'swellDry' ? ['Wet', 'All'] : ['Off', 'On'];
    return choice(key, label, labels.map((label, value) => ({ value, label })), Number(SWITCHES[key]),
      key !== 'pitchMode' && key !== 'swellDry');
  }),
];

export const soundControls = parameters.filter(({ key }) => !rigSwitches.has(key));
