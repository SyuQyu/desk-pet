// Utility process for the offline wake word (Electron utilityProcess), so model inference never
// stalls the pet's render loop. It only runs while someone is speaking: the renderer's level
// detector forwards speech segments (with a short pre-roll) and stays silent otherwise.
const { createSpotter } = require('./kws');

let spotter = null, segHits = [];
const post = (m) => process.parentPort.postMessage(m);

process.parentPort.on('message', ({ data: m }) => {
  try {
    if (m.type === 'init') {
      spotter = createSpotter(m.names, { threshold: m.threshold, boost: m.boost });
      segHits = [];
      post({ type: 'ready', keywords: spotter.keywords });
    } else if (!spotter) {
      if (m.type === 'end') post({ type: 'end', id: m.id, hits: [] });
    } else if (m.type === 'audio') {
      for (const h of spotter.accept(Float32Array.from(m.samples))) { segHits.push(h); post({ type: 'hit', name: h.name }); }
    } else if (m.type === 'end') {
      // A little silence lets the decoder settle on a name said right at the end of the segment.
      for (const h of spotter.accept(new Float32Array(4800))) { segHits.push(h); post({ type: 'hit', name: h.name }); }
      post({ type: 'end', id: m.id, hits: segHits });
      segHits = []; spotter.reset();
    }
  } catch (err) {
    post({ type: 'error', message: String(err.message || err) });
  }
});
