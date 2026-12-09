import { parameters } from './parameters.mjs';

export function create(context, { processor, wet = false, tempo = 120 }) {
  const node = new AudioWorkletNode(context, processor, {
    numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2],
    channelCount: 2, channelCountMode: 'explicit', channelInterpretation: 'speakers',
    parameterData: { __tempo: tempo }, processorOptions: { wet },
  });
  const input = context.createGain();
  input.channelCount = 2;
  input.channelCountMode = 'explicit';
  input.connect(node);

  const controls = new Map(parameters.map(({ key }) => [key, node.parameters.get(key)]));
  const tempoParam = node.parameters.get('__tempo');
  let disposed = false;
  let analysers;
  const live = typeof context.startRendering !== 'function';
  function tap(source) {
    const analyser = context.createAnalyser();
    analyser.fftSize = 2048;
    source.connect(analyser);
    return analyser;
  }
  const monitor = {
    subscribe() { return () => {}; },
    analysers() {
      if (disposed) return;
      return analysers ??= { in: tap(input), out: tap(node) };
    },
  };
  return {
    input, output: node, parameters: controls,
    setTempo(bpm, at) { tempoParam.setValueAtTime(bpm, at); },
    align() {}, // The engine has no beat-synced modulation.
    monitor() { return live && !disposed ? monitor : undefined; },
    dispose() {
      if (disposed) return;
      disposed = true;
      node.port.postMessage('dispose');
      input.disconnect();
      node.disconnect();
      analysers?.in.disconnect();
      analysers?.out.disconnect();
      analysers = undefined;
    }
  };
}
